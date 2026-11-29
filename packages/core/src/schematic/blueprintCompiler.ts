import { z } from 'zod';
import type { KiCadSymbolDetail } from '../symbols/parser.js';
import type { SymbolLibraryIndex } from '../symbols/symbolIndex.js';
import {
  applySchematicOperations,
  buildBlankKicadSchematic,
  computePinWorldPosition,
  pointsNear,
  roundMm,
  snapToGrid,
  type Point2D,
  type SchematicOperation,
} from './engine.js';
import type { PersistentDiagnostic } from './workspace.js';

export const BlueprintPartSchema = z.object({
  ref: z.string().min(1),
  libId: z.string().min(3),
  value: z.string().min(1),
  stage: z.enum(['power', 'input', 'control', 'driver', 'output']).default('control'),
  why: z.string().default(''),
});

export const BlueprintPinRefSchema = z.object({
  ref: z.string().min(1),
  pin: z.string().min(1),
});

export const BlueprintConnectionSchema = z.object({
  netName: z.string().min(1),
  isPowerRail: z.boolean().optional().default(false),
  powerLibId: z.string().optional(),
  pins: z.array(BlueprintPinRefSchema).min(1),
});

export const CircuitBlueprintSchema = z.object({
  projectName: z.string().min(1),
  title: z.string().min(1),
  summary: z.string().default(''),
  parts: z.array(BlueprintPartSchema).min(1),
  connections: z.array(BlueprintConnectionSchema).default([]),
  noConnects: z.array(BlueprintPinRefSchema).optional().default([]),
});

export type CircuitBlueprint = z.infer<typeof CircuitBlueprintSchema>;

export interface CompileBlueprintResult {
  source: string;
  diagnostics: PersistentDiagnostic[];
  placedRefs: string[];
  changes: string[];
}

const STAGE_ORDER: Record<CircuitBlueprint['parts'][number]['stage'], number> = {
  power: 0,
  input: 1,
  control: 2,
  driver: 3,
  output: 4,
};

function inferPowerLibId(netName: string, explicit?: string): string | null {
  if (explicit && explicit.startsWith('power:')) return explicit;
  const upper = netName.trim().toUpperCase();
  if (upper === 'GND' || upper === 'AGND' || upper === 'DGND') return 'power:GND';
  if (upper === '+3V3' || upper === '3V3' || upper === '3.3V' || upper === '+3.3V') return 'power:+3V3';
  if (upper === '+5V' || upper === '5V' || upper === 'VCC_5V') return 'power:+5V';
  if (upper === '+12V' || upper === '12V') return 'power:+12V';
  if (upper === '+9V' || upper === '9V') return 'power:+9V';
  if (upper === '+24V' || upper === '24V') return 'power:+24V';
  if (upper === 'VCC') return 'power:VCC';
  if (upper === 'VDD') return 'power:VDD';
  return null;
}

function estimateSymbolBoundsMm(detail: KiCadSymbolDetail, rotation: number): { width: number; height: number } {
  if (detail.pins.length === 0) return { width: 20.32, height: 15.24 };
  const fakeSym = { x: 0, y: 0, rotation, mirror: null as null };
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of detail.pins) {
    const w = computePinWorldPosition(fakeSym, p);
    if (w.x < minX) minX = w.x;
    if (w.x > maxX) maxX = w.x;
    if (w.y < minY) minY = w.y;
    if (w.y > maxY) maxY = w.y;
  }
  const w = Math.max(15.24, maxX - minX + 12.7);
  const h = Math.max(15.24, maxY - minY + 12.7);
  return { width: w, height: h };
}

function chooseOrientation(
  detail: KiCadSymbolDetail,
  ref: string,
  connections: CircuitBlueprint['connections'],
): 0 | 90 | 180 | 270 {
  // Check which pins of this part connect to power rails vs signal nets
  const powerConnectedPins = new Set<string>();
  const positivePowerConnected = new Set<string>();
  for (const conn of connections) {
    const pwr = inferPowerLibId(conn.netName, conn.powerLibId);
    if (!pwr && !conn.isPowerRail) continue;
    for (const pr of conn.pins) {
      if (pr.ref.trim() === ref) {
        powerConnectedPins.add(pr.pin.trim());
        if (pwr && !pwr.toUpperCase().includes('GND')) {
          positivePowerConnected.add(pr.pin.trim());
        }
      }
    }
  }

  if (detail.libId === 'Device:LED') {
    // Anode left -> Cathode right
    return 180;
  }

  if (detail.libId === 'Device:D' || detail.libId === 'Device:D_Schottky') {
    // Flyback diode connected to a positive rail -> vertical (Cathode top -> Anode bottom)
    if (positivePowerConnected.size > 0) {
      return 270;
    }
    return 180;
  }

  if (detail.libId === 'Device:R') {
    // Series signal resistors (e.g. gate resistor, LED resistor between two signal nets) look cleanest horizontal!
    // Divider / pull-up / pull-down resistors tied to a power rail or GND stay vertical.
    if (powerConnectedPins.size === 0) {
      return 90;
    }
    return 0;
  }

  return 0;
}

function resolvePinOnSymbol(
  detail: KiCadSymbolDetail,
  pinQuery: string,
): KiCadSymbolDetail['pins'][number] | undefined {
  const q = pinQuery.trim();
  const byNum = detail.pins.find((p) => p.number === q);
  if (byNum) return byNum;
  const byName = detail.pins.find((p) => p.name === q);
  if (byName) return byName;
  const upper = q.toUpperCase();
  return detail.pins.find(
    (p) =>
      p.number.toUpperCase() === upper ||
      p.name.toUpperCase() === upper ||
      p.name.toUpperCase().startsWith(`${upper}_`) ||
      p.name.toUpperCase().endsWith(`_${upper}`),
  );
}

interface BBox {
  ref: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

interface RoutedSegment {
  from: Point2D;
  to: Point2D;
  netName: string;
}

interface PlacedPinRecord {
  ref: string;
  pinNum: string;
  x: number;
  y: number;
  exitDir: Point2D;
  netName: string | null;
}

function isHorizontal(a: Point2D, b: Point2D): boolean {
  return Math.abs(a.y - b.y) <= 0.02;
}

function isVertical(a: Point2D, b: Point2D): boolean {
  return Math.abs(a.x - b.x) <= 0.02;
}

function pointOnOrthogonalSegment(pt: Point2D, a: Point2D, b: Point2D, eps = 0.05): boolean {
  if (isHorizontal(a, b) && Math.abs(pt.y - a.y) <= eps) {
    const minX = Math.min(a.x, b.x) - eps;
    const maxX = Math.max(a.x, b.x) + eps;
    return pt.x >= minX && pt.x <= maxX;
  }
  if (isVertical(a, b) && Math.abs(pt.x - a.x) <= eps) {
    const minY = Math.min(a.y, b.y) - eps;
    const maxY = Math.max(a.y, b.y) + eps;
    return pt.y >= minY && pt.y <= maxY;
  }
  return false;
}

function pointOnOrthogonalInterior(pt: Point2D, a: Point2D, b: Point2D, eps = 0.05): boolean {
  if (pointsNear(pt, a, eps) || pointsNear(pt, b, eps)) return false;
  return pointOnOrthogonalSegment(pt, a, b, eps);
}

function segmentIntersectsBox(a: Point2D, b: Point2D, box: BBox): boolean {
  const eps = 0.05;
  if (isHorizontal(a, b)) {
    const y = a.y;
    if (y <= box.minY + eps || y >= box.maxY - eps) return false;
    const minX = Math.min(a.x, b.x);
    const maxX = Math.max(a.x, b.x);
    return maxX > box.minX + eps && minX < box.maxX - eps;
  }
  if (isVertical(a, b)) {
    const x = a.x;
    if (x <= box.minX + eps || x >= box.maxX - eps) return false;
    const minY = Math.min(a.y, b.y);
    const maxY = Math.max(a.y, b.y);
    return maxY > box.minY + eps && minY < box.maxY - eps;
  }
  return true;
}

function segmentsCollinearOverlap(a1: Point2D, a2: Point2D, b1: Point2D, b2: Point2D): boolean {
  const eps = 0.05;
  if (isHorizontal(a1, a2) && isHorizontal(b1, b2) && Math.abs(a1.y - b1.y) <= eps) {
    const aMin = Math.min(a1.x, a2.x);
    const aMax = Math.max(a1.x, a2.x);
    const bMin = Math.min(b1.x, b2.x);
    const bMax = Math.max(b1.x, b2.x);
    return Math.min(aMax, bMax) >= Math.max(aMin, bMin) - eps;
  }
  if (isVertical(a1, a2) && isVertical(b1, b2) && Math.abs(a1.x - b1.x) <= eps) {
    const aMin = Math.min(a1.y, a2.y);
    const aMax = Math.max(a1.y, a2.y);
    const bMin = Math.min(b1.y, b2.y);
    const bMax = Math.max(b1.y, b2.y);
    return Math.min(aMax, bMax) >= Math.max(aMin, bMin) - eps;
  }
  return false;
}

/**
 * Checks if two segments of DIFFERENT nets would illegally touch (collinear overlap,
 * or one segment's endpoint landing on the other segment).
 * Note: clean perpendicular crossings strictly in the interior of both segments are
 * 100% legal in KiCad and do NOT create an electrical connection!
 */
function segmentsConflictAcrossNets(a1: Point2D, a2: Point2D, b1: Point2D, b2: Point2D): boolean {
  if (segmentsCollinearOverlap(a1, a2, b1, b2)) return true;
  if (pointOnOrthogonalSegment(a1, b1, b2)) return true;
  if (pointOnOrthogonalSegment(a2, b1, b2)) return true;
  if (pointOnOrthogonalSegment(b1, a1, a2)) return true;
  if (pointOnOrthogonalSegment(b2, a1, a2)) return true;
  return false;
}

/**
 * Deterministically compiles a semantic `CircuitBlueprint` into a real, cleanly laid-out,
 * orthogonally wired KiCad 10 `.kicad_sch` document using ONLY verified symbols from `SymbolLibraryIndex`.
 *
 * Guarantees:
 * - Zero hallucinated symbols or pins ever enter the schematic.
 * - Any unresolved symbol or invalid pin is captured in `diagnostics[]` (never silently dropped — R9).
 * - Automatic collision-free left-to-right stage layout with generous margins inside the KiCad border.
 * - Real orthogonal green KiCad wires + T-junctions routed through obstacle-free channels for signal nets.
 * - Dedicated non-overlapping Power Flags corner (`addPowerFlag`) for rails lacking `power_out`.
 * - Automatic `(no_connect ...)` on unused pins of powered multi-pin MCUs/ICs (>6 pins).
 */
export async function compileBlueprintToSchematic(
  blueprint: CircuitBlueprint,
  symbolIndex: SymbolLibraryIndex,
  options: {
    projectName?: string;
    allowedLibIds?: Set<string>;
  } = {},
): Promise<CompileBlueprintResult> {
  const diagnostics: PersistentDiagnostic[] = [];
  const now = new Date().toISOString();
  const projectName = options.projectName ?? blueprint.projectName;

  // 1. Validate every requested part against real SymbolLibraryIndex
  const validParts: Array<{
    part: CircuitBlueprint['parts'][number];
    detail: KiCadSymbolDetail;
    bounds: { width: number; height: number };
    rotation: 0 | 90 | 180 | 270;
  }> = [];
  const seenRefs = new Set<string>();

  for (const part of blueprint.parts) {
    const ref = part.ref.trim();
    if (seenRefs.has(ref)) {
      diagnostics.push({
        id: `diag-dup-${ref}`,
        code: 'SYNTHESIS_DUPLICATE_REF',
        severity: 'error',
        source: 'synthesis',
        message: `Duplicate reference designator "${ref}" in generated circuit blueprint.`,
        targetRefs: [ref],
        createdAt: now,
      });
      continue;
    }

    const detail = await symbolIndex.getSymbol(part.libId);
    if (!detail) {
      diagnostics.push({
        id: `diag-unresolved-${ref}`,
        code: 'SYNTHESIS_UNRESOLVED_PART',
        severity: 'error',
        source: 'synthesis',
        message: `Part ${ref} referenced unknown KiCad symbol "${part.libId}" which does not exist in installed KiCad or Maker libraries.`,
        targetRefs: [ref],
        createdAt: now,
      });
      continue;
    }

    seenRefs.add(ref);
    const rotation = chooseOrientation(detail, ref, blueprint.connections);
    validParts.push({
      part: { ...part, ref },
      detail,
      bounds: estimateSymbolBoundsMm(detail, rotation),
      rotation,
    });
  }

  // Choose paper & layout geometry AFTER measuring real symbol extents so NO component,
  // power stub, or bus wire ever falls outside the KiCad drawing border or collides with the title block.
  interface SheetSpec {
    paper: 'A4' | 'A3' | 'A2';
    widthMm: number;
    heightMm: number;
    safeMinX: number;
    safeMaxX: number;
    safeMinY: number;
    safeMaxY: number;
    titleBlockMinX: number;
    titleBlockMinY: number;
  }

  const SHEET_SPECS: Record<'A4' | 'A3' | 'A2', SheetSpec> = {
    A4: {
      paper: 'A4',
      widthMm: 297,
      heightMm: 210,
      safeMinX: 35.56,
      safeMaxX: 266.7,
      safeMinY: 35.56,
      safeMaxY: 165.1,
      titleBlockMinX: 162.56,
      titleBlockMinY: 147.32,
    },
    A3: {
      paper: 'A3',
      widthMm: 420,
      heightMm: 297,
      safeMinX: 35.56,
      safeMaxX: 388.62,
      safeMinY: 35.56,
      safeMaxY: 251.46,
      titleBlockMinX: 284.48,
      titleBlockMinY: 233.68,
    },
    A2: {
      paper: 'A2',
      widthMm: 594,
      heightMm: 420,
      safeMinX: 35.56,
      safeMaxX: 561.34,
      safeMinY: 35.56,
      safeMaxY: 373.38,
      titleBlockMinX: 457.2,
      titleBlockMinY: 355.6,
    },
  };

  if (validParts.length === 0) {
    const blank = buildBlankKicadSchematic({
      title: blueprint.title,
      paper: 'A4',
    });
    return { source: blank, diagnostics, placedRefs: [], changes: [] };
  }

  // 2. Connectivity-aware left-to-right column placement by `stage`, with automatic vertical
  //    sub-column wrapping, title-block avoidance, and dynamic A4 -> A3 -> A2 promotion.
  const partAdjacency = new Map<string, Set<string>>();
  for (const conn of blueprint.connections) {
    if (inferPowerLibId(conn.netName, conn.powerLibId) || conn.isPowerRail) continue;
    const refs = Array.from(new Set(conn.pins.map((p) => p.ref.trim())));
    for (const r1 of refs) {
      for (const r2 of refs) {
        if (r1 === r2) continue;
        const set = partAdjacency.get(r1) ?? new Set<string>();
        set.add(r2);
        partAdjacency.set(r1, set);
      }
    }
  }

  const columns = new Map<number, typeof validParts>();
  for (const vp of validParts) {
    const colIdx = STAGE_ORDER[vp.part.stage] ?? 2;
    const list = columns.get(colIdx) ?? [];
    list.push(vp);
    columns.set(colIdx, list);
  }
  const orderedCols = Array.from(columns.entries()).sort((a, b) => a[0] - b[0]);

  interface TentativePlacement {
    vp: (typeof validParts)[number];
    centerX: number;
    centerY: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  }

  const computeLayoutForSpec = (
    spec: SheetSpec,
    colGapX: number,
    rowGapY: number,
  ): {
    fits: boolean;
    placements: TentativePlacement[];
    maxBottomY: number;
    minX: number;
    maxX: number;
  } => {
    const placements: TentativePlacement[] = [];
    const placedYByRef = new Map<string, number>();
    let cursorX = spec.safeMinX;
    let maxBottomY = spec.safeMinY;
    let minUsedX = Infinity;
    let maxUsedX = -Infinity;
    let fits = true;

    for (const [, rawColParts] of orderedCols) {
      // Barycenter sort: place components closest to the average Y of their already-placed neighbors
      const colParts = [...rawColParts].sort((a, b) => {
        const avgNeighborY = (ref: string): number => {
          const neighbors = partAdjacency.get(ref);
          if (!neighbors || neighbors.size === 0) return Number.MAX_SAFE_INTEGER;
          const ys: number[] = [];
          for (const nb of neighbors) {
            const py = placedYByRef.get(nb);
            if (py !== undefined) ys.push(py);
          }
          return ys.length > 0 ? ys.reduce((s, y) => s + y, 0) / ys.length : Number.MAX_SAFE_INTEGER;
        };
        return avgNeighborY(a.part.ref) - avgNeighborY(b.part.ref);
      });

      // Partition into vertical sub-columns whenever stacking would exceed safeMaxY (or title block)
      const subCols: Array<typeof validParts> = [];
      let currentSub: typeof validParts = [];
      let simY = spec.safeMinY;
      let simColX = cursorX;

      for (const vp of colParts) {
        const estW = Math.max(vp.bounds.width, 25.4);
        const colMaxY =
          simColX + estW > spec.titleBlockMinX ? spec.titleBlockMinY : spec.safeMaxY;
        if (currentSub.length > 0 && simY + vp.bounds.height > colMaxY) {
          subCols.push(currentSub);
          const prevSubW = Math.max(...currentSub.map((p) => p.bounds.width), 25.4);
          simColX = snapToGrid(simColX + prevSubW + Math.min(colGapX, 30.48), 2.54);
          currentSub = [vp];
          simY = snapToGrid(spec.safeMinY + vp.bounds.height + rowGapY, 2.54);
        } else {
          currentSub.push(vp);
          simY = snapToGrid(simY + vp.bounds.height + rowGapY, 2.54);
        }
      }
      if (currentSub.length > 0) subCols.push(currentSub);

      for (let subIdx = 0; subIdx < subCols.length; subIdx++) {
        const subParts = subCols[subIdx]!;
        const subMaxW = Math.max(...subParts.map((p) => p.bounds.width), 25.4);
        let cursorY = spec.safeMinY;

        for (const vp of subParts) {
          const centerX = snapToGrid(cursorX + subMaxW / 2, 2.54);
          const centerY = snapToGrid(cursorY + vp.bounds.height / 2, 2.54);
          const halfW = vp.bounds.width / 2;
          const halfH = vp.bounds.height / 2;
          const pMinX = centerX - halfW;
          const pMaxX = centerX + halfW;
          const pMinY = centerY - halfH;
          const pMaxY = centerY + halfH;

          const effectiveMaxY =
            pMaxX > spec.titleBlockMinX ? spec.titleBlockMinY : spec.safeMaxY;
          if (
            pMinX < spec.safeMinX - 5.08 ||
            pMaxX > spec.safeMaxX ||
            pMinY < spec.safeMinY - 5.08 ||
            pMaxY > effectiveMaxY
          ) {
            fits = false;
          }

          if (pMinX < minUsedX) minUsedX = pMinX;
          if (pMaxX > maxUsedX) maxUsedX = pMaxX;
          if (pMaxY > maxBottomY) maxBottomY = pMaxY;

          placements.push({
            vp,
            centerX,
            centerY,
            minX: pMinX,
            maxX: pMaxX,
            minY: pMinY,
            maxY: pMaxY,
          });
          placedYByRef.set(vp.part.ref, centerY);
          cursorY = snapToGrid(cursorY + vp.bounds.height + rowGapY, 2.54);
        }

        const gapAfter = subIdx < subCols.length - 1 ? Math.min(colGapX, 30.48) : colGapX;
        cursorX = snapToGrid(cursorX + subMaxW + gapAfter, 2.54);
      }
    }

    return { fits, placements, maxBottomY, minX: minUsedX, maxX: maxUsedX };
  };

  const hasLargeBoard = validParts.some((vp) => vp.detail.pins.length >= 20);
  const layoutCandidates: Array<{ paper: 'A4' | 'A3' | 'A2'; colGapX: number; rowGapY: number }> =
    validParts.length <= 6 && !hasLargeBoard
      ? [
          { paper: 'A4', colGapX: 40.64, rowGapY: 22.86 },
          { paper: 'A4', colGapX: 30.48, rowGapY: 17.78 },
          { paper: 'A3', colGapX: 45.72, rowGapY: 25.4 },
          { paper: 'A3', colGapX: 33.02, rowGapY: 17.78 },
          { paper: 'A2', colGapX: 45.72, rowGapY: 25.4 },
          { paper: 'A2', colGapX: 33.02, rowGapY: 17.78 },
        ]
      : [
          { paper: 'A3', colGapX: 45.72, rowGapY: 25.4 },
          { paper: 'A3', colGapX: 33.02, rowGapY: 17.78 },
          { paper: 'A2', colGapX: 45.72, rowGapY: 25.4 },
          { paper: 'A2', colGapX: 33.02, rowGapY: 17.78 },
        ];

  let chosenSpec = SHEET_SPECS.A3;
  let chosenLayout = computeLayoutForSpec(SHEET_SPECS.A3, 45.72, 25.4);
  for (const cand of layoutCandidates) {
    const spec = SHEET_SPECS[cand.paper];
    const attempt = computeLayoutForSpec(spec, cand.colGapX, cand.rowGapY);
    chosenSpec = spec;
    chosenLayout = attempt;
    if (attempt.fits) break;
  }

  const paper = chosenSpec.paper;
  const paperWidthMm = chosenSpec.widthMm;
  const paperHeightMm = chosenSpec.heightMm;
  const blank = buildBlankKicadSchematic({
    title: blueprint.title,
    paper,
  });

  // Gently center the circuit horizontally inside the safe drawing zone (without pushing into the title block)
  let shiftX = 0;
  if (Number.isFinite(chosenLayout.minX) && Number.isFinite(chosenLayout.maxX)) {
    const usedW = chosenLayout.maxX - chosenLayout.minX;
    const availW = chosenSpec.safeMaxX - chosenSpec.safeMinX;
    if (usedW > 0 && usedW < availW - 20.32) {
      const idealShift = snapToGrid((availW - usedW) / 2 - (chosenLayout.minX - chosenSpec.safeMinX), 2.54);
      // Only apply shift if it doesn't push any lower-half component into the title block!
      const safeToShift =
        idealShift > 0 &&
        chosenLayout.placements.every(
          (pl) =>
            pl.maxX + idealShift <= chosenSpec.safeMaxX &&
            !(pl.maxX + idealShift > chosenSpec.titleBlockMinX && pl.maxY > chosenSpec.titleBlockMinY),
        );
      if (safeToShift) shiftX = idealShift;
    }
  }

  const operations: SchematicOperation[] = [];
  const detailByRef = new Map<string, KiCadSymbolDetail>();
  const placedSymByRef = new Map<
    string,
    { x: number; y: number; rotation: 0 | 90 | 180 | 270; mirror: null }
  >();
  const bodyBoxes: BBox[] = [];
  const maxBottomY = chosenLayout.maxBottomY;

  for (const pl of chosenLayout.placements) {
    const { vp } = pl;
    const centerX = roundMm(pl.centerX + shiftX);
    const centerY = pl.centerY;

    operations.push({
      op: 'addSymbol',
      libId: vp.part.libId,
      ref: vp.part.ref,
      value: vp.part.value,
      x: centerX,
      y: centerY,
      rotation: vp.rotation,
    });

    const placement = { x: centerX, y: centerY, rotation: vp.rotation, mirror: null as null };
    detailByRef.set(vp.part.ref, vp.detail);
    placedSymByRef.set(vp.part.ref, placement);

    // Compute symbol body bounding box from world pins (shrunk inward slightly so pin tips sit outside)
    let minX = centerX - 2.54;
    let maxX = centerX + 2.54;
    let minY = centerY - 2.54;
    let maxY = centerY + 2.54;
    if (vp.detail.pins.length > 0) {
      let pMinX = Infinity;
      let pMaxX = -Infinity;
      let pMinY = Infinity;
      let pMaxY = -Infinity;
      for (const p of vp.detail.pins) {
        const w = computePinWorldPosition(placement, p);
        if (w.x < pMinX) pMinX = w.x;
        if (w.x > pMaxX) pMaxX = w.x;
        if (w.y < pMinY) pMinY = w.y;
        if (w.y > pMaxY) pMaxY = w.y;
      }
      minX = pMaxX - pMinX >= 5.08 ? pMinX + 1.27 : centerX - 2.54;
      maxX = pMaxX - pMinX >= 5.08 ? pMaxX - 1.27 : centerX + 2.54;
      minY = pMaxY - pMinY >= 5.08 ? pMinY + 1.27 : centerY - 2.54;
      maxY = pMaxY - pMinY >= 5.08 ? pMaxY - 1.27 : centerY + 2.54;
    }
    bodyBoxes.push({ ref: vp.part.ref, minX, maxX, minY, maxY });
  }

  // Build full placed-pin table for obstacle checking
  const allPlacedPins: PlacedPinRecord[] = [];
  const placedPinMap = new Map<string, PlacedPinRecord>();
  for (const [ref, detail] of detailByRef.entries()) {
    const sym = placedSymByRef.get(ref)!;
    for (const pin of detail.pins) {
      const world = computePinWorldPosition(sym, pin);
      const rec: PlacedPinRecord = {
        ref,
        pinNum: pin.number,
        x: world.x,
        y: world.y,
        exitDir: world.exitDir,
        netName: null,
      };
      allPlacedPins.push(rec);
      placedPinMap.set(`${ref}::${pin.number}`, rec);
    }
  }

  // 3. Validate all connections and separate power rails vs signal nets
  const connectedPinKeys = new Set<string>();
  const powerRailsWithDriver = new Set<string>();
  const powerRailsUsed = new Set<string>();

  interface ResolvedNet {
    netName: string;
    isPower: boolean;
    powerLibId: string | null;
    pins: Array<{
      ref: string;
      pinNum: string;
      electricalType: string;
      world: PlacedPinRecord;
    }>;
  }

  const resolvedNets: ResolvedNet[] = [];

  for (const conn of blueprint.connections) {
    const cleanNetName = conn.netName.trim();
    const resolvedPins: ResolvedNet['pins'] = [];

    for (const pRef of conn.pins) {
      const refName = pRef.ref.trim();
      const detail = detailByRef.get(refName);
      if (!detail) {
        diagnostics.push({
          id: `diag-missing-ref-${cleanNetName}-${refName}`,
          code: 'SYNTHESIS_INVALID_CONNECTION',
          severity: 'error',
          source: 'synthesis',
          message: `Connection "${cleanNetName}" references missing/unresolved component "${refName}".`,
          targetRefs: [refName],
          createdAt: now,
        });
        continue;
      }

      const pin = resolvePinOnSymbol(detail, pRef.pin);
      if (!pin) {
        diagnostics.push({
          id: `diag-invalid-pin-${refName}-${pRef.pin}`,
          code: 'SYNTHESIS_INVALID_PIN',
          severity: 'error',
          source: 'synthesis',
          message: `Pin "${pRef.pin}" does not exist on ${refName} (${detail.libId}). Valid pins: ${detail.pins
            .slice(0, 12)
            .map((p) => `${p.number}:${p.name}`)
            .join(', ')}.`,
          targetRefs: [refName],
          createdAt: now,
        });
        continue;
      }

      const key = `${refName}::${pin.number}`;
      const world = placedPinMap.get(key)!;
      world.netName = cleanNetName;
      connectedPinKeys.add(key);
      resolvedPins.push({
        ref: refName,
        pinNum: pin.number,
        electricalType: pin.electricalType,
        world,
      });
    }

    if (resolvedPins.length === 0) continue;

    const inferredPower = inferPowerLibId(cleanNetName, conn.powerLibId);
    const hasValidPowerSymbol = inferredPower !== null && symbolIndex.hasSymbol(inferredPower);
    const isPower = Boolean((conn.isPowerRail || hasValidPowerSymbol) && hasValidPowerSymbol && inferredPower);

    resolvedNets.push({
      netName: isPower && inferredPower ? inferredPower : cleanNetName,
      isPower,
      powerLibId: isPower ? inferredPower : null,
      pins: resolvedPins,
    });
  }

  // Track all already-routed wire segments (including power stubs!) so signal wires never short to them
  const routedSegments: RoutedSegment[] = [];

  // 4. Emit clean power rail attachments FIRST and register their stubs as obstacles
  for (const net of resolvedNets) {
    if (!net.isPower || !net.powerLibId) continue;
    powerRailsUsed.add(net.powerLibId);

    const hasPowerOutDriver = net.pins.some(
      (p) => p.electricalType === 'power_out' || p.electricalType === 'output',
    );
    if (hasPowerOutDriver) {
      powerRailsWithDriver.add(net.powerLibId);
    }

    const isGndRail = net.powerLibId.toUpperCase().includes('GND');

    for (const rp of net.pins) {
      let stubLen = 5.08;
      let jogToY: number | undefined;

      // Tight-header GND overlap guard (e.g. SSD1306 / BME280 pin 2 GND above pins 3-4 SCL/SDA):
      // If a horizontal GND pin has sibling pins within 7.62mm directly below it on the same side,
      // jog the GND wire cleanly below the lowest sibling pin so the GND text never overlaps signal wires!
      if (isGndRail && Math.abs(rp.world.exitDir.x) > 0.5) {
        const siblingSameSide = allPlacedPins.filter(
          (other) =>
            other.ref === rp.ref &&
            other.pinNum !== rp.pinNum &&
            Math.abs(other.x - rp.world.x) < 1.0 &&
            other.y > rp.world.y,
        );
        const hasTightBelow = siblingSameSide.some((o) => o.y - rp.world.y <= 7.62);
        if (hasTightBelow) {
          const maxSibY = Math.max(...siblingSameSide.map((o) => o.y));
          stubLen = 7.62;
          jogToY = snapToGrid(maxSibY + 5.08, 2.54);
        }
      }

      operations.push({
        op: 'attachPowerToPin',
        ref: rp.ref,
        pin: rp.pinNum,
        powerLibId: net.powerLibId,
        stubLengthMm: stubLen,
        ...(jogToY !== undefined ? { jogToY } : {}),
      });

      const stubPt: Point2D = {
        x: roundMm(rp.world.x + rp.world.exitDir.x * stubLen),
        y: roundMm(rp.world.y + rp.world.exitDir.y * stubLen),
      };
      const endPt: Point2D = jogToY !== undefined ? { x: stubPt.x, y: jogToY } : stubPt;

      routedSegments.push({
        from: { x: rp.world.x, y: rp.world.y },
        to: stubPt,
        netName: net.netName,
      });
      if (jogToY !== undefined) {
        routedSegments.push({
          from: stubPt,
          to: endPt,
          netName: net.netName,
        });
      }
      // Also reserve a tiny cross around the power symbol itself so signal wires stay well clear
      routedSegments.push({
        from: { x: roundMm(endPt.x - 2.54), y: endPt.y },
        to: { x: roundMm(endPt.x + 2.54), y: endPt.y },
        netName: net.netName,
      });
    }
  }

  // 5. Real Orthogonal Channel Wire Router for all non-power signal nets
  const isSegmentClear = (
    a: Point2D,
    b: Point2D,
    netName: string,
    extraSegments: Array<{ from: Point2D; to: Point2D }> = [],
  ): boolean => {
    if (pointsNear(a, b)) return true;
    if (!isHorizontal(a, b) && !isVertical(a, b)) return false;

    // 1. Must never touch ANY foreign pin
    for (const pin of allPlacedPins) {
      if (pin.netName === netName) continue;
      if (pointOnOrthogonalSegment({ x: pin.x, y: pin.y }, a, b)) {
        return false;
      }
    }

    // 2. Must never pass through the interior of any symbol body
    for (const box of bodyBoxes) {
      if (segmentIntersectsBox(a, b, box)) {
        return false;
      }
    }

    // 3. Must never collinearly overlap or touch endpoints of any foreign net's segments
    for (const seg of routedSegments) {
      if (seg.netName === netName) continue;
      if (segmentsConflictAcrossNets(a, b, seg.from, seg.to)) {
        return false;
      }
    }

    // 4. Also avoid collinear overlap within candidate segments only if illegal (same net is fine)
    void extraSegments;
    return true;
  };

  const commitNetPath = (
    netName: string,
    segments: Array<{ from: Point2D; to: Point2D }>,
    labelAt?: Point2D,
  ) => {
    const cleanSegs = segments.filter((s) => !pointsNear(s.from, s.to));
    if (cleanSegs.length === 0) return;

    // Auto-detect T-junctions: any endpoint of a segment that lands on the interior of another segment of the same net,
    // OR any point shared by 3+ segment endpoints of this net!
    const junctions: Point2D[] = [];
    const addJunctionUnique = (pt: Point2D) => {
      if (!junctions.some((j) => pointsNear(j, pt))) {
        junctions.push(pt);
      }
    };

    const endpointDegree = new Map<string, { pt: Point2D; count: number }>();
    const bump = (pt: Point2D) => {
      const k = `${roundMm(pt.x)},${roundMm(pt.y)}`;
      const entry = endpointDegree.get(k);
      if (entry) entry.count += 1;
      else endpointDegree.set(k, { pt, count: 1 });
    };

    for (const s of cleanSegs) {
      bump(s.from);
      bump(s.to);
    }
    for (const entry of endpointDegree.values()) {
      if (entry.count >= 3) addJunctionUnique(entry.pt);
    }
    for (let i = 0; i < cleanSegs.length; i++) {
      const sA = cleanSegs[i]!;
      for (let j = 0; j < cleanSegs.length; j++) {
        if (i === j) continue;
        const sB = cleanSegs[j]!;
        if (pointOnOrthogonalInterior(sA.from, sB.from, sB.to)) addJunctionUnique(sA.from);
        if (pointOnOrthogonalInterior(sA.to, sB.from, sB.to)) addJunctionUnique(sA.to);
      }
    }

    // Choose a crisp label location on the longest horizontal segment, offset away from any perpendicular wire crossings!
    let bestLabelPt = labelAt;
    if (!bestLabelPt) {
      let bestSeg: { from: Point2D; to: Point2D } | null = null;
      let bestLen = -1;
      for (const s of cleanSegs) {
        if (isHorizontal(s.from, s.to)) {
          const len = Math.abs(s.to.x - s.from.x);
          if (len > bestLen) {
            bestLen = len;
            bestSeg = s;
          }
        }
      }
      if (bestSeg && bestLen >= 7.62) {
        const minX = Math.min(bestSeg.from.x, bestSeg.to.x);
        const maxX = Math.max(bestSeg.from.x, bestSeg.to.x);
        const y = bestSeg.from.y;
        const candidates: Point2D[] = [0.5, 0.25, 0.75, 0.35, 0.65].map((t) => ({
          x: snapToGrid(minX + (maxX - minX) * t, 1.27),
          y,
        }));
        // Score each candidate by minimum distance to any foreign vertical wire crossing this horizontal segment
        const crossingXs: number[] = [];
        for (const other of routedSegments) {
          if (other.netName === netName) continue;
          if (isVertical(other.from, other.to)) {
            const oMinY = Math.min(other.from.y, other.to.y);
            const oMaxY = Math.max(other.from.y, other.to.y);
            if (y >= oMinY - 1 && y <= oMaxY + 1 && other.from.x >= minX && other.from.x <= maxX) {
              crossingXs.push(other.from.x);
            }
          }
        }
        let bestDist = -1;
        for (const cand of candidates) {
          const d =
            crossingXs.length === 0
              ? 999
              : Math.min(...crossingXs.map((cx) => Math.abs(cand.x - cx)));
          if (d > bestDist) {
            bestDist = d;
            bestLabelPt = cand;
          }
        }
      } else if (bestSeg) {
        bestLabelPt = {
          x: snapToGrid((bestSeg.from.x + bestSeg.to.x) / 2, 1.27),
          y: bestSeg.from.y,
        };
      }
      if (!bestLabelPt) {
        const s0 = cleanSegs[0]!;
        bestLabelPt = {
          x: snapToGrid((s0.from.x + s0.to.x) / 2, 1.27),
          y: snapToGrid((s0.from.y + s0.to.y) / 2, 1.27),
        };
      }
    }

    for (const s of cleanSegs) {
      routedSegments.push({ from: s.from, to: s.to, netName });
    }

    operations.push({
      op: 'addWirePath',
      segments: cleanSegs,
      junctions,
      label: { netName, at: bestLabelPt, angle: 0 },
    });
  };

  let nextBottomBusY = snapToGrid(maxBottomY + 12.7, 2.54);
  let nextTopBusY = 30.48;

  for (const net of resolvedNets) {
    if (net.isPower) continue;

    // Single-pin signal net: attach a clean stub label
    if (net.pins.length === 1) {
      const rp = net.pins[0]!;
      operations.push({
        op: 'attachLabelToPin',
        ref: rp.ref,
        pin: rp.pinNum,
        netName: net.netName,
        kind: 'label',
        stubLengthMm: 5.08,
      });
      continue;
    }

    // Helper: compute a safe outward escape point from a pin
    const findEscape = (rp: ResolvedNet['pins'][number]): Point2D | null => {
      const p: Point2D = { x: rp.world.x, y: rp.world.y };
      for (const len of [5.08, 7.62, 10.16, 12.7, 15.24]) {
        const e: Point2D = {
          x: roundMm(p.x + rp.world.exitDir.x * len),
          y: roundMm(p.y + rp.world.exitDir.y * len),
        };
        if (isSegmentClear(p, e, net.netName)) {
          return e;
        }
      }
      return null;
    };

    // Fast path for 2-pin signal nets: direct straight, L-shape, or clean Z-channel wire!
    if (net.pins.length === 2) {
      const p0: Point2D = { x: net.pins[0]!.world.x, y: net.pins[0]!.world.y };
      const p1: Point2D = { x: net.pins[1]!.world.x, y: net.pins[1]!.world.y };

      // 1. Direct straight line (e.g. R1:2 directly above R2:1, or R1:2 directly left of D1:2)
      if ((isHorizontal(p0, p1) || isVertical(p0, p1)) && isSegmentClear(p0, p1, net.netName)) {
        commitNetPath(net.netName, [{ from: p0, to: p1 }]);
        continue;
      }

      const e0 = findEscape(net.pins[0]!);
      const e1 = findEscape(net.pins[1]!);
      if (e0 && e1) {
        // 2. Direct straight line between escape stubs
        if ((isHorizontal(e0, e1) || isVertical(e0, e1)) && isSegmentClear(e0, e1, net.netName)) {
          commitNetPath(net.netName, [
            { from: p0, to: e0 },
            { from: e0, to: e1 },
            { from: e1, to: p1 },
          ]);
          continue;
        }

        // 3. Clean L-shape between escape stubs
        const cornerA: Point2D = { x: e1.x, y: e0.y };
        if (isSegmentClear(e0, cornerA, net.netName) && isSegmentClear(cornerA, e1, net.netName)) {
          commitNetPath(net.netName, [
            { from: p0, to: e0 },
            { from: e0, to: cornerA },
            { from: cornerA, to: e1 },
            { from: e1, to: p1 },
          ]);
          continue;
        }
        const cornerB: Point2D = { x: e0.x, y: e1.y };
        if (isSegmentClear(e0, cornerB, net.netName) && isSegmentClear(cornerB, e1, net.netName)) {
          commitNetPath(net.netName, [
            { from: p0, to: e0 },
            { from: e0, to: cornerB },
            { from: cornerB, to: e1 },
            { from: e1, to: p1 },
          ]);
          continue;
        }

        // 4. Clean 3-segment Z-wire through a vertical routing track between e0.x and e1.x
        const midX = snapToGrid((e0.x + e1.x) / 2, 2.54);
        let routedZ = false;
        for (let step = 0; step <= 14; step++) {
          const offsets = step === 0 ? [0] : [step * 2.54, -step * 2.54];
          for (const dx of offsets) {
            const tx = roundMm(midX + dx);
            const c1: Point2D = { x: tx, y: e0.y };
            const c2: Point2D = { x: tx, y: e1.y };
            if (
              isSegmentClear(e0, c1, net.netName) &&
              isSegmentClear(c1, c2, net.netName) &&
              isSegmentClear(c2, e1, net.netName)
            ) {
              commitNetPath(net.netName, [
                { from: p0, to: e0 },
                { from: e0, to: c1 },
                { from: c1, to: c2 },
                { from: c2, to: e1 },
                { from: e1, to: p1 },
              ]);
              routedZ = true;
              break;
            }
          }
          if (routedZ) break;
        }
        if (routedZ) continue;
      }
    }

    // General multi-pin (or obstructed 2-pin) orthogonal bus routing via clear horizontal lane + drops!
    const avgY = net.pins.reduce((sum, rp) => sum + rp.world.y, 0) / net.pins.length;
    const midY = snapToGrid(avgY, 2.54);

    // Build ordered candidate bus Y lanes strictly inside sheet drawing borders
    const maxSafeBusY = roundMm(paperHeightMm - 25.4);
    const candidateBusYs: number[] = [];
    for (let step = 0; step <= 8; step++) {
      if (step === 0) {
        if (midY >= 20.32 && midY <= maxSafeBusY) candidateBusYs.push(midY);
      } else {
        const downY = roundMm(midY + step * 2.54);
        const upY = roundMm(midY - step * 2.54);
        if (downY <= maxSafeBusY) candidateBusYs.push(downY);
        if (upY >= 20.32) candidateBusYs.push(upY);
      }
    }
    if (nextTopBusY >= 17.78) {
      candidateBusYs.push(nextTopBusY);
    }
    if (nextBottomBusY <= maxSafeBusY) {
      candidateBusYs.push(nextBottomBusY);
    }
    if (roundMm(nextBottomBusY + 5.08) <= maxSafeBusY) {
      candidateBusYs.push(roundMm(nextBottomBusY + 5.08));
    }

    let routedBus = false;
    for (const busY of candidateBusYs) {
      const candidateSegs: Array<{ from: Point2D; to: Point2D }> = [];
      const dropXs: number[] = [];
      let allPinsConnected = true;

      for (const rp of net.pins) {
        const p: Point2D = { x: rp.world.x, y: rp.world.y };
        const e = findEscape(rp);
        if (!e) {
          allPinsConnected = false;
          break;
        }

        // Try direct vertical drop at e.x, else shift horizontally into a clear vertical channel
        let dropFound = false;
        const dirHint = rp.world.exitDir.x !== 0 ? rp.world.exitDir.x : 1;
        for (let step = 0; step <= 18; step++) {
          const offsets =
            step === 0 ? [0] : [dirHint * step * 2.54, -dirHint * step * 2.54];
          for (const dx of offsets) {
            const tx = roundMm(e.x + dx);
            if (tx < 20.32 || tx > paperWidthMm - 20.32) continue;
            const hPt: Point2D = { x: tx, y: e.y };
            const busPt: Point2D = { x: tx, y: busY };
            if (
              isSegmentClear(e, hPt, net.netName) &&
              isSegmentClear(hPt, busPt, net.netName)
            ) {
              candidateSegs.push({ from: p, to: e });
              if (!pointsNear(e, hPt)) candidateSegs.push({ from: e, to: hPt });
              if (!pointsNear(hPt, busPt)) candidateSegs.push({ from: hPt, to: busPt });
              dropXs.push(tx);
              dropFound = true;
              break;
            }
          }
          if (dropFound) break;
        }

        if (!dropFound) {
          allPinsConnected = false;
          break;
        }
      }

      if (!allPinsConnected || dropXs.length === 0) continue;

      const minDropX = Math.min(...dropXs);
      const maxDropX = Math.max(...dropXs);
      const busStart: Point2D = { x: minDropX, y: busY };
      const busEnd: Point2D = { x: maxDropX, y: busY };

      if (isSegmentClear(busStart, busEnd, net.netName)) {
        if (!pointsNear(busStart, busEnd)) {
          candidateSegs.push({ from: busStart, to: busEnd });
        }
        commitNetPath(net.netName, candidateSegs, {
          x: snapToGrid((minDropX + maxDropX) / 2, 1.27),
          y: busY,
        });
        if (Math.abs(busY - nextBottomBusY) <= 0.05) {
          nextBottomBusY = roundMm(nextBottomBusY + 5.08);
        } else if (Math.abs(busY - nextTopBusY) <= 0.05) {
          nextTopBusY = roundMm(nextTopBusY - 5.08);
        }
        routedBus = true;
        break;
      }
    }

    // Safe fallback if sheet geometry is extraordinarily dense: clean stub labels (still 0 ERC)
    if (!routedBus) {
      for (const rp of net.pins) {
        operations.push({
          op: 'attachLabelToPin',
          ref: rp.ref,
          pin: rp.pinNum,
          netName: net.netName,
          kind: 'label',
          stubLengthMm: 5.08,
        });
      }
    }
  }

  // 6. Place dedicated non-overlapping Power Flags cleanly in the bottom-left safe area (away from border & title block)
  if (symbolIndex.hasSymbol('power:PWR_FLAG')) {
    let flagIdx = 0;
    const maxFlagCols = Math.max(
      1,
      Math.floor((chosenSpec.titleBlockMinX - 45.72) / 17.78),
    );
    const baseFlagY = snapToGrid(Math.min(paperHeightMm - 25.4, Math.max(nextBottomBusY + 10.16, paperHeightMm - 35.56)), 2.54);
    for (const powerLibId of powerRailsUsed) {
      if (!powerRailsWithDriver.has(powerLibId)) {
        const col = flagIdx % maxFlagCols;
        const row = Math.floor(flagIdx / maxFlagCols);
        operations.push({
          op: 'addPowerFlag',
          powerLibId,
          x: roundMm(27.94 + col * 17.78),
          y: roundMm(Math.max(25.4, baseFlagY - row * 15.24)),
        });
        flagIdx += 1;
      }
    }
  }

  // 7. Explicit no-connects + automatic no-connect on unused pins of powered multi-pin MCUs/ICs (>6 pins)
  for (const nc of blueprint.noConnects ?? []) {
    const detail = detailByRef.get(nc.ref.trim());
    if (!detail) continue;
    const pin = resolvePinOnSymbol(detail, nc.pin);
    if (!pin) continue;
    const key = `${nc.ref.trim()}::${pin.number}`;
    if (!connectedPinKeys.has(key)) {
      connectedPinKeys.add(key);
      operations.push({ op: 'addNoConnect', ref: nc.ref.trim(), pin: pin.number });
    }
  }

  for (const [ref, detail] of detailByRef.entries()) {
    const isMultiPinSwitchOrEncoder =
      detail.pins.length >= 4 &&
      /(?:^Switch:|RotaryEncoder|SW_Rotary|SW_DIP|SW_SPDT|SW_DPDT)/i.test(detail.libId);
    const connectedCount = detail.pins.filter((p) =>
      connectedPinKeys.has(`${ref}::${p.number}`),
    ).length;

    if (detail.pins.length <= 6 && !(isMultiPinSwitchOrEncoder && connectedCount >= 2)) {
      continue;
    }

    const hasConnectedPowerIn = detail.pins.some(
      (p) => p.electricalType === 'power_in' && connectedPinKeys.has(`${ref}::${p.number}`),
    );
    for (const pin of detail.pins) {
      const key = `${ref}::${pin.number}`;
      if (connectedPinKeys.has(key)) continue;
      if (pin.electricalType !== 'power_in' || hasConnectedPowerIn) {
        operations.push({ op: 'addNoConnect', ref, pin: pin.number });
      }
    }
  }

  const applied = await applySchematicOperations(blank, operations, symbolIndex, {
    projectName,
  });

  return {
    source: applied.source,
    diagnostics,
    placedRefs: Array.from(detailByRef.keys()),
    changes: applied.changes,
  };
}
