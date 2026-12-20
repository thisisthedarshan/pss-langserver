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
 * Line wrapping at PSS.wrapAt (spec goal 6). A line that is too wide is
 * broken in a call's argument list, one argument per line one indent past
 * the function name, or else before its lowest-precedence operators.
 * Tokens are never split, so strings and comments stay whole.
 */

import { Line, Part, partColumn, renderLines } from './formatter';
import { FormatOptions } from './options';
import { visualWidth } from './width';

const PRECEDENCE: Record<string, number> = {
  '||': 1, '&&': 2, '|': 3, '^': 4, '&': 5, '==': 6, '!=': 6, '<': 7, '<=': 7, '>': 7, '>=': 7, 'in': 7,
  '<<': 8, '>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10,
};

const lineOf = (from: Line, indent: number, parts: Part[]): Line => ({
  indent: ' '.repeat(indent), parts: parts.map((p, k) => (k ? p : { ...p, sep: '' })), verbatim: false, block: from.block, trail: '', cont: true,
});

/** Breaks after `(` and each comma of the outermost call with arguments; undefined when there is none. */
function breakCall(l: Line, tab: number): Line[] | undefined {
  const ps = l.parts;
  let open = -1;
  for (let k = 1; k < ps.length; k++) {
    if (ps[k].text !== '(' || ps[k - 1].tok.type !== 'identifier') continue;
    if (open < 0 || ps[k].depth < ps[open].depth) open = k;
  }
  if (open < 0) return undefined;
  const d = ps[open].depth;
  let close = ps.findIndex((p, k) => k > open && p.text === ')' && p.depth === d);
  if (close < 0) close = ps.length;
  if (close === open + 1) return undefined;
  let name = open - 1;
  while (name >= 2 && (ps[name - 1].text === '.' || ps[name - 1].text === '::') && ps[name - 2].tok.type === 'identifier') name -= 2;
  const indent = partColumn(l, name, tab) + tab;
  const out = [{ ...l, parts: ps.slice(0, open + 1), trail: '' }];
  let from = open + 1;
  for (let k = from; k <= close; k++) {
    const atComma = k < close && ps[k].text === ',' && ps[k].depth === d + 1;
    if (atComma) { out.push(lineOf(l, indent, ps.slice(from, k + 1))); from = k + 1; }
  }
  out.push(lineOf(l, indent, ps.slice(from)));
  out[out.length - 1].trail = l.trail;
  return out;
}

/** Breaks before every lowest-precedence binary operator at the line's outermost depth. */
function breakOperators(l: Line, tab: number): Line[] | undefined {
  const ps = l.parts;
  const ops = ps.map((p, k) => ({ p, k })).filter(({ p, k }) => k > 0 && p.tok.parent === 'binary_expression' && PRECEDENCE[p.text] !== undefined);
  if (!ops.length) return undefined;
  const depth = Math.min(...ops.map(o => o.p.depth));
  const top = ops.filter(o => o.p.depth === depth);
  const low = Math.min(...top.map(o => PRECEDENCE[o.p.text]));
  const at = top.filter(o => PRECEDENCE[o.p.text] === low).map(o => o.k);
  const indent = visualWidth(l.indent, 0, tab) + 2 * tab;
  const out = [{ ...l, parts: ps.slice(0, at[0]), trail: '' }];
  at.forEach((k, i) => out.push(lineOf(l, indent, ps.slice(k, at[i + 1] ?? ps.length))));
  out[out.length - 1].trail = l.trail;
  return out;
}

function wrapLine(l: Line, o: FormatOptions): Line[] {
  if (l.verbatim || !l.parts.length || l.parts.some(p => p.text.includes('\n'))) return [l];
  if (visualWidth(renderLines([l]), 0, o.tabspaces) <= o.wrapAt) return [l];
  const parts = breakCall(l, o.tabspaces) ?? breakOperators(l, o.tabspaces);
  if (!parts) return [l];
  // The head keeps the line as it was; the pieces after it may still be too wide.
  return [parts[0], ...parts.slice(1).flatMap(p => wrapLine(p, o))];
}

/** Wraps lines wider than `wrapAt`; anchors must be resolved first. */
export function wrapLines(lines: Line[], o: FormatOptions): Line[] {
  return o.wrapAt > 0 ? lines.flatMap(l => wrapLine(l, o)) : lines;
}
