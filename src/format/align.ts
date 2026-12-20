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
 * Pattern alignment (spec goal 4): the patterns of PSS.formatPatterns, one
 * after another, are lined up on screen across the lines of a chunk by
 * padding the text before them with spaces.
 */

import { Line, Part, partColumn } from './formatter';
import { FormatOptions } from './options';

type Item = { line: Line; part: number };

const matches = (p: Part, pattern: string): boolean => p.tok.type === 'comment'
  ? (pattern.startsWith('//') || pattern.startsWith('/*')) && p.text.startsWith(pattern)
  : p.tok.type !== 'string_literal' && p.text === pattern;

/** The part to align on: the first match at the line's smallest bracket depth; -1 when none or it starts the line. */
function occurrence(line: Line, pattern: string): number {
  let best = -1;
  line.parts.forEach((p, k) => {
    if (matches(p, pattern) && (best < 0 || p.depth < line.parts[best].depth)) best = k;
  });
  if (best <= 0 || line.parts.slice(0, best).some(p => p.text.includes('\n'))) return -1;
  return best;
}

const commentOnly = (l: Line): boolean => l.parts.every(p => p.tok.type === 'comment');
const keyOf = (l: Line): string => `${l.block}:${l.indent}`;

/** Chunks of lines sharing block and indent; in chunk mode a chunk ends after 3 lines without the pattern. */
function chunks(lines: Line[], pattern: string, global: boolean): Item[][] {
  const out: Item[][] = [];
  const byKey = new Map<string, Item[]>();
  let cur: { key: string; items: Item[] } | undefined;
  let gap = 0;
  const flush = (): void => {
    if (cur && cur.items.length > 1) out.push(cur.items);
    cur = undefined;
    gap = 0;
  };
  const miss = (): void => {
    if (cur && ++gap >= 3) flush();
  };
  for (const l of lines) {
    if (l.verbatim) { flush(); continue; }
    if (l.anchor) continue;
    if (!l.parts.length) { miss(); continue; }
    if (commentOnly(l) || l.cont) continue;
    const key = keyOf(l);
    const part = occurrence(l, pattern);
    if (global) {
      if (part > 0) byKey.set(key, [...(byKey.get(key) ?? []), { line: l, part }]);
      continue;
    }
    if (cur && cur.key !== key) flush();
    if (part < 0) { miss(); continue; }
    cur ??= { key, items: [] };
    cur.items.push({ line: l, part });
    gap = 0;
  }
  flush();
  for (const items of byKey.values()) if (items.length > 1) out.push(items);
  return out;
}

export function alignLines(lines: Line[], o: FormatOptions): void {
  for (const pattern of o.formatPatterns) {
    for (const items of chunks(lines, pattern, o.alignScope === 'global')) {
      const cols = items.map(it => partColumn(it.line, it.part, o.tabspaces));
      const target = Math.max(...cols);
      items.forEach((it, i) => { it.line.parts[it.part].sep += ' '.repeat(target - cols[i]); });
    }
  }
}
