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
 * Width of text as an editor shows it, so alignment lines up on screen:
 * tabs go to the next tab stop, wide characters take two columns, combining
 * marks none.
 */

const WIDE: [number, number][] = [
  [0x1100, 0x115f], [0x2e80, 0xa4cf], [0xac00, 0xd7a3], [0xf900, 0xfaff], [0xfe30, 0xfe4f],
  [0xff00, 0xff60], [0xffe0, 0xffe6], [0x1f300, 0x1faff], [0x20000, 0x3fffd],
];
const ZERO = /[\p{M}​-‏]/u;

/** The column after `text` when it starts at `startCol`. */
export function visualWidth(text: string, startCol = 0, tab = 4): number {
  let col = startCol;
  for (const ch of text) {
    if (ch === '\t') col += tab - (col % tab);
    else if (ZERO.test(ch)) continue;
    else {
      const c = ch.codePointAt(0)!;
      col += WIDE.some(([a, b]) => c >= a && c <= b) ? 2 : 1;
    }
  }
  return col;
}
