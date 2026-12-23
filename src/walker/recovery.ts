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
 * Error recovery around a broken statement.
 *
 * Tree-sitter recovers from most mistakes locally, but an unfinished statement
 * such as `x = f(a, ` followed by `}` can make it give up on everything around
 * it: the whole file becomes one ERROR node and the summary loses its
 * components, actions and scopes, exactly when completion is wanted.
 *
 * When braces end up loose in ERROR nodes (the structure is lost), the
 * recovery blanks out the broken statement (each UTF-16 unit becomes a
 * space, line breaks are kept, so every offset stays the same) and parses
 * again. A repair is kept only if more of the file parses than it removed.
 * Each blanked statement gets a syntax diagnostic of its own (more useful
 * than one ERROR over the whole file), and the ranges are recorded in
 * `FileSummary.repaired`. Mistakes tree-sitter recovers from locally are
 * left alone.
 */

import type { Node, PssParser, Tree } from './parser';
import { summarize } from './pssWalker';
import type { FileSummary, SyntaxDiagnostic } from './summary';

/** At most this many extra parses per summary. */
const MAX_REPARSES = 12;
/** Candidate spots tried per round. */
const MAX_SPOTS = 6;

/**
 * How broken a tree is: the length of what tree-sitter could not place (the
 * tokens and incomplete pieces left loose in ERROR nodes; complete subtrees
 * inside them count nothing), plus one for each MISSING token.
 */
export function errorWeight(root: Node): number {
  let w = 0;
  const stack = [root];
  while (stack.length) {
    const n = stack.pop()!;
    if (n.isMissing) {
      w += 1;
    } else if (n.isError) {
      w += 1;
      for (const c of n.children) {
        if (c.isError || c.isMissing || (c.isNamed && c.hasError)) stack.push(c);
        else if (!c.isNamed || c.type === 'identifier' || c.type === 'type_identifier') w += Math.max(1, c.endIndex - c.startIndex);
      }
    } else if (n.hasError) {
      for (const c of n.children) stack.push(c);
    }
  }
  return w;
}

/** Braces left loose in ERROR nodes: the file's structure is lost around them. */
export function lostBraces(root: Node): number {
  let n = 0;
  const stack = [root];
  while (stack.length) {
    const x = stack.pop()!;
    if (!x.hasError && !x.isError) continue;
    for (const c of x.children) {
      if (x.isError && !c.isNamed && (c.type === '{' || c.type === '}')) n++;
      else stack.push(c);
    }
  }
  return n;
}

const isBreak = (c: number) => c === 10 || c === 13;

/**
 * The range to blank for a broken statement at `at`: from just after the last
 * `;`, `{` or `}` before it on its line (or the line start) to the line end.
 * With `wholeLine`, the whole line.
 */
export function statementRange(text: string, at: number, wholeLine = false): [number, number] {
  let a = Math.min(at, text.length);
  while (a > 0 && !isBreak(text.charCodeAt(a - 1))) a--;
  let b = Math.min(at, text.length);
  while (b < text.length && !isBreak(text.charCodeAt(b))) b++;
  if (!wholeLine) {
    for (let i = Math.min(at, text.length) - 1; i >= a; i--) {
      const c = text[i];
      if (c === ';' || c === '{' || c === '}') {
        a = i + 1;
        break;
      }
    }
  }
  return [a, b];
}

/** The offset of the last non-blank character before `at` (-1 if none). */
function before(text: string, at: number): number {
  let i = Math.min(at, text.length) - 1;
  while (i >= 0 && /\s/.test(text[i]!)) i--;
  return i;
}

/**
 * Whether blanking `[a, b)` keeps what is comment and what is string: no
 * `*/` (it would extend a comment), no unclosed `/*`, an even number of `"`.
 */
export function safeToBlank(text: string, a: number, b: number): boolean {
  const t = text.slice(a, b);
  const open = t.indexOf('/*');
  const close = t.indexOf('*/');
  if (close >= 0 && (open < 0 || close < open)) return false;
  if (open >= 0 && t.indexOf('*/', open + 2) < 0) return false;
  let quotes = 0;
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '\\') i++;
    else if (t[i] === '"') quotes++;
  }
  return quotes % 2 === 0;
}

/** `text` with `[a, b)` replaced by spaces; line breaks inside are kept. */
export function blank(text: string, a: number, b: number): string {
  let mid = '';
  for (let i = a; i < b; i++) mid += isBreak(text.charCodeAt(i)) ? text[i] : ' ';
  return text.slice(0, a) + mid + text.slice(b);
}

/** Where tree-sitter noticed trouble: the starts of ERROR nodes below the root, and MISSING tokens, in order. */
function errorSpots(root: Node): number[] {
  const spots = new Set<number>();
  const stack = [root];
  while (stack.length) {
    const n = stack.pop()!;
    if (n.isMissing) spots.add(n.startIndex);
    else if (n.isError && n.startIndex > root.startIndex) spots.add(n.startIndex);
    if (n.hasError) for (const c of n.children) stack.push(c); // not child(i): it counts from the first child each time
  }
  return [...spots].sort((a, b) => a - b);
}

/** The outermost ERROR ranges. */
function errorRanges(root: Node): [number, number][] {
  const out: [number, number][] = [];
  const stack = [root];
  while (stack.length) {
    const n = stack.pop()!;
    if (n.isError) out.push([n.startIndex, n.endIndex]);
    else if (n.hasError) for (const c of n.children) stack.push(c);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

/** A line's code without a trailing `//` comment (strings respected), trimmed. */
function code(line: string): string {
  let inString = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '\\' && inString) i++;
    else if (c === '"') inString = !inString;
    else if (!inString && c === '/' && line[i + 1] === '/') return line.slice(0, i).trim();
  }
  return line.trim();
}

/**
 * Lines that look like an unfinished statement: inside a block every PSS
 * statement ends with `;`, `{` or `}`, so a line followed by a line starting
 * with `}` that ends otherwise is suspect. Strong suspects (an unclosed `(` or
 * `[`, or ending in an operator, `.`, `::` or `,`) come first. Returns the
 * offset of each line's last character, inside `within` only.
 */
export function suspectLines(text: string, within: [number, number][]): number[] {
  const strong: number[] = [];
  const weak: number[] = [];
  const lines: { start: number; end: number; code: string }[] = [];
  const re = /\r\n|\r|\n/g;
  let start = 0;
  for (let m = re.exec(text); ; m = re.exec(text)) {
    const end = m ? m.index : text.length;
    lines.push({ start, end, code: code(text.slice(start, end)) });
    if (!m) break;
    start = m.index + m[0].length;
  }
  let inBlockComment = false;
  const live = lines.map((l) => {
    // Lines inside /* */ comments are not code (rough: by line).
    const wasIn = inBlockComment;
    if (l.code.includes('/*')) inBlockComment = !l.code.includes('*/', l.code.lastIndexOf('/*'));
    else if (inBlockComment && l.code.includes('*/')) inBlockComment = false;
    return !wasIn && l.code !== '' && !l.code.startsWith('*') && !l.code.startsWith('/*');
  });
  const inside = (o: number) => within.some(([a, b]) => a <= o && o < b);
  for (let i = 0; i < lines.length; i++) {
    if (!live[i]) continue;
    const c = lines[i]!.code;
    if (/[;{}]$/.test(c) || c.endsWith('*/')) continue;
    let j = i + 1;
    while (j < lines.length && !live[j]) j++;
    if (j >= lines.length || !lines[j]!.code.startsWith('}')) continue;
    const at = lines[i]!.start + text.slice(lines[i]!.start, lines[i]!.end).trimEnd().length - 1;
    if (!inside(at)) continue;
    const open = (c.match(/[([]/g) ?? []).length - (c.match(/[)\]]/g) ?? []).length;
    (open > 0 || /([-+*/%&|^<>=!~.,?:])$/.test(c) ? strong : weak).push(at);
  }
  return [...strong, ...weak];
}

export interface RecoveryOptions {
  /** The range the user changed last (open documents): tried first. */
  edited?: { start: number; end: number };
}

interface Attempt {
  tree: Tree;
  text: string;
  weight: number;
  lost: number;
  repaired: [number, number][];
}

/**
 * Summarizes `text` (whose tree is `tree`), repairing broken statements first
 * when that recovers much more of the file. Never throws.
 */
export function summarizeWithRecovery(parser: PssParser, tree: Tree, text: string, opts: RecoveryOptions = {}): FileSummary {
  if (!tree.rootNode.hasError) return summarize(tree, text);
  const lost = lostBraces(tree.rootNode);
  if (lost === 0) return summarize(tree, text);
  let best: Attempt = { tree, text, weight: errorWeight(tree.rootNode), lost, repaired: [] };
  const temp: Tree[] = [];
  let parses = 0;
  const debug = !!process.env.PSS_RECOVERY_DEBUG;

  /** Parses `best.text` with `ranges` blanked; keeps it if it recovers more than it removed. */
  const attempt = (ranges: [number, number][]): boolean => {
    let t = best.text;
    for (const [a, b] of ranges) t = blank(t, a, b);
    if (t === best.text) return false;
    const tr = parser.parse(t);
    temp.push(tr);
    parses++;
    const w = errorWeight(tr.rootNode);
    const removed = ranges.reduce((n, [a, b]) => n + b - a, 0);
    if (debug) console.log(`recovery: ${JSON.stringify(ranges.map(([a, b]) => best.text.slice(a, b)))} ${best.weight} -> ${w}`);
    // Blanking removes the loose tokens it covers, so only a drop larger
    // than the blanked length shows that the text around it now parses.
    if (w + removed >= best.weight) return false;
    best = { tree: tr, text: t, weight: w, lost: lostBraces(tr.rootNode), repaired: [...best.repaired, ...ranges] };
    return true;
  };

  try {
    while (best.lost > 0 && parses < MAX_REPARSES) {
      const suspects = suspectLines(best.text, errorRanges(best.tree.rootNode));
      // Tree-sitter notices a mistake at the first token it cannot place,
      // usually just after it: try the statement ending before each spot.
      const spots = errorSpots(best.tree.rootNode).slice(0, MAX_SPOTS).flatMap((s) => [before(best.text, s), s]);
      const seeds = best.tree === tree && opts.edited ? [opts.edited.start, opts.edited.end] : [];
      const ranges: [number, number][] = [];
      for (const at of [...seeds, ...suspects.slice(0, MAX_SPOTS), ...spots]) {
        if (at < 0) continue;
        for (const whole of [false, true]) {
          const r = statementRange(best.text, at, whole);
          if (r[1] > r[0] && safeToBlank(best.text, r[0], r[1]) && !ranges.some((x) => x[0] === r[0] && x[1] === r[1])) ranges.push(r);
        }
      }
      let improved = false;
      for (const r of ranges) {
        if (parses >= MAX_REPARSES) break;
        if ((improved = attempt([r]))) break;
      }
      if (!improved && parses < MAX_REPARSES) {
        // Several broken statements can each keep the file broken on their
        // own: blank every suspect together.
        const all: [number, number][] = [];
        for (const at of suspects) {
          const r = statementRange(best.text, at);
          if (r[1] > r[0] && safeToBlank(best.text, r[0], r[1]) && !all.some((x) => x[0] < r[1] && r[0] < x[1])) all.push(r);
        }
        if (all.length > 1) improved = attempt(all);
      }
      if (!improved) break;
    }
    if (best.tree === tree) return summarize(tree, text);
    const s = summarize(best.tree, best.text);
    s.repaired = best.repaired.sort((x, y) => x[0] - y[0]);
    const notes: SyntaxDiagnostic[] = s.repaired.map(([a, b]) => {
      const t = text.slice(a, b).trim();
      const from = a + text.slice(a, b).indexOf(t[0] ?? '');
      return { start: from, end: from + t.length, severity: 1, code: 'syntax', message: `Unfinished statement '${t.length > 40 ? t.slice(0, 40) + '...' : t}'` };
    });
    s.diagnostics = [...notes, ...s.diagnostics].sort((x, y) => x.start - y.start);
    return s;
  } catch {
    return summarize(tree, text);
  } finally {
    for (const t of temp) if (t !== best.tree) t.delete();
    if (best.tree !== tree) best.tree.delete();
  }
}
