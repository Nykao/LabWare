import {
  findChild,
  findChildren,
  getAtomString,
  getTag,
  isList,
  parseSexpr,
  type SexprList,
} from '../sexpr/parser.js';

export interface NetlistComponent {
  ref: string;
  value: string;
  footprint: string;
  lib: string;
  part: string;
  libId: string;
  description: string;
}

export interface NetlistNode {
  ref: string;
  pin: string;
  pinfunction: string;
  pintype: string;
}

export interface NetlistNet {
  code: string;
  name: string;
  nodes: NetlistNode[];
}

export interface ParsedKicadNetlist {
  components: NetlistComponent[];
  nets: NetlistNet[];
}

function getChildValue(parent: SexprList, tag: string): string {
  const node = findChild(parent, tag);
  return node ? (getAtomString(node.items[1]) ?? '') : '';
}

/**
 * Parses KiCad's authoritative S-expression netlist (`kicad-cli sch export netlist --format kicadsexpr`)
 * into structured components and electrical nets.
 */
export function parseKicadNetlist(rawSexpr: string): ParsedKicadNetlist {
  const roots = parseSexpr(rawSexpr);
  const exportRoot = roots.find((r) => isList(r) && getTag(r) === 'export') as SexprList | undefined;
  if (!exportRoot) {
    throw new Error('Invalid KiCad netlist: missing root (export ...) expression.');
  }

  const components: NetlistComponent[] = [];
  const componentsSection = findChild(exportRoot, 'components');
  if (componentsSection) {
    for (const comp of findChildren(componentsSection, 'comp')) {
      const ref = getChildValue(comp, 'ref');
      const value = getChildValue(comp, 'value');
      const footprint = getChildValue(comp, 'footprint');
      const libsource = findChild(comp, 'libsource');
      const lib = libsource ? getChildValue(libsource, 'lib') : '';
      const part = libsource ? getChildValue(libsource, 'part') : '';
      const description = libsource ? getChildValue(libsource, 'description') : '';
      if (ref) {
        components.push({
          ref,
          value,
          footprint,
          lib,
          part,
          libId: lib && part ? `${lib}:${part}` : part || lib,
          description,
        });
      }
    }
  }

  const nets: NetlistNet[] = [];
  const netsSection = findChild(exportRoot, 'nets');
  if (netsSection) {
    for (const netNode of findChildren(netsSection, 'net')) {
      const code = getChildValue(netNode, 'code');
      const name = getChildValue(netNode, 'name');
      const nodes: NetlistNode[] = findChildren(netNode, 'node').map((n) => ({
        ref: getChildValue(n, 'ref'),
        pin: getChildValue(n, 'pin'),
        pinfunction: getChildValue(n, 'pinfunction'),
        pintype: getChildValue(n, 'pintype'),
      }));
      nets.push({ code, name, nodes });
    }
  }

  return { components, nets };
}
