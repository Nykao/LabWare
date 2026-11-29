/**
 * Lossless S-expression parser and serializer for KiCad `.kicad_sym` and `.kicad_sch` files.
 * Iterative (non-recursive) so multi-megabyte KiCad libraries never overflow the call stack.
 * Preserves exact source byte offsets (`start`, `end`) on every node to support lossless patching.
 */

export interface SexprAtom {
  kind: 'atom';
  value: string;
  quoted: boolean;
  start: number;
  end: number;
}

export interface SexprList {
  kind: 'list';
  items: SexprNode[];
  start: number;
  end: number;
}

export type SexprNode = SexprAtom | SexprList;

export function isList(node: SexprNode | undefined): node is SexprList {
  return node?.kind === 'list';
}

export function isAtom(node: SexprNode | undefined): node is SexprAtom {
  return node?.kind === 'atom';
}

export function getTag(node: SexprNode | undefined): string | null {
  if (!isList(node)) return null;
  const head = node.items[0];
  return isAtom(head) ? head.value : null;
}

export function getAtomString(node: SexprNode | undefined): string | null {
  return isAtom(node) ? node.value : null;
}

export function getAtomNumber(node: SexprNode | undefined): number | null {
  if (!isAtom(node)) return null;
  const n = Number(node.value);
  return Number.isFinite(n) ? n : null;
}

export function findChild(list: SexprList, tag: string): SexprList | undefined {
  for (let i = 1; i < list.items.length; i++) {
    const item = list.items[i];
    if (isList(item) && getTag(item) === tag) {
      return item;
    }
  }
  return undefined;
}

export function findChildren(list: SexprList, tag: string): SexprList[] {
  const out: SexprList[] = [];
  for (let i = 1; i < list.items.length; i++) {
    const item = list.items[i];
    if (isList(item) && getTag(item) === tag) {
      out.push(item);
    }
  }
  return out;
}

export function parseSexpr(source: string): SexprNode[] {
  const roots: SexprNode[] = [];
  const stack: SexprList[] = [];
  const len = source.length;
  let i = 0;

  while (i < len) {
    const ch = source.charCodeAt(i);

    // Whitespace (space, tab, LF, CR)
    if (ch === 32 || ch === 9 || ch === 10 || ch === 13) {
      i++;
      continue;
    }

    // Comment (`# ...` to end of line, rare in KiCad but valid in some files)
    if (ch === 35) {
      while (i < len && source.charCodeAt(i) !== 10) i++;
      continue;
    }

    // Open paren `(`
    if (ch === 40) {
      const list: SexprList = { kind: 'list', items: [], start: i, end: i };
      if (stack.length > 0) {
        stack[stack.length - 1]!.items.push(list);
      } else {
        roots.push(list);
      }
      stack.push(list);
      i++;
      continue;
    }

    // Close paren `)`
    if (ch === 41) {
      const closed = stack.pop();
      if (!closed) {
        throw new Error(`Unexpected ')' at offset ${i}`);
      }
      closed.end = i + 1;
      i++;
      continue;
    }

    // Quoted string `"..."`
    if (ch === 34) {
      const start = i;
      i++;
      let value = '';
      let closedQuote = false;
      while (i < len) {
        const c = source.charCodeAt(i);
        if (c === 92 /* backslash */ && i + 1 < len) {
          const next = source.charCodeAt(i + 1);
          if (next === 110) value += '\n';
          else if (next === 114) value += '\r';
          else if (next === 116) value += '\t';
          else value += source[i + 1]!;
          i += 2;
          continue;
        }
        if (c === 34) {
          i++;
          closedQuote = true;
          break;
        }
        value += source[i]!;
        i++;
      }
      if (!closedQuote) {
        throw new Error(`Unterminated quoted string starting at offset ${start}`);
      }
      const atom: SexprAtom = { kind: 'atom', value, quoted: true, start, end: i };
      if (stack.length > 0) {
        stack[stack.length - 1]!.items.push(atom);
      } else {
        roots.push(atom);
      }
      continue;
    }

    // Unquoted atom
    const start = i;
    while (i < len) {
      const c = source.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13 || c === 40 || c === 41 || c === 34) {
        break;
      }
      i++;
    }
    const value = source.slice(start, i);
    const atom: SexprAtom = { kind: 'atom', value, quoted: false, start, end: i };
    if (stack.length > 0) {
      stack[stack.length - 1]!.items.push(atom);
    } else {
      roots.push(atom);
    }
  }

  if (stack.length > 0) {
    throw new Error(`Unclosed '(' starting at offset ${stack[stack.length - 1]!.start}`);
  }

  return roots;
}

export function escapeSexprString(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
}

export function formatAtom(atom: SexprAtom): string {
  if (atom.quoted) {
    return `"${escapeSexprString(atom.value)}"`;
  }
  return atom.value;
}

export function serializeSexpr(node: SexprNode, indent = 0): string {
  if (node.kind === 'atom') {
    return formatAtom(node);
  }
  if (node.items.length === 0) {
    return '()';
  }

  // Keep short atom-only lists on one line (matches KiCad formatting cleanly)
  const hasChildList = node.items.some((it) => it.kind === 'list');
  if (!hasChildList) {
    return `(${node.items.map((it) => formatAtom(it as SexprAtom)).join(' ')})`;
  }

  const pad = '\t'.repeat(indent);
  const childPad = '\t'.repeat(indent + 1);
  const parts: string[] = [];
  let i = 0;

  // Leading atoms stay on opening line: e.g. `(symbol "R"` or `(property "Reference" "R"`
  const headerAtoms: string[] = [];
  while (i < node.items.length && node.items[i]!.kind === 'atom') {
    headerAtoms.push(formatAtom(node.items[i] as SexprAtom));
    i++;
  }
  parts.push(`(${headerAtoms.join(' ')}`);

  for (; i < node.items.length; i++) {
    const child = node.items[i]!;
    parts.push(`\n${childPad}${serializeSexpr(child, indent + 1)}`);
  }

  parts.push(`\n${pad})`);
  return parts.join('');
}

export function makeAtom(value: string, quoted = false): SexprAtom {
  return { kind: 'atom', value, quoted, start: -1, end: -1 };
}

export function makeList(items: SexprNode[]): SexprList {
  return { kind: 'list', items, start: -1, end: -1 };
}

export function cloneSexpr<T extends SexprNode>(node: T): T {
  if (node.kind === 'atom') {
    return { ...node };
  }
  return {
    kind: 'list',
    start: node.start,
    end: node.end,
    items: node.items.map((it) => cloneSexpr(it)),
  } as T;
}
