/*
 * Copyright (C) 2026 Darshan(@thisisthedarshan)
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

/*
 * The PSS formatter. It changes only the whitespace between tokens: the
 * leaves of the Tree-sitter tree (a comment or a string literal is one token)
 * are joined again with separators chosen from their context, Google style.
 * Rows that overlap a parse error are copied as they are, and the output is
 * parsed again: if its tokens differ from the input's in any way, the input
 * is returned unchanged.
 */

import type { Node, Tree } from '../walker/parser';
import { FormatOptions } from './options';
import { visualWidth } from './width';
import { alignLines } from './align';
import { wrapLines } from './wrap';

export interface Tok {
  node: Node;
  type: string;
  text: string;
  start: number;
  end: number;
  row: number;
  endRow: number;
  parent: string;
}

/** A token on an output line, after `sep` (ignored for a line's first part). */
export interface Part { text: string; sep: string; tok: Tok; depth: number }

export interface Line {
  indent: string;
  /** Indent at this part's column plus `extra`, resolved after alignment. */
  anchor?: { line: Line; part: number; extra: number };
  parts: Part[];
  /** Copied from the input: not aligned, wrapped or re-indented. */
  verbatim: boolean;
  /** The innermost `{ }` the line starts in (0: file level). */
  block: number;
  /** Continues a statement begun on an earlier line: alignment passes over it. */
  cont?: boolean;
  trail: string;
}

export interface FormatResult { text: string; changed: boolean; refused?: string }

export type Parse = (text: string) => Tree;

/** Braces that hold a list of values, not declarations or statements: no forced line breaks. */
const LIST_BRACES = new Set([
  'action_initializer_list', 'annotation_params_list', 'object_bind_stmt', 'activity_bind_stmt',
  'unique_constraint_item', 'activity_scheduling_constraint', 'enum_body', 'covergroup_type_instantiation', 'ERROR',
]);
const TEMPLATE = new Set(['collection_type', 'template_param_decl_list', 'template_param_value_list']);
const OPERATOR_PARENTS = new Set(['binary_expression', 'assign_op', 'conditional_expression', 'implication_constraint_item']);
/** A `:` here ends a label or a choice: no space before it. */
const LABEL_COLON = new Set([
  'labeled_activity_stmt', 'match_choice', 'procedural_match_choice', 'select_branch', 'attr_group',
  'covergroup_coverpoint', 'cover_stmt',
]);
const OPERATOR_CHARS = '+-*/%<>=!&|^~?:';

export function tokens(root: Node): Tok[] {
  const out: Tok[] = [];
  // A stack, not recursion (here and in errorRows): code can be nested deeper than calls can.
  const stack: [Node, string][] = [[root, '']];
  while (stack.length) {
    const [n, parent] = stack.pop()!;
    if (n.childCount === 0 || n.type === 'string_literal' || n.type === 'comment') {
      if (n.isMissing || n.startIndex === n.endIndex) continue;
      out.push({
        node: n, type: n.type, text: n.text, start: n.startIndex, end: n.endIndex,
        row: n.startPosition.row, endRow: n.endPosition.row, parent,
      });
      continue;
    }
    for (const c of [...n.children].reverse()) stack.push([c, n.type]);
  }
  return out;
}

/** Rows the parser could not read: every row of an ERROR node, and the row of a MISSING one. */
function errorRows(root: Node): Set<number> {
  const rows = new Set<number>();
  const stack = [root];
  while (stack.length) {
    const n = stack.pop()!;
    if (n.isError) {
      for (let r = n.startPosition.row; r <= n.endPosition.row; r++) rows.add(r);
      continue;
    }
    if (n.isMissing) rows.add(n.startPosition.row);
    if (n.hasError) for (const c of n.children) stack.push(c);
  }
  return rows;
}

const TRAVERSALS = new Set(['action_type_traversal_stmt', 'action_handle_traversal_stmt']);
const isBlockBrace = (t: Tok): boolean => (t.text === '{' || t.text === '}') && !t.node.isNamed
  && !LIST_BRACES.has(t.parent) && !t.parent.includes('literal') && !isOneLineWith(t.node.parent);
/** `do a with { x == 1; }` written on one line stays on one line. */
const isOneLineWith = (n: Node | null): boolean => !!n && n.type === 'constraint_block'
  && TRAVERSALS.has(n.parent?.type ?? '') && n.startPosition.row === n.endPosition.row;
const isOperator = (t: Tok): boolean => !t.node.isNamed
  && (t.text === '=' || (OPERATOR_PARENTS.has(t.parent) && t.text !== '(' && t.text !== ')'));
const isUnary = (t: Tok): boolean => !t.node.isNamed && t.parent === 'unary_expression' && !t.node.previousSibling;
const isKeyword = (t: Tok): boolean => !t.node.isNamed && /^[a-z_]+$/.test(t.text);
const isTemplate = (t: Tok): boolean => (t.text === '<' || t.text === '>') && TEMPLATE.has(t.parent);

/** The separator between two tokens on one line (spec goal 5). `orig` is the input's gap. */
function spacing(a: Tok, b: Tok, orig: string): string {
  const kept = orig.length ? ' ' : '';
  if (a.type === 'comment' || b.type === 'comment') return ' ';
  if (b.text === '{' && isBlockBrace(b)) return ' ';
  if (a.text === '}' && isBlockBrace(a)) return b.text === ';' || b.text === ',' || b.text === ')' ? '' : ' ';
  if (b.text === ',' || b.text === ';' || b.text === ')' || b.text === ']') return '';
  if (a.text === '(' || a.text === '[') return '';
  if (a.text === ',' || a.text === ';') return ' ';
  // Two operators side by side could lex as one (`- -b`): keep them apart.
  if (OPERATOR_CHARS.includes(a.text.slice(-1)) && OPERATOR_CHARS.includes(b.text[0]) && !isTemplate(a) && !isTemplate(b)) return ' ';
  if (['.', '::', '..'].includes(a.text) || ['.', '::', '..'].includes(b.text)) return '';
  if (isTemplate(a) && a.text === '<') return '';
  if (isTemplate(b)) return b.text === '<' && b.parent === 'template_param_decl_list' ? kept : '';
  if (isTemplate(a)) return /^[\w$]/.test(b.text) ? ' ' : kept;
  if (isUnary(a)) return '';
  if (b.text === '(') return a.type === 'identifier' ? '' : isKeyword(a) || isOperator(a) ? ' ' : kept;
  if (b.text === '[') return a.text === 'in' || isOperator(a) ? ' ' : /[\w\])]$/.test(a.text) ? '' : kept;
  if (b.text === ':' && !isOperator(b)) return b.parent === 'slice' || LABEL_COLON.has(b.parent) ? '' : b.parent === 'super_spec' ? ' ' : kept;
  if (a.text === ':' && !isOperator(a)) return a.parent === 'slice' ? '' : ' ';
  if (isOperator(a) || isOperator(b)) return ' ';
  if (/[\w$"']$/.test(a.text) && /^[\w$"']/.test(b.text)) return ' ';
  return kept;
}


/** Line breaks between two tokens (0: same line), Google style (spec goal 1). */
function breaks(a: Tok, b: Tok, n: number, parenDepth: number, inList: boolean, sameStatement: () => boolean): number {
  if (a.type === 'comment' && a.text.startsWith('//')) return Math.max(n, 1);
  if (b.type === 'comment') return n;
  if (b.text === '{' && isBlockBrace(b)) return a.type === 'comment' ? Math.max(n, 1) : 0;
  if (a.text === '{' && isBlockBrace(a)) {
    const empty = b.text === '}' && b.node.parent?.id === a.node.parent?.id && n === 0;
    return empty ? 0 : Math.max(n, 1);
  }
  if (b.text === '}' && isBlockBrace(b)) return Math.max(n, 1);
  if (a.text === '}' && isBlockBrace(a)) {
    if (b.text === 'else' || b.text === ';' || b.text === ',' || b.text === ')') return 0;
    if (b.text === 'while') return n;
    // The rest of the statement the block belongs to (`covergroup { ... } cg;`) stays with it.
    if (sameStatement()) return n;
    return Math.max(n, 1);
  }
  if (a.text === ';' && parenDepth === 0 && !inList) return Math.max(n, 1);
  return n;
}

/** An open bracket, with the block it is in (or starts) and how many `(` and `[` are open up to it. */
interface Open { tok: Tok; kind: 'brace' | 'paren'; block: number; parens: number; openIndent: number; anchor?: Line['anchor'] }

/** Visual column where `part` starts on `line` (its indent resolved). */
export function partColumn(line: Line, part: number, tab: number): number {
  let s = line.indent;
  for (let k = 0; k < part; k++) s += (k ? line.parts[k].sep : '') + line.parts[k].text;
  if (part > 0) s += line.parts[part].sep;
  return visualWidth(s, 0, tab);
}

/** The input as lines of tokens with separators and indents (spec goals 1, 3, 5). */
export function layoutLines(text: string, toks: Tok[], verbatim: Set<number>, o: FormatOptions): Line[] {
  const tab = o.tabspaces;
  const lines: Line[] = [];
  const stack: Open[] = [];
  const lineOf: Line[] = [];
  const indentOf: number[] = [];
  const byStart = new Map<number, number>();
  toks.forEach((t, i) => byStart.set(t.start, i));
  let nextBlock = 1;
  const parens = (): number => stack[stack.length - 1]?.parens ?? 0;
  const braces = (): number => stack.length - parens();
  const innerBlock = (): number => stack[stack.length - 1]?.block ?? 0;

  const containers = new Map<number, boolean>();
  const isContainer = (n: Node): boolean => {
    let v = containers.get(n.id);
    if (v === undefined) {
      v = n.type === 'source_file' || n.children.some(c => !c.isNamed && c.type === '{');
      containers.set(n.id, v);
    }
    return v;
  };
  /** The statement each node is in, from the root down: `parent` walks from the root each time, too slow for a long expression. */
  const statements = new Map<number, Node>();
  const pending: [Node, Node][] = toks.length ? [[toks[0].node.tree.rootNode, toks[0].node.tree.rootNode]] : [];
  while (pending.length) {
    const [n, statement] = pending.pop()!;
    statements.set(n.id, statement);
    const own = isContainer(n);
    for (const c of n.children) pending.push([c, own ? c : statement]);
  }
  const statementOf = (node: Node): Node => statements.get(node.id) ?? node;
  /** Index of the first token of the statement `t` is in. */
  const statementStart = (t: Tok): number => byStart.get(statementOf(t.node).startIndex) ?? toks.indexOf(t);

  const indentFor = (i: number): { width: number; anchor?: Line['anchor']; cont?: boolean } => {
    const b = toks[i];
    const top = stack[stack.length - 1];
    if (b.text === '}' && top?.kind === 'brace') return { width: (braces() - 1) * tab };
    if ((b.text === ')' || b.text === ']') && top?.kind === 'paren') return { width: top.openIndent, cont: true };
    if (top?.kind === 'paren') return top.anchor ? { width: 0, anchor: top.anchor, cont: true } : { width: top.openIndent + 2 * tab, cont: true };
    const s = statementStart(b);
    if (s < i && b.text !== 'else' && indentOf[s] >= 0) return { width: indentOf[s] + 2 * tab, cont: true };
    return { width: braces() * tab };
  };

  const startLine = (i: number, indentText?: string): Line => {
    const ind = indentText === undefined ? indentFor(i) : { width: visualWidth(indentText, 0, tab) };
    const line: Line = {
      indent: indentText ?? ' '.repeat(ind.width), anchor: indentText === undefined ? ind.anchor : undefined,
      parts: [], verbatim: false, block: innerBlock(), trail: '', cont: ind.cont,
    };
    lines.push(line);
    return line;
  };
  const blank = (indent = '', isVerbatim = false): void => {
    lines.push({ indent, parts: [], verbatim: isVerbatim, block: innerBlock(), trail: '' });
  };

  let line: Line | undefined;
  for (let i = 0; i < toks.length; i++) {
    const b = toks[i];
    const a = i > 0 ? toks[i - 1] : undefined;
    const gap = text.slice(a ? a.end : 0, b.start);
    const n = (gap.match(/\n/g) ?? []).length;
    const touchesVerbatim = verbatim.has(b.row) || (a !== undefined && verbatim.has(a.endRow));
    let sep = '';
    let newLine = !line;
    if (touchesVerbatim) {
      const segs = gap.split('\n');
      if (a === undefined || n > 0) {
        if (line && a) line.trail = segs[0];
        for (const s of segs.slice(a ? 1 : 0, -1)) blank(s, true);
        line = startLine(i, verbatim.has(b.row) ? segs[segs.length - 1] : undefined);
        newLine = false;
      } else sep = gap;
    } else if (!a) {
      for (let j = 0; j < n; j++) blank();
    } else {
      const top = stack[stack.length - 1];
      const k = breaks(a, b, n, parens(), top?.kind === 'brace' && !isBlockBrace(top.tok), () => !!a.node.parent && statementOf(a.node.parent).id === statementOf(b.node).id);
      if (k > 0) {
        for (let j = 1; j < k; j++) blank();
        newLine = true;
      } else sep = spacing(a, b, gap);
    }
    if (newLine) {
      const prev = line;
      line = startLine(i);
      // A comment continuing the trailing comment of the line above, in its column, stays under it.
      if (b.type === 'comment' && prev && lines[lines.length - 2] === prev && prev.parts.length > 1 && !prev.verbatim) {
        const above = prev.parts[prev.parts.length - 1];
        if (above.tok.type === 'comment' && column(text, above.tok.start, tab) === column(text, b.start, tab)) {
          line.anchor = { line: prev, part: prev.parts.length - 1, extra: 0 };
          line.cont = true;
        }
      }
    }
    const cur = line!;
    const first = cur.parts.length === 0;
    if (first) indentOf[i] = cur.anchor ? -1 : visualWidth(cur.indent, 0, tab);
    let txt = b.text;
    if (first && b.type === 'comment' && txt.includes('\n') && !cur.anchor && !cur.verbatim && !verbatim.has(b.row)) {
      txt = shiftComment(txt, visualWidth(cur.indent, 0, tab) - column(text, b.start, tab));
    }
    if (verbatim.has(b.row) || verbatim.has(b.endRow)) cur.verbatim = true;
    if (b.text === ')' || b.text === ']' || b.text === '}') {
      if (stack.length) stack.pop();
    }
    cur.parts.push({ text: txt, sep: first ? '' : sep, tok: b, depth: parens() });
    lineOf[i] = cur;
    if (indentOf[i] === undefined) indentOf[i] = indentOf[i - 1];
    if (b.text === '(' || b.text === '[') {
      let anchor: Open['anchor'];
      if (b.text === '(' && a?.type === 'identifier' && lineOf[i - 1] === cur) {
        // The callee path (`obj.f`, `pkg::f`) starts the anchor.
        let j = i - 1;
        while (j >= 2 && (toks[j - 1].text === '.' || toks[j - 1].text === '::') && toks[j - 2].type === 'identifier' && lineOf[j - 2] === cur) j -= 2;
        anchor = { line: cur, part: cur.parts.findIndex(p => p.tok === toks[j]), extra: tab };
      }
      const lineIndent = cur.anchor ? 0 : visualWidth(cur.indent, 0, tab);
      stack.push({ tok: b, kind: 'paren', block: innerBlock(), parens: parens() + 1, openIndent: lineIndent, anchor });
    } else if (b.text === '{') {
      stack.push({ tok: b, kind: 'brace', block: nextBlock++, parens: parens(), openIndent: 0 });
    }
  }
  return lines;
}

/** Visual column of `offset` in `text`. */
const column = (text: string, offset: number, tab: number): number =>
  visualWidth(text.slice(text.lastIndexOf('\n', offset - 1) + 1, offset), 0, tab);

/** Shifts the lines after the first of a block comment by `delta` columns, when every one can move that far. */
function shiftComment(text: string, delta: number): string {
  if (delta === 0) return text;
  const [head, ...rest] = text.split('\n');
  if (delta < 0 && rest.some(l => l.trim() !== '' && !l.startsWith(' '.repeat(-delta)))) return text;
  return [head, ...rest.map(l => l.trim() === '' ? l : delta > 0 ? ' '.repeat(delta) + l : l.slice(-delta))].join('\n');
}

/** Gives anchored lines their indent: the anchor's column plus one level. */
export function resolveAnchors(lines: Line[], tab: number): void {
  for (const l of lines) {
    if (!l.anchor) continue;
    l.indent = ' '.repeat(partColumn(l.anchor.line, l.anchor.part, tab) + l.anchor.extra);
    l.anchor = undefined;
  }
}

export function renderLines(lines: Line[]): string {
  return lines.map(l => (l.parts.length || l.verbatim ? l.indent : '')
    + l.parts.map((p, k) => (k ? p.sep : '') + p.text).join('') + l.trail).join('\n');
}

const sameTokens = (x: Tok[], y: Tok[]): string | undefined => {
  const norm = (t: Tok): string => t.type === 'comment' ? t.text.split('\n').map(s => s.trimStart()).join('\n') : t.text;
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (!x[i] || !y[i] || x[i].type !== y[i].type || norm(x[i]) !== norm(y[i])) {
      const t = x[i] ?? y[i];
      return `token ${i + 1} (line ${t.row + 1}, "${t.text.slice(0, 20)}") would change`;
    }
  }
  return undefined;
};

/** Output rows of the lines copied as written. */
function keptRows(lines: Line[]): Set<number> {
  const rows = new Set<number>();
  let row = 0;
  for (const l of lines) {
    const span = l.parts.reduce((n, p) => n + (p.text.match(/\n/g) ?? []).length, 0);
    if (l.verbatim) for (let r = row; r <= row + span; r++) rows.add(r);
    row += span + 1;
  }
  return rows;
}

/** Blocks nested deeper than this are not formatted: with the indentation of each level, the text would be huge. */
const MAX_BLOCKS = 1000;

/**
 * One formatting pass over `src` (LF line endings): its text and the rows of it copied as
 * written, or undefined when it has no tokens. Rows in `keep` are copied as written too.
 */
function pass(src: string, parse: Parse, o: FormatOptions, keep = new Set<number>()): { out: string; toks: Tok[]; kept: Set<number>; refused?: string } | undefined {
  const tree = parse(src);
  try {
    const toks = tokens(tree.rootNode);
    if (!toks.length) return undefined;
    let depth = 0;
    for (const t of toks) {
      if (t.text === '{') depth++;
      else if (t.text === '}') depth--;
      if (depth > MAX_BLOCKS) return { out: src, toks, kept: keep, refused: `blocks nested more than ${MAX_BLOCKS} deep` };
    }
    const verbatim = errorRows(tree.rootNode);
    for (const r of keep) verbatim.add(r);
    const lines = layoutLines(src, toks, verbatim, o);
    alignLines(lines, o);
    resolveAnchors(lines, o.tabspaces);
    const final = wrapLines(lines, o);
    let out = renderLines(final);
    const tail = src.slice(toks[toks.length - 1].end);
    if (verbatim.has(toks[toks.length - 1].endRow)) out += tail;
    else out += '\n'.repeat((tail.match(/\n/g) ?? []).length);
    return { out, toks, kept: keptRows(final) };
  } finally {
    tree.delete();
  }
}

/** Formats `text`; see the file comment for what may change. */
export function formatText(text: string, parse: Parse, o: FormatOptions): FormatResult {
  const unchanged = (refused?: string): FormatResult => ({ text, changed: false, refused });
  const crlf = text.includes('\r\n');
  if (text.includes('\r') && text.replace(/\r\n/g, '').includes('\r')) return unchanged('mixed or bare CR line endings');
  if (crlf && /(^|[^\r])\n/.test(text)) return unchanged('mixed line endings');
  const src = crlf ? text.replace(/\r\n/g, '\n') : text;
  const first = pass(src, parse, o);
  if (!first || first.refused) return unchanged(first?.refused);
  let { out, kept } = first;
  // Lines the wrapper broke are laid out again as if the user had broken them, until nothing moves.
  // The rows copied as written stay copied: the parser may place its errors elsewhere in the new text.
  for (let k = 0; o.wrapAt > 0 && k < 4; k++) {
    const next = pass(out, parse, o, kept)!;
    if (next.out === out) break;
    ({ out, kept } = next);
  }
  const again = parse(out);
  try {
    const problem = sameTokens(first.toks, tokens(again.rootNode));
    if (problem) return unchanged(problem);
  } finally {
    again.delete();
  }
  if (crlf) out = out.replace(/\n/g, '\r\n');
  return { text: out, changed: out !== text };
}
