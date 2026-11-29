import crypto from 'node:crypto';
import {
  escapeSexprString,
  findChild,
  findChildren,
  getAtomNumber,
  getAtomString,
  getTag,
  isList,
  parseSexpr,
  type SexprList,
} from '../sexpr/parser.js';
import type { KiCadSymbolPin } from '../symbols/parser.js';
import type { SymbolLibraryIndex } from '../symbols/symbolIndex.js';

export interface Point2D {
  x: number;
  y: number;
}

export interface PlacedSymbolInfo {
  uuid: string;
  libId: string;
  ref: string;
  value: string;
  footprint: string;
  datasheet: string;
  x: number;
  y: number;
  rotation: number;
  mirror: 'x' | 'y' | null;
  unit: number;
  isPower: boolean;
  start: number;
  end: number;
}

export interface WireSegmentInfo {
  uuid: string;
  startPoint: Point2D;
  endPoint: Point2D;
  start: number;
  end: number;
}

export interface LabelInfo {
  kind: 'label' | 'global_label' | 'hierarchical_label';
  name: string;
  x: number;
  y: number;
  angle: number;
  uuid: string;
  start: number;
  end: number;
}

export interface JunctionInfo {
  x: number;
  y: number;
  uuid: string;
  start: number;
  end: number;
}

export interface NoConnectInfo {
  x: number;
  y: number;
  uuid: string;
  start: number;
  end: number;
}

export interface ParsedSchematic {
  version: string;
  rootUuid: string;
  paper: string;
  embeddedLibIds: string[];
  symbols: PlacedSymbolInfo[];
  wires: WireSegmentInfo[];
  labels: LabelInfo[];
  junctions: JunctionInfo[];
  noConnects: NoConnectInfo[];
  /** Source offset right before closing `)` of `(lib_symbols ...)` */
  libSymbolsCloseOffset: number;
  /** Source offset right before `(sheet_instances ...)` or closing `)` of root `(kicad_sch ...)` */
  bodyInsertOffset: number;
}

export class SchematicEngineError extends Error {
  readonly code:
    | 'INVALID_SCHEMATIC'
    | 'SYMBOL_NOT_FOUND'
    | 'PIN_NOT_FOUND'
    | 'REF_NOT_FOUND'
    | 'DUPLICATE_REF'
    | 'LOCK_CONFLICT';
  readonly lockedRefs?: string[];

  constructor(
    code: SchematicEngineError['code'],
    message: string,
    details?: { lockedRefs?: string[] },
  ) {
    super(message);
    this.name = 'SchematicEngineError';
    this.code = code;
    this.lockedRefs = details?.lockedRefs;
  }
}

export type SchematicOperation =
  | {
      op: 'addSymbol';
      libId: string;
      ref: string;
      value?: string;
      x: number;
      y: number;
      rotation?: 0 | 90 | 180 | 270;
      mirror?: 'x' | 'y' | null;
      unit?: number;
      footprint?: string;
      datasheet?: string;
    }
  | {
      op: 'removeSymbol';
      ref: string;
      removeAttachedWires?: boolean;
    }
  | {
      op: 'updateProperty';
      ref: string;
      property: 'Reference' | 'Value' | 'Footprint' | 'Datasheet' | string;
      value: string;
    }
  | {
      op: 'replaceSymbol';
      ref: string;
      newLibId: string;
      newValue?: string;
    }
  | {
      op: 'connectPins';
      from: { ref: string; pin: string };
      to: { ref: string; pin: string };
      style?: 'wire' | 'label';
      netName?: string;
    }
  | {
      op: 'attachLabelToPin';
      ref: string;
      pin: string;
      netName: string;
      kind?: 'label' | 'global_label';
      stubLengthMm?: number;
    }
  | {
      op: 'attachPowerToPin';
      ref: string;
      pin: string;
      powerLibId: string;
      stubLengthMm?: number;
      /** Optional vertical jog target Y (mm) after horizontal stub so tight headers avoid GND text overlap. */
      jogToY?: number;
    }
  | {
      op: 'addNoConnect';
      ref: string;
      pin: string;
    }
  | {
      op: 'disconnectPin';
      ref: string;
      pin: string;
    }
  | {
      op: 'addWirePath';
      segments: Array<{ from: Point2D; to: Point2D }>;
      junctions?: Point2D[];
      label?: { netName: string; at: Point2D; angle?: number };
    }
  | {
      op: 'addPowerFlag';
      powerLibId: string;
      x: number;
      y: number;
    };

export interface ApplyOperationsOptions {
  projectName?: string;
  lockedRefs?: string[];
}

export interface ApplyOperationsResult {
  source: string;
  parsed: ParsedSchematic;
  appliedCount: number;
  changes: string[];
}

export function roundMm(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function snapToGrid(n: number, gridMm = 1.27): number {
  return roundMm(Math.round(n / gridMm) * gridMm);
}

export function fmtCoord(n: number): string {
  const r = roundMm(n);
  return Object.is(r, -0) ? '0' : String(r);
}

/**
 * Exact KiCad pin world-coordinate transform from `.kicad_sym` (Y-up) into `.kicad_sch` (Y-down),
 * accounting for symbol `(at x y rotation)` and optional `(mirror x|y)`.
 */
export function computePinWorldPosition(
  symbolPos: { x: number; y: number; rotation: number; mirror: 'x' | 'y' | null },
  pin: Pick<KiCadSymbolPin, 'x' | 'y' | 'angle'>,
): { x: number; y: number; exitDir: Point2D } {
  // 1. Apply mirror in symbol space (Y-up)
  let mx = pin.x;
  let my = pin.y;
  let pinAngle = pin.angle;

  if (symbolPos.mirror === 'x') {
    my = -my;
    pinAngle = (360 - pinAngle) % 360;
  } else if (symbolPos.mirror === 'y') {
    mx = -mx;
    pinAngle = (180 - pinAngle + 360) % 360;
  }

  // 2. Apply CCW rotation in Y-up symbol space
  const rad = ((symbolPos.rotation % 360) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rx = mx * cos - my * sin;
  const ry = mx * sin + my * cos;

  // 3. Convert Y-up symbol offset into Y-down schematic coordinates
  const worldX = roundMm(symbolPos.x + rx);
  const worldY = roundMm(symbolPos.y - ry);

  // Pin `angle` points inward toward symbol body; outward stub direction is opposite (+180°)
  const totalInwardDeg = (pinAngle + symbolPos.rotation + 360) % 360;
  const outwardRad = (((totalInwardDeg + 180) % 360) * Math.PI) / 180;
  const exitDir = {
    x: roundMm(Math.cos(outwardRad)),
    y: roundMm(-Math.sin(outwardRad)),
  };

  return { x: worldX, y: worldY, exitDir };
}

function getSymbolProp(symNode: SexprList, key: string): string {
  for (const prop of findChildren(symNode, 'property')) {
    if (getAtomString(prop.items[1]) === key) {
      return getAtomString(prop.items[2]) ?? '';
    }
  }
  return '';
}

export function pointsNear(a: Point2D, b: Point2D, eps = 0.02): boolean {
  return Math.abs(a.x - b.x) <= eps && Math.abs(a.y - b.y) <= eps;
}

/**
 * Parses a real KiCad `.kicad_sch` file into a structured summary with exact source offsets
 * so untouched regions remain byte-for-byte identical during lossless patching.
 */
export function parseKicadSchematic(source: string): ParsedSchematic {
  const roots = parseSexpr(source);
  const root = roots.find((r) => isList(r) && getTag(r) === 'kicad_sch') as SexprList | undefined;
  if (!root) {
    throw new SchematicEngineError('INVALID_SCHEMATIC', 'Missing root (kicad_sch ...) expression.');
  }

  const versionNode = findChild(root, 'version');
  const uuidNode = findChild(root, 'uuid');
  const paperNode = findChild(root, 'paper');
  const libSymbolsNode = findChild(root, 'lib_symbols');
  const sheetInstancesNode = findChild(root, 'sheet_instances');

  const embeddedLibIds: string[] = [];
  if (libSymbolsNode) {
    for (const sym of findChildren(libSymbolsNode, 'symbol')) {
      const id = getAtomString(sym.items[1]);
      if (id) embeddedLibIds.push(id);
    }
  }

  const symbols: PlacedSymbolInfo[] = [];
  for (const sym of findChildren(root, 'symbol')) {
    const libId = getAtomString(findChild(sym, 'lib_id')?.items[1]) ?? '';
    const atNode = findChild(sym, 'at');
    const mirrorNode = findChild(sym, 'mirror');
    const unitNode = findChild(sym, 'unit');
    const symUuidNode = findChild(sym, 'uuid');
    const ref = getSymbolProp(sym, 'Reference');
    const value = getSymbolProp(sym, 'Value');
    const footprint = getSymbolProp(sym, 'Footprint');
    const datasheet = getSymbolProp(sym, 'Datasheet');
    const rawMirror = mirrorNode ? getAtomString(mirrorNode.items[1]) : null;
    const mirror = rawMirror === 'x' || rawMirror === 'y' ? rawMirror : null;

    symbols.push({
      uuid: getAtomString(symUuidNode?.items[1]) ?? '',
      libId,
      ref,
      value,
      footprint,
      datasheet,
      x: getAtomNumber(atNode?.items[1]) ?? 0,
      y: getAtomNumber(atNode?.items[2]) ?? 0,
      rotation: getAtomNumber(atNode?.items[3]) ?? 0,
      mirror,
      unit: getAtomNumber(unitNode?.items[1]) ?? 1,
      isPower: ref.startsWith('#PWR') || ref.startsWith('#FLG') || libId.startsWith('power:'),
      start: sym.start,
      end: sym.end,
    });
  }

  const wires: WireSegmentInfo[] = [];
  for (const wire of findChildren(root, 'wire')) {
    const ptsNode = findChild(wire, 'pts');
    const xys = ptsNode ? findChildren(ptsNode, 'xy') : [];
    if (xys.length >= 2) {
      wires.push({
        uuid: getAtomString(findChild(wire, 'uuid')?.items[1]) ?? '',
        startPoint: {
          x: getAtomNumber(xys[0]!.items[1]) ?? 0,
          y: getAtomNumber(xys[0]!.items[2]) ?? 0,
        },
        endPoint: {
          x: getAtomNumber(xys[1]!.items[1]) ?? 0,
          y: getAtomNumber(xys[1]!.items[2]) ?? 0,
        },
        start: wire.start,
        end: wire.end,
      });
    }
  }

  const labels: LabelInfo[] = [];
  for (const kind of ['label', 'global_label', 'hierarchical_label'] as const) {
    for (const node of findChildren(root, kind)) {
      const atNode = findChild(node, 'at');
      labels.push({
        kind,
        name: getAtomString(node.items[1]) ?? '',
        x: getAtomNumber(atNode?.items[1]) ?? 0,
        y: getAtomNumber(atNode?.items[2]) ?? 0,
        angle: getAtomNumber(atNode?.items[3]) ?? 0,
        uuid: getAtomString(findChild(node, 'uuid')?.items[1]) ?? '',
        start: node.start,
        end: node.end,
      });
    }
  }

  const junctions: JunctionInfo[] = [];
  for (const j of findChildren(root, 'junction')) {
    const atNode = findChild(j, 'at');
    junctions.push({
      x: getAtomNumber(atNode?.items[1]) ?? 0,
      y: getAtomNumber(atNode?.items[2]) ?? 0,
      uuid: getAtomString(findChild(j, 'uuid')?.items[1]) ?? '',
      start: j.start,
      end: j.end,
    });
  }

  const noConnects: NoConnectInfo[] = [];
  for (const nc of findChildren(root, 'no_connect')) {
    const atNode = findChild(nc, 'at');
    noConnects.push({
      x: getAtomNumber(atNode?.items[1]) ?? 0,
      y: getAtomNumber(atNode?.items[2]) ?? 0,
      uuid: getAtomString(findChild(nc, 'uuid')?.items[1]) ?? '',
      start: nc.start,
      end: nc.end,
    });
  }

  return {
    version: getAtomString(versionNode?.items[1]) ?? '20250114',
    rootUuid: getAtomString(uuidNode?.items[1]) ?? crypto.randomUUID(),
    paper: getAtomString(paperNode?.items[1]) ?? 'A4',
    embeddedLibIds,
    symbols,
    wires,
    labels,
    junctions,
    noConnects,
    libSymbolsCloseOffset: libSymbolsNode ? libSymbolsNode.end - 1 : -1,
    bodyInsertOffset: sheetInstancesNode ? sheetInstancesNode.start : root.end - 1,
  };
}

/**
 * Creates a clean, minimal KiCad 10 `.kicad_sch` document ready for desktop KiCad and `kicad-cli`.
 */
export function buildBlankKicadSchematic(options: {
  title?: string;
  paper?: string;
  rootUuid?: string;
} = {}): string {
  const rootUuid = options.rootUuid ?? crypto.randomUUID();
  const paper = options.paper ?? 'A4';
  const today = new Date().toISOString().slice(0, 10);
  const titleBlock = options.title
    ? `\t(title_block\n\t\t(title "${escapeSexprString(options.title)}")\n\t\t(date "${today}")\n\t\t(comment 1 "Generated draft via LabWare — verify all connections, ratings, and polarities before powering")\n\t)\n`
    : '';

  return `(kicad_sch
\t(version 20250114)
\t(generator "labware")
\t(generator_version "2.0")
\t(uuid "${rootUuid}")
\t(paper "${escapeSexprString(paper)}")
${titleBlock}\t(lib_symbols
\t)
\t(sheet_instances
\t\t(path "/"
\t\t\t(page "1")
\t\t)
\t)
)
`;
}

export function buildMinimalKicadProjectJson(projectName: string): string {
  return `${JSON.stringify(
    {
      meta: { filename: `${projectName}.kicad_pro`, version: 1 },
      schematic: {
        legacy_lib_dir: '',
        legacy_lib_list: [],
      },
    },
    null,
    2,
  )}\n`;
}

function buildWireSexpr(a: Point2D, b: Point2D): string {
  return `\t(wire
\t\t(pts
\t\t\t(xy ${fmtCoord(a.x)} ${fmtCoord(a.y)}) (xy ${fmtCoord(b.x)} ${fmtCoord(b.y)})
\t\t)
\t\t(stroke
\t\t\t(width 0)
\t\t\t(type default)
\t\t)
\t\t(uuid "${crypto.randomUUID()}")
\t)\n`;
}

function buildJunctionSexpr(pt: Point2D): string {
  return `\t(junction
\t\t(at ${fmtCoord(pt.x)} ${fmtCoord(pt.y)})
\t\t(diameter 0)
\t\t(color 0 0 0 0)
\t\t(uuid "${crypto.randomUUID()}")
\t)\n`;
}

function buildNoConnectSexpr(pt: Point2D): string {
  return `\t(no_connect
\t\t(at ${fmtCoord(pt.x)} ${fmtCoord(pt.y)})
\t\t(uuid "${crypto.randomUUID()}")
\t)\n`;
}

function buildLabelSexpr(
  kind: 'label' | 'global_label',
  netName: string,
  pt: Point2D,
  angle = 0,
): string {
  const esc = escapeSexprString(netName);
  if (kind === 'global_label') {
    return `\t(global_label "${esc}"
\t\t(shape bidirectional)
\t\t(at ${fmtCoord(pt.x)} ${fmtCoord(pt.y)} ${angle})
\t\t(effects
\t\t\t(font
\t\t\t\t(size 1.27 1.27)
\t\t\t)
\t\t)
\t\t(uuid "${crypto.randomUUID()}")
\t)\n`;
  }
  return `\t(label "${esc}"
\t\t(at ${fmtCoord(pt.x)} ${fmtCoord(pt.y)} ${angle})
\t\t(effects
\t\t\t(font
\t\t\t\t(size 1.27 1.27)
\t\t\t)
\t\t)
\t\t(uuid "${crypto.randomUUID()}")
\t)\n`;
}

function buildPlacedSymbolSexpr(params: {
  libId: string;
  ref: string;
  value: string;
  footprint: string;
  datasheet: string;
  x: number;
  y: number;
  rotation: number;
  mirror: 'x' | 'y' | null;
  unit: number;
  pinNumbers: string[];
  pins?: KiCadSymbolPin[];
  projectName: string;
  rootUuid: string;
  isPower: boolean;
}): string {
  const uuid = crypto.randomUUID();
  const mirrorLine = params.mirror ? `\t\t(mirror ${params.mirror})\n` : '';
  const refHide = params.isPower ? ' (hide yes)' : '';

  let refX = params.x;
  let refY = params.y - 5.08;
  let valX = params.x;
  let valY = params.y + 5.08;
  let propJustify = '';

  if (params.isPower) {
    const upperVal = params.value.toUpperCase();
    const isBottomLabelPower =
      upperVal.includes('GND') || upperVal === 'VSS' || upperVal === 'PWR_FLAG';
    refX = params.x;
    refY = isBottomLabelPower ? params.y - 3.81 : params.y + 3.81;
    valX = params.x;
    valY = isBottomLabelPower ? params.y + 5.08 : params.y - 3.81;
  } else {
    const isVerticalTwoPinPassive =
      (params.libId === 'Device:R' ||
        params.libId === 'Device:C' ||
        params.libId === 'Device:C_Polarized' ||
        params.libId === 'Device:L') &&
      (params.rotation === 0 || params.rotation === 180);

    if (isVerticalTwoPinPassive) {
      // Standard KiCad convention: place Reference & Value cleanly to the right of vertical passives
      refX = roundMm(params.x + 3.81);
      refY = roundMm(params.y - 1.27);
      valX = roundMm(params.x + 3.81);
      valY = roundMm(params.y + 1.27);
      propJustify = ' (justify left)';
    } else if (params.pins && params.pins.length > 4) {
      // Multi-pin IC or Maker board: position Reference cleanly above and Value cleanly below the symbol body
      let minWorldY = params.y - 5.08;
      let maxWorldY = params.y + 5.08;
      const fakeSym = {
        x: params.x,
        y: params.y,
        rotation: params.rotation,
        mirror: params.mirror,
      };
      for (const p of params.pins) {
        const w = computePinWorldPosition(fakeSym, p);
        if (w.y < minWorldY) minWorldY = w.y;
        if (w.y > maxWorldY) maxWorldY = w.y;
      }
      refX = params.x;
      refY = roundMm(minWorldY - 3.81);
      valX = params.x;
      valY = roundMm(maxWorldY + 3.81);
    }
  }

  const pinLines = params.pinNumbers
    .map((num) => `\t\t(pin "${escapeSexprString(num)}" (uuid "${crypto.randomUUID()}"))`)
    .join('\n');

  return `\t(symbol
\t\t(lib_id "${escapeSexprString(params.libId)}")
\t\t(at ${fmtCoord(params.x)} ${fmtCoord(params.y)} ${params.rotation})
${mirrorLine}\t\t(unit ${params.unit})
\t\t(exclude_from_sim no)
\t\t(in_bom ${params.isPower ? 'no' : 'yes'})
\t\t(on_board ${params.isPower ? 'no' : 'yes'})
\t\t(dnp no)
\t\t(uuid "${uuid}")
\t\t(property "Reference" "${escapeSexprString(params.ref)}"
\t\t\t(at ${fmtCoord(refX)} ${fmtCoord(refY)} 0)
\t\t\t(effects (font (size 1.27 1.27))${propJustify}${refHide})
\t\t)
\t\t(property "Value" "${escapeSexprString(params.value)}"
\t\t\t(at ${fmtCoord(valX)} ${fmtCoord(valY)} 0)
\t\t\t(effects (font (size 1.27 1.27))${propJustify})
\t\t)
\t\t(property "Footprint" "${escapeSexprString(params.footprint)}"
\t\t\t(at ${fmtCoord(params.x)} ${fmtCoord(params.y)} 0)
\t\t\t(effects (font (size 1.27 1.27)) (hide yes))
\t\t)
\t\t(property "Datasheet" "${escapeSexprString(params.datasheet)}"
\t\t\t(at ${fmtCoord(params.x)} ${fmtCoord(params.y)} 0)
\t\t\t(effects (font (size 1.27 1.27)) (hide yes))
\t\t)
${pinLines ? `${pinLines}\n` : ''}\t\t(instances
\t\t\t(project "${escapeSexprString(params.projectName)}"
\t\t\t\t(path "/${params.rootUuid}"
\t\t\t\t\t(reference "${escapeSexprString(params.ref)}")
\t\t\t\t\t(unit ${params.unit})
\t\t\t\t)
\t\t\t)
\t\t)
\t)\n`;
}

function insertAt(source: string, offset: number, insertion: string): string {
  return `${source.slice(0, offset)}${insertion}${source.slice(offset)}`;
}

function replaceSpan(source: string, start: number, end: number, replacement: string): string {
  return `${source.slice(0, start)}${replacement}${source.slice(end)}`;
}

function removeSpanCleanly(source: string, start: number, end: number): string {
  // Trim leading tabs on the line and one trailing newline so removal leaves clean indentation
  let s = start;
  while (s > 0 && (source[s - 1] === '\t' || source[s - 1] === ' ')) s--;
  let e = end;
  if (source[e] === '\r' && source[e + 1] === '\n') e += 2;
  else if (source[e] === '\n') e += 1;
  return `${source.slice(0, s)}${source.slice(e)}`;
}

function ensureEmbeddedLibSymbol(
  source: string,
  libId: string,
  standaloneSexpr: string,
): string {
  const parsed = parseKicadSchematic(source);
  if (parsed.embeddedLibIds.includes(libId)) return source;

  if (parsed.libSymbolsCloseOffset < 0) {
    // Insert a fresh `(lib_symbols ...)` section before bodyInsertOffset
    return insertAt(source, parsed.bodyInsertOffset, `\t(lib_symbols\n${standaloneSexpr}\n\t)\n`);
  }

  // Insert right before closing `)` of `(lib_symbols ...)`
  const prefix = source[parsed.libSymbolsCloseOffset - 1] === '\n' ? '' : '\n';
  return insertAt(source, parsed.libSymbolsCloseOffset, `${prefix}${standaloneSexpr}\n\t`);
}

function nextPowerRef(parsed: ParsedSchematic, isFlag: boolean): string {
  const prefix = isFlag ? '#FLG' : '#PWR';
  let maxN = 0;
  for (const sym of parsed.symbols) {
    if (sym.ref.startsWith(prefix)) {
      const n = Number.parseInt(sym.ref.slice(prefix.length), 10);
      if (Number.isFinite(n) && n > maxN) maxN = n;
    }
  }
  return `${prefix}${String(maxN + 1).padStart(2, '0')}`;
}

function findPinOnDetail(pins: KiCadSymbolPin[], query: string): KiCadSymbolPin | undefined {
  const exactNum = pins.find((p) => p.number === query);
  if (exactNum) return exactNum;
  const exactName = pins.find((p) => p.name === query);
  if (exactName) return exactName;
  const upper = query.toUpperCase();
  return pins.find(
    (p) => p.number.toUpperCase() === upper || p.name.toUpperCase() === upper,
  );
}

function isPointOnSegmentInterior(pt: Point2D, a: Point2D, b: Point2D, eps = 0.02): boolean {
  if (pointsNear(pt, a, eps) || pointsNear(pt, b, eps)) return false;
  // Horizontal segment
  if (Math.abs(a.y - b.y) <= eps && Math.abs(pt.y - a.y) <= eps) {
    const minX = Math.min(a.x, b.x) + eps;
    const maxX = Math.max(a.x, b.x) - eps;
    return pt.x >= minX && pt.x <= maxX;
  }
  // Vertical segment
  if (Math.abs(a.x - b.x) <= eps && Math.abs(pt.x - a.x) <= eps) {
    const minY = Math.min(a.y, b.y) + eps;
    const maxY = Math.max(a.y, b.y) - eps;
    return pt.y >= minY && pt.y <= maxY;
  }
  return false;
}

function routeOrthogonalSegments(from: Point2D, to: Point2D): Array<[Point2D, Point2D]> {
  if (pointsNear(from, to)) return [];
  if (Math.abs(from.x - to.x) <= 0.02 || Math.abs(from.y - to.y) <= 0.02) {
    return [[from, to]];
  }
  const midX = snapToGrid((from.x + to.x) / 2, 1.27);
  const p1: Point2D = { x: midX, y: from.y };
  const p2: Point2D = { x: midX, y: to.y };
  const segs: Array<[Point2D, Point2D]> = [];
  if (!pointsNear(from, p1)) segs.push([from, p1]);
  if (!pointsNear(p1, p2)) segs.push([p1, p2]);
  if (!pointsNear(p2, to)) segs.push([p2, to]);
  return segs;
}

function updatePropertyInSymbolNode(
  source: string,
  sym: PlacedSymbolInfo,
  propName: string,
  newValue: string,
): string {
  const symSlice = source.slice(sym.start, sym.end);
  const roots = parseSexpr(symSlice);
  const symNode = roots[0];
  if (!isList(symNode)) {
    throw new SchematicEngineError('INVALID_SCHEMATIC', `Could not parse symbol ${sym.ref}`);
  }

  let updatedSlice = symSlice;
  const props = findChildren(symNode, 'property');
  const existing = props.find((p) => getAtomString(p.items[1]) === propName);

  if (existing && existing.items[2]) {
    const valAtom = existing.items[2]!;
    updatedSlice = replaceSpan(
      updatedSlice,
      valAtom.start,
      valAtom.end,
      `"${escapeSexprString(newValue)}"`,
    );
  } else {
    // Add new hidden property right before `(instances` or closing `)`
    const instancesNode = findChild(symNode, 'instances');
    const insertPos = instancesNode ? instancesNode.start : symNode.end - 1;
    const propSexpr = `\t\t(property "${escapeSexprString(propName)}" "${escapeSexprString(newValue)}"\n\t\t\t(at ${fmtCoord(sym.x)} ${fmtCoord(sym.y)} 0)\n\t\t\t(effects (font (size 1.27 1.27)) (hide yes))\n\t\t)\n\t\t`;
    updatedSlice = insertAt(updatedSlice, insertPos, propSexpr);
  }

  // If Reference changed, also update `(instances ... (reference "..."))`
  if (propName === 'Reference') {
    const reparsed = parseSexpr(updatedSlice)[0];
    if (isList(reparsed)) {
      const instances = findChild(reparsed, 'instances');
      if (instances) {
        for (const proj of findChildren(instances, 'project')) {
          for (const pathNode of findChildren(proj, 'path')) {
            const refNode = findChild(pathNode, 'reference');
            if (refNode && refNode.items[1]) {
              updatedSlice = replaceSpan(
                updatedSlice,
                refNode.items[1]!.start,
                refNode.items[1]!.end,
                `"${escapeSexprString(newValue)}"`,
              );
            }
          }
        }
      }
    }
  }

  return replaceSpan(source, sym.start, sym.end, updatedSlice);
}

/**
 * Applies typed, lossless schematic mutations to a real `.kicad_sch` string.
 * Untouched manual KiCad S-expressions remain byte-for-byte intact.
 * Enforces `lockedRefs` so AI edits can never modify or delete pinned/locked components.
 */
export async function applySchematicOperations(
  initialSource: string,
  operations: SchematicOperation[],
  symbolIndex: SymbolLibraryIndex,
  options: ApplyOperationsOptions = {},
): Promise<ApplyOperationsResult> {
  const lockedSet = new Set((options.lockedRefs ?? []).map((r) => r.trim()).filter(Boolean));
  const projectName = options.projectName ?? 'labware_project';

  // Pre-check lock conflicts before touching anything
  const violatedLocks = new Set<string>();
  for (const op of operations) {
    if (
      (op.op === 'removeSymbol' ||
        op.op === 'updateProperty' ||
        op.op === 'replaceSymbol' ||
        op.op === 'disconnectPin') &&
      lockedSet.has(op.ref)
    ) {
      violatedLocks.add(op.ref);
    }
  }
  if (violatedLocks.size > 0) {
    const refs = Array.from(violatedLocks);
    throw new SchematicEngineError(
      'LOCK_CONFLICT',
      `Blocked edit targeting locked component(s): ${refs.join(', ')}. Unlock them first to allow changes.`,
      { lockedRefs: refs },
    );
  }

  let current = initialSource;
  const changes: string[] = [];

  for (const op of operations) {
    const parsed = parseKicadSchematic(current);

    if (op.op === 'addSymbol') {
      if (parsed.symbols.some((s) => s.ref === op.ref)) {
        throw new SchematicEngineError(
          'DUPLICATE_REF',
          `Component reference "${op.ref}" already exists in the schematic.`,
        );
      }

      const detail = await symbolIndex.getSymbol(op.libId);
      const standalone = await symbolIndex.extractLibSymbolSexpr(op.libId);
      if (!detail || !standalone) {
        throw new SchematicEngineError(
          'SYMBOL_NOT_FOUND',
          `Symbol "${op.libId}" was not found in the indexed KiCad/Maker libraries.`,
        );
      }

      current = ensureEmbeddedLibSymbol(current, op.libId, standalone);
      const afterEmbed = parseKicadSchematic(current);
      const unit = op.unit ?? 1;
      const unitPins = detail.pins.filter((p) => p.unit === unit);
      const pinNumbers = (unitPins.length > 0 ? unitPins : detail.pins).map((p) => p.number);

      const symBlock = buildPlacedSymbolSexpr({
        libId: op.libId,
        ref: op.ref,
        value: op.value ?? detail.value,
        footprint: op.footprint ?? detail.footprint,
        datasheet: op.datasheet ?? detail.datasheet,
        x: snapToGrid(op.x, 1.27),
        y: snapToGrid(op.y, 1.27),
        rotation: op.rotation ?? 0,
        mirror: op.mirror ?? null,
        unit,
        pinNumbers,
        pins: unitPins.length > 0 ? unitPins : detail.pins,
        projectName,
        rootUuid: afterEmbed.rootUuid,
        isPower: detail.isPower,
      });

      current = insertAt(current, afterEmbed.bodyInsertOffset, symBlock);
      changes.push(`Added ${op.ref} (${op.libId} = ${op.value ?? detail.value})`);
      continue;
    }

    if (op.op === 'removeSymbol') {
      const sym = parsed.symbols.find((s) => s.ref === op.ref);
      if (!sym) {
        throw new SchematicEngineError('REF_NOT_FOUND', `Component "${op.ref}" not found.`);
      }

      // Optionally collect exact pin coordinates before removing symbol so attached wires can be cleaned
      const pinPoints: Point2D[] = [];
      if (op.removeAttachedWires !== false) {
        const detail = await symbolIndex.getSymbol(sym.libId);
        if (detail) {
          for (const pin of detail.pins) {
            const world = computePinWorldPosition(sym, pin);
            pinPoints.push({ x: world.x, y: world.y });
          }
        }
      }

      // Collect spans to delete (sorted descending so offsets remain valid!)
      const spans: Array<{ start: number; end: number }> = [{ start: sym.start, end: sym.end }];
      if (pinPoints.length > 0) {
        for (const w of parsed.wires) {
          if (
            pinPoints.some((pt) => pointsNear(w.startPoint, pt) || pointsNear(w.endPoint, pt))
          ) {
            spans.push({ start: w.start, end: w.end });
          }
        }
      }

      spans.sort((a, b) => b.start - a.start);
      for (const span of spans) {
        current = removeSpanCleanly(current, span.start, span.end);
      }
      changes.push(`Removed ${op.ref} (${sym.libId})`);
      continue;
    }

    if (op.op === 'updateProperty') {
      const sym = parsed.symbols.find((s) => s.ref === op.ref);
      if (!sym) {
        throw new SchematicEngineError('REF_NOT_FOUND', `Component "${op.ref}" not found.`);
      }
      current = updatePropertyInSymbolNode(current, sym, op.property, op.value);
      changes.push(`Updated ${op.ref}.${op.property} -> ${op.value}`);
      continue;
    }

    if (op.op === 'replaceSymbol') {
      const sym = parsed.symbols.find((s) => s.ref === op.ref);
      if (!sym) {
        throw new SchematicEngineError('REF_NOT_FOUND', `Component "${op.ref}" not found.`);
      }
      const detail = await symbolIndex.getSymbol(op.newLibId);
      const standalone = await symbolIndex.extractLibSymbolSexpr(op.newLibId);
      if (!detail || !standalone) {
        throw new SchematicEngineError(
          'SYMBOL_NOT_FOUND',
          `Replacement symbol "${op.newLibId}" was not found in the indexed KiCad/Maker libraries.`,
        );
      }

      current = removeSpanCleanly(current, sym.start, sym.end);
      current = ensureEmbeddedLibSymbol(current, op.newLibId, standalone);
      const afterEmbed = parseKicadSchematic(current);

      const symBlock = buildPlacedSymbolSexpr({
        libId: op.newLibId,
        ref: sym.ref,
        value: op.newValue ?? detail.value,
        footprint: detail.footprint,
        datasheet: detail.datasheet,
        x: sym.x,
        y: sym.y,
        rotation: sym.rotation,
        mirror: sym.mirror,
        unit: 1,
        pinNumbers: detail.pins.filter((p) => p.unit === 1).map((p) => p.number),
        projectName,
        rootUuid: afterEmbed.rootUuid,
        isPower: detail.isPower,
      });

      current = insertAt(current, afterEmbed.bodyInsertOffset, symBlock);
      changes.push(`Replaced ${sym.ref}: ${sym.libId} -> ${op.newLibId}`);
      continue;
    }

    if (op.op === 'connectPins') {
      const fromSym = parsed.symbols.find((s) => s.ref === op.from.ref);
      const toSym = parsed.symbols.find((s) => s.ref === op.to.ref);
      if (!fromSym) {
        throw new SchematicEngineError('REF_NOT_FOUND', `Component "${op.from.ref}" not found.`);
      }
      if (!toSym) {
        throw new SchematicEngineError('REF_NOT_FOUND', `Component "${op.to.ref}" not found.`);
      }

      const [fromDetail, toDetail] = await Promise.all([
        symbolIndex.getSymbol(fromSym.libId),
        symbolIndex.getSymbol(toSym.libId),
      ]);
      if (!fromDetail || !toDetail) {
        throw new SchematicEngineError(
          'SYMBOL_NOT_FOUND',
          `Missing library definition for ${fromSym.libId} or ${toSym.libId}.`,
        );
      }

      const fromPin = findPinOnDetail(fromDetail.pins, op.from.pin);
      const toPin = findPinOnDetail(toDetail.pins, op.to.pin);
      if (!fromPin) {
        throw new SchematicEngineError(
          'PIN_NOT_FOUND',
          `Pin "${op.from.pin}" not found on ${fromSym.ref} (${fromSym.libId}).`,
        );
      }
      if (!toPin) {
        throw new SchematicEngineError(
          'PIN_NOT_FOUND',
          `Pin "${op.to.pin}" not found on ${toSym.ref} (${toSym.libId}).`,
        );
      }

      const pA = computePinWorldPosition(fromSym, fromPin);
      const pB = computePinWorldPosition(toSym, toPin);

      if (op.style === 'label' && op.netName) {
        const stubA: Point2D = {
          x: roundMm(pA.x + pA.exitDir.x * 5.08),
          y: roundMm(pA.y + pA.exitDir.y * 5.08),
        };
        const stubB: Point2D = {
          x: roundMm(pB.x + pB.exitDir.x * 5.08),
          y: roundMm(pB.y + pB.exitDir.y * 5.08),
        };
        const insertion =
          buildWireSexpr(pA, stubA) +
          buildLabelSexpr('label', op.netName, stubA) +
          buildWireSexpr(pB, stubB) +
          buildLabelSexpr('label', op.netName, stubB);
        current = insertAt(current, parsed.bodyInsertOffset, insertion);
        changes.push(`Connected ${op.from.ref}.${fromPin.number} <-> ${op.to.ref}.${toPin.number} via net "${op.netName}"`);
      } else {
        const segments = routeOrthogonalSegments(pA, pB);
        let insertion = segments.map(([s, e]) => buildWireSexpr(s, e)).join('');

        // Add junction dot if either endpoint lands on the interior of an existing wire
        for (const pt of [pA, pB]) {
          const hitsInterior = parsed.wires.some((w) =>
            isPointOnSegmentInterior(pt, w.startPoint, w.endPoint),
          );
          if (hitsInterior && !parsed.junctions.some((j) => pointsNear(j, pt))) {
            insertion += buildJunctionSexpr(pt);
          }
        }

        if (op.netName && segments.length > 0) {
          const mid = segments[0]![1];
          insertion += buildLabelSexpr('label', op.netName, mid);
        }

        current = insertAt(current, parsed.bodyInsertOffset, insertion);
        changes.push(`Wired ${op.from.ref}.${fromPin.number} -> ${op.to.ref}.${toPin.number}`);
      }
      continue;
    }

    if (op.op === 'attachLabelToPin') {
      const sym = parsed.symbols.find((s) => s.ref === op.ref);
      if (!sym) {
        throw new SchematicEngineError('REF_NOT_FOUND', `Component "${op.ref}" not found.`);
      }
      const detail = await symbolIndex.getSymbol(sym.libId);
      if (!detail) {
        throw new SchematicEngineError('SYMBOL_NOT_FOUND', `Symbol "${sym.libId}" not found.`);
      }
      const pin = findPinOnDetail(detail.pins, op.pin);
      if (!pin) {
        throw new SchematicEngineError(
          'PIN_NOT_FOUND',
          `Pin "${op.pin}" not found on ${sym.ref} (${sym.libId}).`,
        );
      }

      const pt = computePinWorldPosition(sym, pin);
      const stubLen = op.stubLengthMm ?? 5.08;
      const stubEnd: Point2D = {
        x: roundMm(pt.x + pt.exitDir.x * stubLen),
        y: roundMm(pt.y + pt.exitDir.y * stubLen),
      };
      const insertion =
        (stubLen > 0 ? buildWireSexpr(pt, stubEnd) : '') +
        buildLabelSexpr(op.kind ?? 'label', op.netName, stubLen > 0 ? stubEnd : pt);

      current = insertAt(current, parsed.bodyInsertOffset, insertion);
      changes.push(`Labeled ${op.ref}.${pin.number} as "${op.netName}"`);
      continue;
    }

    if (op.op === 'attachPowerToPin') {
      const sym = parsed.symbols.find((s) => s.ref === op.ref);
      if (!sym) {
        throw new SchematicEngineError('REF_NOT_FOUND', `Component "${op.ref}" not found.`);
      }
      const [symDetail, powerDetail, powerStandalone] = await Promise.all([
        symbolIndex.getSymbol(sym.libId),
        symbolIndex.getSymbol(op.powerLibId),
        symbolIndex.extractLibSymbolSexpr(op.powerLibId),
      ]);
      if (!symDetail) {
        throw new SchematicEngineError('SYMBOL_NOT_FOUND', `Symbol "${sym.libId}" not found.`);
      }
      if (!powerDetail || !powerStandalone) {
        throw new SchematicEngineError(
          'SYMBOL_NOT_FOUND',
          `Power symbol "${op.powerLibId}" not found in KiCad libraries.`,
        );
      }
      const pin = findPinOnDetail(symDetail.pins, op.pin);
      if (!pin) {
        throw new SchematicEngineError(
          'PIN_NOT_FOUND',
          `Pin "${op.pin}" not found on ${sym.ref} (${sym.libId}).`,
        );
      }

      const pt = computePinWorldPosition(sym, pin);
      const stubLen = op.stubLengthMm ?? 2.54;
      const stubEnd: Point2D = {
        x: roundMm(pt.x + pt.exitDir.x * stubLen),
        y: roundMm(pt.y + pt.exitDir.y * stubLen),
      };
      const targetPt: Point2D =
        typeof op.jogToY === 'number' && Math.abs(op.jogToY - stubEnd.y) > 0.05
          ? { x: stubEnd.x, y: snapToGrid(op.jogToY, 1.27) }
          : stubEnd;

      // Compute placement so power symbol's pin 1 lands EXACTLY at targetPt
      const powerPin = powerDetail.pins[0] ?? { x: 0, y: 0, angle: 0, number: '1' };
      const placeX = roundMm(targetPt.x - powerPin.x);
      const placeY = roundMm(targetPt.y + powerPin.y);

      current = ensureEmbeddedLibSymbol(current, op.powerLibId, powerStandalone);
      const afterEmbed = parseKicadSchematic(current);
      const isFlag = op.powerLibId.endsWith(':PWR_FLAG');
      const pwrRef = nextPowerRef(afterEmbed, isFlag);

      let wireChunk = stubLen > 0 ? buildWireSexpr(pt, stubEnd) : '';
      if (!pointsNear(stubEnd, targetPt)) {
        wireChunk += buildWireSexpr(stubEnd, targetPt);
      }
      const pwrBlock = buildPlacedSymbolSexpr({
        libId: op.powerLibId,
        ref: pwrRef,
        value: powerDetail.value,
        footprint: '',
        datasheet: '',
        x: placeX,
        y: placeY,
        rotation: 0,
        mirror: null,
        unit: 1,
        pinNumbers: powerDetail.pins.map((p) => p.number),
        projectName,
        rootUuid: afterEmbed.rootUuid,
        isPower: true,
      });

      current = insertAt(current, afterEmbed.bodyInsertOffset, wireChunk + pwrBlock);
      changes.push(`Attached ${op.powerLibId} (${pwrRef}) to ${op.ref}.${pin.number}`);
      continue;
    }

    if (op.op === 'addNoConnect') {
      const sym = parsed.symbols.find((s) => s.ref === op.ref);
      if (!sym) {
        throw new SchematicEngineError('REF_NOT_FOUND', `Component "${op.ref}" not found.`);
      }
      const detail = await symbolIndex.getSymbol(sym.libId);
      if (!detail) {
        throw new SchematicEngineError('SYMBOL_NOT_FOUND', `Symbol "${sym.libId}" not found.`);
      }
      const pin = findPinOnDetail(detail.pins, op.pin);
      if (!pin) {
        throw new SchematicEngineError(
          'PIN_NOT_FOUND',
          `Pin "${op.pin}" not found on ${sym.ref} (${sym.libId}).`,
        );
      }

      const pt = computePinWorldPosition(sym, pin);
      if (!parsed.noConnects.some((nc) => pointsNear(nc, pt))) {
        current = insertAt(current, parsed.bodyInsertOffset, buildNoConnectSexpr(pt));
        changes.push(`Added no-connect on ${op.ref}.${pin.number}`);
      }
      continue;
    }

    if (op.op === 'disconnectPin') {
      const sym = parsed.symbols.find((s) => s.ref === op.ref);
      if (!sym) {
        throw new SchematicEngineError('REF_NOT_FOUND', `Component "${op.ref}" not found.`);
      }
      const detail = await symbolIndex.getSymbol(sym.libId);
      if (!detail) {
        throw new SchematicEngineError('SYMBOL_NOT_FOUND', `Symbol "${sym.libId}" not found.`);
      }
      const pin = findPinOnDetail(detail.pins, op.pin);
      if (!pin) {
        throw new SchematicEngineError(
          'PIN_NOT_FOUND',
          `Pin "${op.pin}" not found on ${sym.ref} (${sym.libId}).`,
        );
      }

      const pt = computePinWorldPosition(sym, pin);
      const spans: Array<{ start: number; end: number }> = [];
      for (const w of parsed.wires) {
        if (pointsNear(w.startPoint, pt) || pointsNear(w.endPoint, pt)) {
          spans.push({ start: w.start, end: w.end });
        }
      }
      for (const lbl of parsed.labels) {
        if (pointsNear(lbl, pt)) {
          spans.push({ start: lbl.start, end: lbl.end });
        }
      }
      spans.sort((a, b) => b.start - a.start);
      for (const span of spans) {
        current = removeSpanCleanly(current, span.start, span.end);
      }
      changes.push(`Disconnected ${op.ref}.${pin.number} (${spans.length} element(s) removed)`);
      continue;
    }

    if (op.op === 'addWirePath') {
      let insertion = '';
      for (const seg of op.segments) {
        if (!pointsNear(seg.from, seg.to)) {
          insertion += buildWireSexpr(seg.from, seg.to);
        }
      }
      for (const jPt of op.junctions ?? []) {
        if (!parsed.junctions.some((j) => pointsNear(j, jPt))) {
          insertion += buildJunctionSexpr(jPt);
        }
      }
      if (op.label) {
        insertion += buildLabelSexpr('label', op.label.netName, op.label.at, op.label.angle ?? 0);
      }
      if (insertion) {
        current = insertAt(current, parsed.bodyInsertOffset, insertion);
        changes.push(
          `Routed wire path${op.label ? ` (${op.label.netName})` : ''} (${op.segments.length} segs)`,
        );
      }
      continue;
    }

    if (op.op === 'addPowerFlag') {
      const [powerDetail, powerStandalone, flagDetail, flagStandalone] = await Promise.all([
        symbolIndex.getSymbol(op.powerLibId),
        symbolIndex.extractLibSymbolSexpr(op.powerLibId),
        symbolIndex.getSymbol('power:PWR_FLAG'),
        symbolIndex.extractLibSymbolSexpr('power:PWR_FLAG'),
      ]);
      if (!powerDetail || !powerStandalone || !flagDetail || !flagStandalone) {
        continue;
      }

      current = ensureEmbeddedLibSymbol(current, op.powerLibId, powerStandalone);
      current = ensureEmbeddedLibSymbol(current, 'power:PWR_FLAG', flagStandalone);
      const afterEmbed = parseKicadSchematic(current);

      const isGnd =
        powerDetail.value.toUpperCase().includes('GND') ||
        powerDetail.value.toUpperCase() === 'VSS';
      const baseX = snapToGrid(op.x, 2.54);
      const topY = snapToGrid(op.y, 2.54);
      const botY = roundMm(topY + 5.08);

      const pwrPin = powerDetail.pins[0] ?? { x: 0, y: 0, angle: 0, number: '1' };
      const flgPin = flagDetail.pins[0] ?? { x: 0, y: 0, angle: 0, number: '1' };

      // Positive rails sit at top (arrow up) with PWR_FLAG below; GND sits at bottom (triangle down) with PWR_FLAG above
      const pwrTarget: Point2D = { x: baseX, y: isGnd ? botY : topY };
      const flgTarget: Point2D = { x: baseX, y: isGnd ? topY : botY };

      const pwrRef = nextPowerRef(afterEmbed, false);
      const flgRef = nextPowerRef(afterEmbed, true);

      const wireChunk = buildWireSexpr(pwrTarget, flgTarget);
      const pwrBlock = buildPlacedSymbolSexpr({
        libId: op.powerLibId,
        ref: pwrRef,
        value: powerDetail.value,
        footprint: '',
        datasheet: '',
        x: roundMm(pwrTarget.x - pwrPin.x),
        y: roundMm(pwrTarget.y + pwrPin.y),
        rotation: 0,
        mirror: null,
        unit: 1,
        pinNumbers: powerDetail.pins.map((p) => p.number),
        projectName,
        rootUuid: afterEmbed.rootUuid,
        isPower: true,
      });
      const flgBlock = buildPlacedSymbolSexpr({
        libId: 'power:PWR_FLAG',
        ref: flgRef,
        value: flagDetail.value,
        footprint: '',
        datasheet: '',
        x: roundMm(flgTarget.x - flgPin.x),
        y: roundMm(flgTarget.y + flgPin.y),
        rotation: 0,
        mirror: null,
        unit: 1,
        pinNumbers: flagDetail.pins.map((p) => p.number),
        projectName,
        rootUuid: afterEmbed.rootUuid,
        isPower: true,
      });

      current = insertAt(current, afterEmbed.bodyInsertOffset, wireChunk + pwrBlock + flgBlock);
      changes.push(`Added PWR_FLAG for ${op.powerLibId}`);
    }
  }

  return {
    source: current,
    parsed: parseKicadSchematic(current),
    appliedCount: operations.length,
    changes,
  };
}
