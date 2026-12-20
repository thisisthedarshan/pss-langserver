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
 * The cursor of a completion or signature-help request. The text at the
 * cursor is usually unfinished (`x = cfg.`, `f(a, `), which no parser reads
 * as intended. So the word at the cursor is replaced by a placeholder
 * identifier, closing any brackets the statement left open when that helps,
 * and the file is parsed and summarized again with it: the placeholder is
 * then an ordinary reference, which the resolver and the typer place like
 * any other (whose member it is, what type is expected there). The index and
 * the typer see the patched file only while the request runs.
 */

import type { FileId } from '../index/projectIndex';
import type { ProjectIndex } from '../index/projectIndex';
import type { Typer } from '../index/typer';
import { editTree, type Node, type Point, type PssParser, type Tree } from '../walker/parser';
import { summarize } from '../walker/pssWalker';
import { errorWeight, summarizeWithRecovery } from '../walker/recovery';
import type { FileSummary } from '../walker/summary';

/** The placeholder identifier put at the cursor. */
export const PLACEHOLDER = 'pss_cursor_0x2a';

export interface CursorHost {
  parser: PssParser;
  index: ProjectIndex;
  typer: Typer;
}

export interface Cursor {
  file: FileId;
  /** The request's own text, without the placeholder. */
  original: string;
  /** The patched text and its tree and summary. */
  text: string;
  tree: Tree;
  summary: FileSummary;
  /** The word at the cursor in the request's text: what an item replaces. */
  start: number;
  end: number;
  /** The part of the word before the cursor. */
  prefix: string;
  /** The placeholder's identifier node, and its reference row in `summary` (or -1). */
  node: Node | undefined;
  row: number;
  /** `{.f = 1}` or `do a {.f = 1}`: the word names a field of the literal or initializer. */
  designator: boolean;
}

const WORD = /[A-Za-z0-9_]/;

/** The identifier around an offset: [start, end), empty at a non-word position. */
export function wordAt(text: string, offset: number): { start: number; end: number } {
  let start = offset;
  while (start > 0 && WORD.test(text[start - 1]!)) start--;
  let end = offset;
  while (end < text.length && WORD.test(text[end]!)) end++;
  return { start, end };
}

/** Whether an offset is inside a comment, a string or a number, where nothing is completed. */
export function inCommentOrLiteral(tree: Tree | undefined, text: string, offset: number): boolean {
  const { start } = wordAt(text, offset);
  if (start < offset && /[0-9]/.test(text[start]!)) return true; // a number being typed
  if (!tree) return false;
  const at = Math.max(0, offset - 1);
  for (let n: Node | null = tree.rootNode.descendantForIndex(at, at); n; n = n.parent) {
    if (n.type === 'comment') {
      // A line comment runs to the end of its line, so its end is still inside it.
      return offset > n.startIndex && (offset < n.endIndex || (offset === n.endIndex && n.text.startsWith('//')));
    }
    if (n.type === 'quoted_string' || n.type === 'triple_quoted_string') return offset > n.startIndex && offset < n.endIndex;
  }
  return false;
}

/** `{.f` or `, .f` inside braces: a field designator of an aggregate literal or a traversal initializer. */
function isDesignator(text: string, start: number): boolean {
  let i = start - 1;
  if (text[i] !== '.') return false;
  i--;
  while (i >= 0 && /\s/.test(text[i]!)) i--;
  return text[i] === '{' || text[i] === ',' && openBrace(text, i);
}

/** Whether the innermost bracket open before `at` is a brace. */
function openBrace(text: string, at: number): boolean {
  const stack: string[] = [];
  for (let i = at; i >= 0; i--) {
    const c = text[i]!;
    if (c === ')' || c === ']' || c === '}') stack.push(c);
    else if (c === '(' || c === '[' || c === '{') {
      if (stack.length) stack.pop();
      else return c === '{';
    } else if (c === ';') return false;
  }
  return false;
}

/** The closers for the brackets the statement before `at` leaves open (`f(a, [1` gives `])`). */
function closers(text: string, at: number): string {
  const open: string[] = [];
  for (let i = at - 1; i >= 0; i--) {
    const c = text[i]!;
    if (c === ';' || c === '{' && !open.length) break;
    if (c === ')' || c === ']') open.push(c);
    else if (c === '(' || c === '[') {
      const want = c === '(' ? ')' : ']';
      if (open.length && open[open.length - 1] === want) open.pop();
      else if (!open.length) open.unshift(want);
    } else if (c === '}') break;
  }
  return open.join('');
}

function point(text: string, offset: number): Point {
  let row = 0;
  let last = -1;
  for (let i = text.indexOf('\n'); i >= 0 && i < offset; i = text.indexOf('\n', i + 1)) {
    row++;
    last = i;
  }
  return { row, column: offset - last - 1 };
}

/** The placeholder's identifier in a tree, and whether it parsed without an error around it. */
function placeholderIn(tree: Tree, start: number): { node: Node | undefined; clean: boolean } {
  const node = tree.rootNode.descendantForIndex(start, start + PLACEHOLDER.length);
  if (!node || node.startIndex !== start || node.endIndex !== start + PLACEHOLDER.length) return { node: undefined, clean: false };
  for (let n: Node | null = node; n; n = n.parent) if (n.isError) return { node, clean: false };
  return { node, clean: true };
}

/**
 * Runs `fn` with the cursor's patched file in the index and the typer, then
 * restores the file. `text` must be the text the index holds for `file`.
 */
export function withCursor<T>(host: CursorHost, file: FileId, text: string, offset: number, fn: (c: Cursor) => T): T {
  const { start, end } = wordAt(text, offset);
  const designator = isDesignator(text, start);
  const insert = designator ? `${PLACEHOLDER} = 0` : PLACEHOLDER;
  const base = host.typer.treeOf(file);
  const parse = (with_: string): { text: string; tree: Tree } => {
    const patched = text.slice(0, start) + with_ + text.slice(end);
    let old: Tree | undefined;
    if (base) {
      old = base.copy();
      editTree(old, {
        startIndex: start,
        oldEndIndex: end,
        newEndIndex: start + with_.length,
        startPosition: point(text, start),
        oldEndPosition: point(text, end),
        newEndPosition: point(patched, start + with_.length),
      });
    }
    const tree = host.parser.parse(patched, old);
    old?.delete();
    return { text: patched, tree };
  };
  let chosen = parse(insert);
  let found = placeholderIn(chosen.tree, start);
  if (!found.clean) {
    const close = closers(text, start);
    if (close) {
      const other = parse(insert + close);
      const f2 = placeholderIn(other.tree, start);
      if (f2.clean || (f2.node && errorWeight(other.tree.rootNode) < errorWeight(chosen.tree.rootNode))) {
        chosen.tree.delete();
        chosen = other;
        found = f2;
      } else other.tree.delete();
    }
  }
  let summary = summarizeWithRecovery(host.parser, chosen.tree, chosen.text);
  // Recovery may blank the very statement being typed: keep the placeholder instead.
  if (summary.repaired?.some(([a, b]) => a <= start && start < b)) summary = summarize(chosen.tree, chosen.text);
  let row = -1;
  for (let i = 0; i < summary.refs.length; i++) {
    if (summary.refs.start[i] === start) {
      row = i;
      break;
    }
  }
  const cursor: Cursor = { file, original: text, text: chosen.text, tree: chosen.tree, summary, start, end, prefix: text.slice(start, offset), node: found.node, row, designator };
  try {
    return host.index.withSummary(file, summary, () => {
      host.typer.setTree(file, chosen.tree);
      try {
        return fn(cursor);
      } finally {
        if (base) host.typer.setTree(file, base);
        else host.typer.dropTree(file);
      }
    });
  } finally {
    chosen.tree.delete();
  }
}
