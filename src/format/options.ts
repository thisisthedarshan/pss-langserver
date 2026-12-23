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
 * Formatter options: one shape shared by the editor settings (PSS.*), the
 * command line flags and the .pss-format.json file.
 */

import * as fs from 'fs';
import * as path from 'path';
import { readText } from '../readText';

export interface FormatOptions {
  tabspaces: number;
  formatPatterns: string[];
  alignScope: 'chunk' | 'global';
  /** 0: never wrap. */
  wrapAt: number;
  autoFormatHeader: boolean;
  fileAuthor: string;
}

export const DEFAULT_OPTIONS: FormatOptions = {
  tabspaces: 4, formatPatterns: ['=', '//'], alignScope: 'chunk', wrapAt: 0, autoFormatHeader: false, fileAuthor: '',
};

/** Options from untrusted input (settings, flags, a file): bad values fall back to defaults. */
export function normalizeOptions(raw: Record<string, unknown>): FormatOptions {
  const o = { ...DEFAULT_OPTIONS };
  if (typeof raw.tabspaces === 'number' && Number.isFinite(raw.tabspaces)) o.tabspaces = Math.min(Math.max(Math.round(raw.tabspaces), 1), 9);
  if (Array.isArray(raw.formatPatterns)) o.formatPatterns = raw.formatPatterns.filter((p): p is string => typeof p === 'string' && p.trim() !== '').map(p => p.trim());
  if (raw.alignScope === 'chunk' || raw.alignScope === 'global') o.alignScope = raw.alignScope;
  if (typeof raw.wrapAt === 'number' && Number.isFinite(raw.wrapAt) && raw.wrapAt > 0) o.wrapAt = Math.max(Math.round(raw.wrapAt), 69);
  if (typeof raw.autoFormatHeader === 'boolean') o.autoFormatHeader = raw.autoFormatHeader;
  if (typeof raw.fileAuthor === 'string') o.fileAuthor = raw.fileAuthor;
  return o;
}

export const CONFIG_FILE = '.pss-format.json';

/** The nearest .pss-format.json at or above `startDir`, parsed; throws naming the file when it is not a JSON object. */
export function loadConfigFile(startDir: string): Record<string, unknown> | undefined {
  for (let dir = path.resolve(startDir); ; dir = path.dirname(dir)) {
    const file = path.join(dir, CONFIG_FILE);
    if (fs.existsSync(file)) return readConfig(file);
    if (path.dirname(dir) === dir) return undefined;
  }
}

export function readConfig(file: string): Record<string, unknown> {
  let v: unknown;
  try {
    const text = readText(file);
    if (text === undefined) throw new Error('not a regular file, or over 2 MB');
    v = JSON.parse(text);
  } catch (e) { throw new Error(`${file}: ${(e as Error).message}`); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${file}: expected a JSON object`);
  return v as Record<string, unknown>;
}
