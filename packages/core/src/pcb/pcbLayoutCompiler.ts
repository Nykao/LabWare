import crypto from 'node:crypto';
import type { PlacedSymbolInfo } from '../schematic/engine.js';
import type { ParsedKicadNetlist } from '../validation/netlistParser.js';
import {
  computeBoardPlacementLayout,
  type BoardComponentPlacement,
  type BoardPlacementLayout,
} from '../validation/postSchematicAdvisor.js';

export interface CompiledPcbLayoutResult {
  pcbSource: string;
  boardWidthMm: number;
  boardHeightMm: number;
  footprintCount: number;
  netCount: number;
  padCount: number;
  ratsnestConnections: number;
  layout: BoardPlacementLayout;
}

function escapeStr(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ');
}

function fmt(n: number): string {
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
}

/**
 * Checks whether a `.kicad_pcb` file has zero placed footprints (e.g. a blank starter shell).
 */
export function isBlankKicadPcb(source: string): boolean {
  return !/\(footprint\s+/m.test(source);
}

interface PinBinding {
  pinNum: string;
  netId: number;
  netName: string;
}

function comparePinNumbers(a: string, b: string): number {
  const na = Number.parseInt(a, 10);
  const nb = Number.parseInt(b, 10);
  const aIsNum = !Number.isNaN(na) && String(na) === a;
  const bIsNum = !Number.isNaN(nb) && String(nb) === b;
  if (aIsNum && bIsNum) return na - nb;
  if (aIsNum) return -1;
  if (bIsNum) return 1;
  return a.localeCompare(b);
}

function buildFootprintSexpr(params: {
  placement: BoardComponentPlacement;
  boardOriginX: number;
  boardOriginY: number;
  pins: PinBinding[];
}): { sexpr: string; padCount: number } {
  const { placement, boardOriginX, boardOriginY, pins } = params;
  const cx = boardOriginX + placement.xMm + placement.wMm / 2;
  const cy = boardOriginY + placement.yMm + placement.hMm / 2;
  const halfW = Math.max(2.5, placement.wMm / 2 - 0.6);
  const halfH = Math.max(1.8, placement.hMm / 2 - 0.6);
  const ref = placement.ref;
  const val = placement.value || ref;
  const fpName = `LabWare:${placement.footprintHint.replace(/[^a-zA-Z0-9._-]+/g, '_')}`;

  // Ensure at least 2 pads for passives/connectors if netlist had sparse pins
  const effectivePins: PinBinding[] =
    pins.length > 0
      ? pins
      : [
          { pinNum: '1', netId: 0, netName: '' },
          { pinNum: '2', netId: 0, netName: '' },
        ];

  const isDualRow =
    effectivePins.length >= 6 &&
    (placement.zone === 'mcu-rf' ||
      placement.zone === 'power-io' ||
      /esp32|arduino|pico|dip|soic|qfp|ic|pam|lm386|si47|l298|tb6612/i.test(
        `${placement.libId} ${placement.value} ${placement.footprintHint}`,
      ));

  const padLines: string[] = [];
  const pinCount = effectivePins.length;

  if (pinCount === 1) {
    const p = effectivePins[0]!;
    padLines.push(
      `\t\t(pad "${escapeStr(p.pinNum)}" thru_hole circle (at 0 0) (size 1.8 1.8) (drill 1.0) (layers "*.Cu" "*.Mask") (net ${p.netId} "${escapeStr(p.netName)}") (uuid "${crypto.randomUUID()}"))`,
    );
  } else if (pinCount === 2) {
    const span = Math.min(Math.max(5.08, placement.wMm - 3.0), 10.16);
    const xs = [-span / 2, span / 2];
    effectivePins.forEach((p, idx) => {
      const shape = idx === 0 ? 'rect' : 'oval';
      padLines.push(
        `\t\t(pad "${escapeStr(p.pinNum)}" thru_hole ${shape} (at ${fmt(xs[idx]!)} 0) (size 1.7 1.7) (drill 0.9) (layers "*.Cu" "*.Mask") (net ${p.netId} "${escapeStr(p.netName)}") (uuid "${crypto.randomUUID()}"))`,
      );
    });
  } else if (!isDualRow) {
    // Single-row 2.54 mm header / 3-pin TO-220 / sensor breakout / rotary encoder
    const maxPitchX = Math.max(1.27, Math.min(2.54, (placement.wMm - 2.4) / Math.max(1, pinCount - 1)));
    const pitch = maxPitchX >= 2.2 ? 2.54 : maxPitchX;
    const totalSpan = (pinCount - 1) * pitch;
    const startX = -totalSpan / 2;
    const padY = placement.hMm > 8 ? halfH - 1.8 : 0;
    effectivePins.forEach((p, idx) => {
      const shape = idx === 0 ? 'rect' : 'oval';
      const px = startX + idx * pitch;
      const padSz = pitch < 2.0 ? 1.2 : 1.65;
      const drill = pitch < 2.0 ? 0.65 : 0.95;
      padLines.push(
        `\t\t(pad "${escapeStr(p.pinNum)}" thru_hole ${shape} (at ${fmt(px)} ${fmt(padY)}) (size ${fmt(padSz)} ${fmt(padSz)}) (drill ${fmt(drill)}) (layers "*.Cu" "*.Mask") (net ${p.netId} "${escapeStr(p.netName)}") (uuid "${crypto.randomUUID()}"))`,
      );
    });
  } else {
    // Dual-row DIP / dev-board carrier (left & right pin rows)
    const leftCount = Math.ceil(pinCount / 2);
    const rightCount = pinCount - leftCount;
    const maxSideCount = Math.max(leftCount, rightCount, 2);
    const rowSpanX = Math.max(7.62, Math.min(placement.wMm - 3.2, 25.4));
    const maxPitchY = Math.max(1.27, Math.min(2.54, (placement.hMm - 3.0) / Math.max(1, maxSideCount - 1)));
    const pitchY = maxPitchY >= 2.1 ? 2.54 : maxPitchY;
    const totalY = (maxSideCount - 1) * pitchY;
    const startY = -totalY / 2;
    const padSz = pitchY < 2.0 ? 1.15 : 1.65;
    const drill = pitchY < 2.0 ? 0.6 : 0.95;

    effectivePins.forEach((p, idx) => {
      const isLeft = idx < leftCount;
      const rowIdx = isLeft ? idx : idx - leftCount;
      const px = isLeft ? -rowSpanX / 2 : rowSpanX / 2;
      const py = isLeft ? startY + rowIdx * pitchY : startY + (rightCount - 1 - rowIdx) * pitchY;
      const shape = idx === 0 ? 'rect' : 'oval';
      padLines.push(
        `\t\t(pad "${escapeStr(p.pinNum)}" thru_hole ${shape} (at ${fmt(px)} ${fmt(py)}) (size ${fmt(padSz)} ${fmt(padSz)}) (drill ${fmt(drill)}) (layers "*.Cu" "*.Mask") (net ${p.netId} "${escapeStr(p.netName)}") (uuid "${crypto.randomUUID()}"))`,
      );
    });
  }

  const refY = -(halfH + 1.4);
  const valY = halfH + 1.4;
  const crtW = halfW + 0.5;
  const crtH = halfH + 0.5;

  const sexpr = `\t(footprint "${escapeStr(fpName)}"
\t\t(layer "F.Cu")
\t\t(uuid "${crypto.randomUUID()}")
\t\t(at ${fmt(cx)} ${fmt(cy)})
\t\t(descr "${escapeStr(placement.placementReason)}")
\t\t(property "Reference" "${escapeStr(ref)}"
\t\t\t(at 0 ${fmt(refY)} 0)
\t\t\t(layer "F.SilkS")
\t\t\t(uuid "${crypto.randomUUID()}")
\t\t\t(effects (font (size 1 1) (thickness 0.15)))
\t\t)
\t\t(property "Value" "${escapeStr(val)}"
\t\t\t(at 0 ${fmt(valY)} 0)
\t\t\t(layer "F.Fab")
\t\t\t(uuid "${crypto.randomUUID()}")
\t\t\t(effects (font (size 0.9 0.9) (thickness 0.14)))
\t\t)
\t\t(fp_rect (start ${fmt(-halfW)} ${fmt(-halfH)}) (end ${fmt(halfW)} ${fmt(halfH)}) (stroke (width 0.15) (type solid)) (fill none) (layer "F.SilkS") (uuid "${crypto.randomUUID()}"))
\t\t(fp_rect (start ${fmt(-halfW)} ${fmt(-halfH)}) (end ${fmt(halfW)} ${fmt(halfH)}) (stroke (width 0.1) (type solid)) (fill none) (layer "F.Fab") (uuid "${crypto.randomUUID()}"))
\t\t(fp_rect (start ${fmt(-crtW)} ${fmt(-crtH)}) (end ${fmt(crtW)} ${fmt(crtH)}) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd") (uuid "${crypto.randomUUID()}"))
${padLines.join('\n')}
\t)`;

  return { sexpr, padCount: padLines.length };
}

function buildMountingHoleSexpr(ref: string, x: number, y: number): string {
  return `\t(footprint "MountingHole:MountingHole_3.2mm_M3"
\t\t(layer "F.Cu")
\t\t(uuid "${crypto.randomUUID()}")
\t\t(at ${fmt(x)} ${fmt(y)})
\t\t(property "Reference" "${escapeStr(ref)}"
\t\t\t(at 0 -3.2 0)
\t\t\t(layer "F.Fab")
\t\t\t(hide yes)
\t\t\t(uuid "${crypto.randomUUID()}")
\t\t\t(effects (font (size 0.8 0.8) (thickness 0.12)))
\t\t)
\t\t(property "Value" "M3"
\t\t\t(at 0 3.2 0)
\t\t\t(layer "F.Fab")
\t\t\t(hide yes)
\t\t\t(uuid "${crypto.randomUUID()}")
\t\t\t(effects (font (size 0.8 0.8) (thickness 0.12)))
\t\t)
\t\t(fp_circle (center 0 0) (end 2.9 0) (stroke (width 0.15) (type solid)) (fill none) (layer "F.SilkS") (uuid "${crypto.randomUUID()}"))
\t\t(fp_circle (center 0 0) (end 3.1 0) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd") (uuid "${crypto.randomUUID()}"))
\t\t(pad "" np_thru_hole circle (at 0 0) (size 3.2 3.2) (drill 3.2) (layers "*.Cu" "*.Mask") (uuid "${crypto.randomUUID()}"))
\t)`;
}

/**
 * Compiles a real KiCad schematic + parsed KiCad netlist into a native KiCad 10 `.kicad_pcb`
 * starter board layout containing:
 * - Real `Edge.Cuts` outline sized from `computeBoardPlacementLayout()`
 * - 4 corner M3 mounting holes
 * - Every real netlist `(net ...)` definition
 * - Collision-free placed footprints with pads bound to their exact schematic nets (instant ratsnest in KiCad PCB Editor!)
 */
export function compileBoardLayoutToKicadPcb(params: {
  symbols: PlacedSymbolInfo[];
  netlist: ParsedKicadNetlist;
  projectName: string;
}): CompiledPcbLayoutResult {
  const layout = computeBoardPlacementLayout(params.symbols, params.netlist);
  const boardOriginX = 80;
  const boardOriginY = 60;

  // Build deterministic net table: net 0 is always "" (unconnected)
  const netIdByName = new Map<string, number>();
  const netDefs: Array<{ id: number; name: string }> = [{ id: 0, name: '' }];
  let nextNetId = 1;

  for (const net of params.netlist.nets) {
    const cleanName = net.name.trim();
    if (!cleanName || netIdByName.has(cleanName)) continue;
    netIdByName.set(cleanName, nextNetId);
    netDefs.push({ id: nextNetId, name: cleanName });
    nextNetId += 1;
  }

  // Build per-component pin-to-net bindings directly from real KiCad netlist
  const pinsByRef = new Map<string, Map<string, PinBinding>>();
  for (const net of params.netlist.nets) {
    const cleanName = net.name.trim();
    const netId = netIdByName.get(cleanName) ?? 0;
    for (const node of net.nodes) {
      const ref = node.ref.trim();
      const pinNum = node.pin.trim();
      if (!ref || !pinNum) continue;
      let refMap = pinsByRef.get(ref);
      if (!refMap) {
        refMap = new Map<string, PinBinding>();
        pinsByRef.set(ref, refMap);
      }
      refMap.set(pinNum, { pinNum, netId, netName: cleanName });
    }
  }

  const netLines = netDefs.map((n) => `\t(net ${n.id} "${escapeStr(n.name)}")`).join('\n');

  const footprintBlocks: string[] = [];
  let totalPads = 0;

  // 4 corner M3 mounting holes (inset 3.8 mm inside board corners)
  const holeInset = 3.8;
  const holes: Array<[string, number, number]> = [
    ['H1', boardOriginX + holeInset, boardOriginY + holeInset],
    ['H2', boardOriginX + layout.boardWidthMm - holeInset, boardOriginY + holeInset],
    ['H3', boardOriginX + holeInset, boardOriginY + layout.boardHeightMm - holeInset],
    [
      'H4',
      boardOriginX + layout.boardWidthMm - holeInset,
      boardOriginY + layout.boardHeightMm - holeInset,
    ],
  ];
  for (const [hRef, hx, hy] of holes) {
    footprintBlocks.push(buildMountingHoleSexpr(hRef, hx, hy));
  }

  for (const placement of layout.components) {
    const refPinMap = pinsByRef.get(placement.ref);
    const pins = refPinMap
      ? Array.from(refPinMap.values()).sort((a, b) => comparePinNumbers(a.pinNum, b.pinNum))
      : [];
    const built = buildFootprintSexpr({
      placement,
      boardOriginX,
      boardOriginY,
      pins,
    });
    footprintBlocks.push(built.sexpr);
    totalPads += built.padCount;
  }

  const x1 = boardOriginX;
  const y1 = boardOriginY;
  const x2 = boardOriginX + layout.boardWidthMm;
  const y2 = boardOriginY + layout.boardHeightMm;
  const titleLabel = `${params.projectName} · ${layout.boardWidthMm}x${layout.boardHeightMm}mm · LabWare`;

  const pcbSource = `(kicad_pcb
\t(version 20241229)
\t(generator "labware")
\t(generator_version "2.4")
\t(general
\t\t(thickness 1.6)
\t\t(legacy_teardrops no)
\t)
\t(paper "A4")
\t(layers
\t\t(0 "F.Cu" signal)
\t\t(31 "B.Cu" signal)
\t\t(32 "B.Adhes" user "B.Adhesive")
\t\t(33 "F.Adhes" user "F.Adhesive")
\t\t(34 "B.Paste" user)
\t\t(35 "F.Paste" user)
\t\t(36 "B.SilkS" user "B.Silkscreen")
\t\t(37 "F.SilkS" user "F.Silkscreen")
\t\t(38 "B.Mask" user)
\t\t(39 "F.Mask" user)
\t\t(40 "Dwgs.User" user "User.Drawings")
\t\t(41 "Cmts.User" user "User.Comments")
\t\t(44 "Edge.Cuts" user)
\t\t(46 "B.CrtYd" user "B.Courtyard")
\t\t(47 "F.CrtYd" user "F.Courtyard")
\t\t(48 "B.Fab" user)
\t\t(49 "F.Fab" user)
\t)
\t(setup
\t\t(pad_to_mask_clearance 0.05)
\t\t(allow_soldermask_bridges_in_footprints no)
\t\t(pcbplotparams
\t\t\t(layerselection 0x00010fc_ffffffff)
\t\t\t(plot_on_all_layers_selection 0x0000000_00000000)
\t\t\t(disableapertmacros no)
\t\t\t(usegerberextensions no)
\t\t\t(usegerberattributes yes)
\t\t\t(usegerberadvancedattributes yes)
\t\t\t(creategerberjobfile yes)
\t\t\t(dashed_line_dash_ratio 12.000000)
\t\t\t(dashed_line_gap_ratio 3.000000)
\t\t\t(svgprecision 4)
\t\t\t(plotframeref no)
\t\t\t(viasonmask no)
\t\t\t(mode 1)
\t\t\t(useauxorigin no)
\t\t\t(hpglpennumber 1)
\t\t\t(hpglpenspeed 20)
\t\t\t(hpglpendiameter 15.000000)
\t\t\t(pdf_front_fp_property_popups yes)
\t\t\t(pdf_back_fp_property_popups yes)
\t\t\t(dxfpolygonmode yes)
\t\t\t(dxfimperialunits yes)
\t\t\t(dxfusepcbnewfont yes)
\t\t\t(psnegative no)
\t\t\t(psa4output no)
\t\t\t(plotreference yes)
\t\t\t(plotvalue yes)
\t\t\t(plotfptext yes)
\t\t\t(plotinvisibletext no)
\t\t\t(sketchpadsonfab no)
\t\t\t(subtractmaskfromsilk no)
\t\t(outputformat 1)
\t\t\t(mirror no)
\t\t\t(drillshape 1)
\t\t\t(scaleselection 1)
\t\t\t(outputdirectory "")
\t\t)
\t)
${netLines}
\t(gr_rect (start ${fmt(x1)} ${fmt(y1)}) (end ${fmt(x2)} ${fmt(y2)}) (stroke (width 0.15) (type solid)) (fill none) (layer "Edge.Cuts") (uuid "${crypto.randomUUID()}"))
\t(gr_text "${escapeStr(titleLabel)}" (at ${fmt((x1 + x2) / 2)} ${fmt(y2 - 2.2)} 0) (layer "F.SilkS") (uuid "${crypto.randomUUID()}") (effects (font (size 1.1 1.1) (thickness 0.16))))
${footprintBlocks.join('\n')}
)
`;

  return {
    pcbSource,
    boardWidthMm: layout.boardWidthMm,
    boardHeightMm: layout.boardHeightMm,
    footprintCount: layout.components.length,
    netCount: netDefs.length - 1,
    padCount: totalPads,
    ratsnestConnections: layout.ratsnest.length,
    layout,
  };
}
