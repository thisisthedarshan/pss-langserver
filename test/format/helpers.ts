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

/* Shared helpers of the formatter tests. */

import { formatText, FormatResult } from '../../src/format/formatter';
import { DEFAULT_OPTIONS, FormatOptions } from '../../src/format/options';
import { getParser } from '../walker/helpers';

/** Formats `text` with no alignment patterns unless `o` gives some. */
export async function fmt(text: string, o: Partial<FormatOptions> = {}): Promise<FormatResult> {
  const p = await getParser();
  return formatText(text, t => p.parse(t), { ...DEFAULT_OPTIONS, formatPatterns: [], ...o });
}
