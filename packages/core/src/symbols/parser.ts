import {
  cloneSexpr,
  findChild,
  findChildren,
  getAtomNumber,
  getAtomString,
  getTag,
  isList,
  makeAtom,
  parseSexpr,
  serializeSexpr,
  type SexprList,
} from '../sexpr/parser.js';

export type SymbolSourceKind = 'official-kicad' | 'labware-maker';

export interface KiCadSymbolPin {
  number: string;
  name: string;
  electricalType: string;
  graphicStyle: string;
  x: number;
  y: number;
  angle: number;
  length: number;
  unit: number;
  hidden: boolean;
}

export interface KiCadSymbolSummary {
  libId: string;
  library: string;
  name: string;
  sourceKind: SymbolSourceKind;
  sourcePath: string;
  referencePrefix: string;
  value: string;
  footprint: string;
  datasheet: string;
  description: string;
  keywords: string;
  isPower: boolean;
  extendsName: string | null;
  pinCount: number;
}

export interface KiCadSymbolDetail extends KiCadSymbolSummary {
  unitCount: number;
  pins: KiCadSymbolPin[];
  makerMeta?: MakerSymbolVerificationMeta;
}

export interface MakerSymbolVerificationMeta {
  variant: string;
  category: 'board' | 'module';
  logicVoltageV: number;
  supplyVoltageRange: string;
  verifiedDate: string;
  officialDocUrl: string;
  physicalIdentification: string;
  notes: string;
  hasBuiltInI2cPullups?: boolean;
  fiveVoltOutputPins?: string[];
  isInductiveOrMotorDriver?: boolean;
  hasLipoProtection?: boolean;
}

export interface ParsedSymbolLibrary {
  libraryName: string;
  sourceKind: SymbolSourceKind;
  sourcePath: string;
  version: string | null;
  rawSymbolsByName: Map<string, SexprList>;
  detailsByName: Map<string, KiCadSymbolDetail>;
}

function getPropertyValue(symbolNode: SexprList, propName: string): string | null {
  for (const prop of findChildren(symbolNode, 'property')) {
    if (getAtomString(prop.items[1]) === propName) {
      return getAtomString(prop.items[2]) ?? '';
    }
  }
  return null;
}

function parseUnitIndexFromSubSymbolName(subName: string): number {
  // KiCad unit sub-symbol names end in `_<unit>_<style>`, e.g. `R_1_1` or `NE555_0_1`
  const match = /_(\d+)_(\d+)$/.exec(subName);
  if (!match) return 1;
  return Number.parseInt(match[1]!, 10);
}

function extractPinsFromSymbolNode(symbolNode: SexprList): {
  pins: KiCadSymbolPin[];
  unitCount: number;
} {
  const pins: KiCadSymbolPin[] = [];
  let maxUnit = 1;

  for (const sub of findChildren(symbolNode, 'symbol')) {
    const subName = getAtomString(sub.items[1]) ?? '';
    const unit = parseUnitIndexFromSubSymbolName(subName);
    if (unit > maxUnit) maxUnit = unit;

    for (const pinNode of findChildren(sub, 'pin')) {
      const electricalType = getAtomString(pinNode.items[1]) ?? 'unspecified';
      const graphicStyle = getAtomString(pinNode.items[2]) ?? 'line';
      const atNode = findChild(pinNode, 'at');
      const lengthNode = findChild(pinNode, 'length');
      const nameNode = findChild(pinNode, 'name');
      const numberNode = findChild(pinNode, 'number');
      const hideNode = findChild(pinNode, 'hide');
      const hidden =
        hideNode !== undefined
          ? getAtomString(hideNode.items[1]) !== 'no'
          : pinNode.items.some((it) => it.kind === 'atom' && it.value === 'hide');

      const x = getAtomNumber(atNode?.items[1]) ?? 0;
      const y = getAtomNumber(atNode?.items[2]) ?? 0;
      const angle = getAtomNumber(atNode?.items[3]) ?? 0;
      const length = getAtomNumber(lengthNode?.items[1]) ?? 2.54;
      const name = getAtomString(nameNode?.items[1]) ?? '';
      const number = getAtomString(numberNode?.items[1]) ?? '';

      pins.push({
        number,
        name,
        electricalType,
        graphicStyle,
        x,
        y,
        angle,
        length,
        unit: unit === 0 ? 1 : unit,
        hidden,
      });
    }
  }

  return { pins, unitCount: Math.max(1, maxUnit) };
}

function resolveInheritanceChain(
  name: string,
  rawByName: Map<string, SexprList>,
): SexprList[] {
  const chain: SexprList[] = [];
  const visited = new Set<string>();
  let currentName: string | null = name;

  while (currentName) {
    if (visited.has(currentName)) break;
    visited.add(currentName);
    const node = rawByName.get(currentName);
    if (!node) break;
    chain.unshift(node); // root ancestor first, child last
    const ext = findChild(node, 'extends');
    currentName = ext ? getAtomString(ext.items[1]) : null;
  }

  return chain;
}

/**
 * Produces a standalone, flattened `(symbol "<library>:<name>" ...)` S-expression suitable for
 * embedding inside a `.kicad_sch` `(lib_symbols ...)` section (resolving any `(extends ...)` chain).
 */
export function buildStandaloneLibSymbolNode(
  libraryName: string,
  symbolName: string,
  rawByName: Map<string, SexprList>,
): SexprList | null {
  const chain = resolveInheritanceChain(symbolName, rawByName);
  if (chain.length === 0) return null;

  const base = cloneSexpr(chain[0]!);
  const baseName = getAtomString(base.items[1]) ?? symbolName;

  // Set top-level symbol name to `"<library>:<name>"` (KiCad schematic lib_symbols convention)
  base.items[1] = makeAtom(`${libraryName}:${symbolName}`, true);

  // Remove any `(extends ...)` node from base
  base.items = base.items.filter((item) => !(isList(item) && getTag(item) === 'extends'));

  // Rename inherited unit sub-symbols from `<baseName>_u_s` -> `<symbolName>_u_s`
  if (baseName !== symbolName) {
    for (const item of base.items) {
      if (isList(item) && getTag(item) === 'symbol') {
        const subName = getAtomString(item.items[1]);
        if (subName && subName.startsWith(`${baseName}_`)) {
          const suffix = subName.slice(baseName.length);
          item.items[1] = makeAtom(`${symbolName}${suffix}`, true);
        }
      }
    }
  }

  // Apply overrides from derived symbols in the inheritance chain (properties & flags)
  for (let idx = 1; idx < chain.length; idx++) {
    const derived = chain[idx]!;
    for (let j = 2; j < derived.items.length; j++) {
      const item = derived.items[j];
      if (!isList(item)) continue;
      const tag = getTag(item);
      if (tag === 'extends') continue;

      if (tag === 'property') {
        const propKey = getAtomString(item.items[1]);
        if (!propKey) continue;
        const existingIdx = base.items.findIndex(
          (b) => isList(b) && getTag(b) === 'property' && getAtomString(b.items[1]) === propKey,
        );
        const clonedProp = cloneSexpr(item);
        if (existingIdx >= 0) {
          base.items[existingIdx] = clonedProp;
        } else {
          // Insert before first child `(symbol ...)` so KiCad keeps properties grouped cleanly
          const firstSubIdx = base.items.findIndex(
            (b, k) => k >= 2 && isList(b) && getTag(b) === 'symbol',
          );
          if (firstSubIdx >= 0) {
            base.items.splice(firstSubIdx, 0, clonedProp);
          } else {
            base.items.push(clonedProp);
          }
        }
      }
    }
  }

  return base;
}

/**
 * Full lossless parser for a `.kicad_sym` library file, resolving `(extends ...)` chains.
 */
export function parseKicadSymbolLibrary(
  source: string,
  libraryName: string,
  sourcePath: string,
  sourceKind: SymbolSourceKind,
): ParsedSymbolLibrary {
  const roots = parseSexpr(source);
  const libRoot = roots.find((r) => isList(r) && getTag(r) === 'kicad_symbol_lib') as
    | SexprList
    | undefined;
  if (!libRoot) {
    throw new Error(`Invalid .kicad_sym file (missing kicad_symbol_lib root): ${sourcePath}`);
  }

  const versionNode = findChild(libRoot, 'version');
  const version = versionNode ? getAtomString(versionNode.items[1]) : null;

  const rawSymbolsByName = new Map<string, SexprList>();
  for (const sym of findChildren(libRoot, 'symbol')) {
    const name = getAtomString(sym.items[1]);
    if (name) {
      rawSymbolsByName.set(name, sym);
    }
  }

  const detailsByName = new Map<string, KiCadSymbolDetail>();
  for (const [name, rawNode] of rawSymbolsByName) {
    const chain = resolveInheritanceChain(name, rawSymbolsByName);
    const rootNode = chain[0] ?? rawNode;

    const mergedProp = (key: string, fallback = ''): string => {
      for (let i = chain.length - 1; i >= 0; i--) {
        const val = getPropertyValue(chain[i]!, key);
        if (val !== null) return val;
      }
      return fallback;
    };

    const isPower = chain.some((n) => findChild(n, 'power') !== undefined);
    const extNode = findChild(rawNode, 'extends');
    const extendsName = extNode ? getAtomString(extNode.items[1]) : null;
    const { pins, unitCount } = extractPinsFromSymbolNode(rootNode);

    detailsByName.set(name, {
      libId: `${libraryName}:${name}`,
      library: libraryName,
      name,
      sourceKind,
      sourcePath,
      referencePrefix: mergedProp('Reference', 'U'),
      value: mergedProp('Value', name),
      footprint: mergedProp('Footprint', ''),
      datasheet: mergedProp('Datasheet', ''),
      description: mergedProp('Description', ''),
      keywords: mergedProp('ki_keywords', ''),
      isPower,
      extendsName,
      pinCount: pins.length,
      unitCount,
      pins,
    });
  }

  return {
    libraryName,
    sourceKind,
    sourcePath,
    version,
    rawSymbolsByName,
    detailsByName,
  };
}

export function extractStandaloneLibSymbolSexpr(
  parsedLib: ParsedSymbolLibrary,
  symbolName: string,
): string | null {
  const node = buildStandaloneLibSymbolNode(
    parsedLib.libraryName,
    symbolName,
    parsedLib.rawSymbolsByName,
  );
  if (!node) return null;
  return serializeSexpr(node, 2);
}

/**
 * Tier-1 ultra-fast scanner for building an in-memory searchable catalog across 200+ official
 * `.kicad_sym` files without allocating AST nodes for tens of thousands of graphical shapes.
 */
export function scanKicadSymbolLibrarySummaries(
  source: string,
  libraryName: string,
  sourcePath: string,
  sourceKind: SymbolSourceKind,
): KiCadSymbolSummary[] {
  const rawEntries: Array<{
    name: string;
    extendsName: string | null;
    isPower: boolean;
    props: Record<string, string>;
    pinCount: number;
  }> = [];

  // Top-level symbols in KiCad .kicad_sym start at indent 1 tab or 2 spaces: `(symbol "Name"`
  // We track paren depth while scanning line-by-line so we never confuse unit sub-symbols.
  const lines = source.split(/\r?\n/);
  let current: {
    name: string;
    extendsName: string | null;
    isPower: boolean;
    props: Record<string, string>;
    pinCount: number;
    depth: number;
  } | null = null;
  let depth = 0;

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx]!;
    const trimmed = line.trim();

    if (depth === 1 && trimmed.startsWith('(symbol "')) {
      const m = /^\(symbol\s+"((?:\\.|[^"\\])*)"/.exec(trimmed);
      if (m) {
        current = {
          name: m[1]!.replace(/\\"/g, '"').replace(/\\\\/g, '\\'),
          extendsName: null,
          isPower: false,
          props: {},
          pinCount: 0,
          depth: 1,
        };
      }
    } else if (current) {
      if (depth === 2) {
        if (trimmed.startsWith('(extends "')) {
          const m = /^\(extends\s+"((?:\\.|[^"\\])*)"/.exec(trimmed);
          if (m) current.extendsName = m[1]!;
        } else if (trimmed.startsWith('(power')) {
          current.isPower = true;
        } else if (trimmed.startsWith('(property "')) {
          const m = /^\(property\s+"((?:\\.|[^"\\])*)"\s+"((?:\\.|[^"\\])*)"/.exec(trimmed);
          if (m) {
            const key = m[1]!;
            if (
              key === 'Reference' ||
              key === 'Value' ||
              key === 'Footprint' ||
              key === 'Datasheet' ||
              key === 'Description' ||
              key === 'ki_keywords'
            ) {
              current.props[key] = m[2]!.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
            }
          }
        }
      } else if (depth === 3 && trimmed.startsWith('(pin ')) {
        current.pinCount += 1;
      }
    }

    // Update paren depth ignoring quoted strings
    let inQuotes = false;
    for (let c = 0; c < line.length; c++) {
      const code = line.charCodeAt(c);
      if (inQuotes) {
        if (code === 92) c++;
        else if (code === 34) inQuotes = false;
      } else if (code === 34) {
        inQuotes = true;
      } else if (code === 40) {
        depth++;
      } else if (code === 41) {
        depth--;
      }
    }

    if (current && depth <= current.depth) {
      rawEntries.push({
        name: current.name,
        extendsName: current.extendsName,
        isPower: current.isPower,
        props: current.props,
        pinCount: current.pinCount,
      });
      current = null;
    }
  }

  // Resolve extends inheritance for summaries
  const byName = new Map(rawEntries.map((e) => [e.name, e]));

  return rawEntries.map((entry) => {
    const chain: typeof rawEntries = [];
    const seen = new Set<string>();
    let cursor: (typeof rawEntries)[number] | undefined = entry;
    while (cursor && !seen.has(cursor.name)) {
      seen.add(cursor.name);
      chain.unshift(cursor);
      cursor = cursor.extendsName ? byName.get(cursor.extendsName) : undefined;
    }

    const prop = (k: string, fallback = ''): string => {
      for (let i = chain.length - 1; i >= 0; i--) {
        const v = chain[i]!.props[k];
        if (v !== undefined) return v;
      }
      return fallback;
    };

    const root = chain[0] ?? entry;
    return {
      libId: `${libraryName}:${entry.name}`,
      library: libraryName,
      name: entry.name,
      sourceKind,
      sourcePath,
      referencePrefix: prop('Reference', 'U'),
      value: prop('Value', entry.name),
      footprint: prop('Footprint', ''),
      datasheet: prop('Datasheet', ''),
      description: prop('Description', ''),
      keywords: prop('ki_keywords', ''),
      isPower: chain.some((c) => c.isPower),
      extendsName: entry.extendsName,
      pinCount: root.pinCount,
    };
  });
}
