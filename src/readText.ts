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


import * as fs from 'fs';

/** Files over this size are not read. */
const MAX_FILE = 2 * 1024 * 1024;

/**
 * The text of a file, or undefined when it is over 2 MB or not a regular file
 * (reading a device or a pipe may never end). Throws when there is no such file.
 */
export function readText(p: string): string | undefined {
  const st = fs.statSync(p);
  if (!st.isFile() || st.size > MAX_FILE) return undefined;
  return st.size === 0 ? '' : fs.readFileSync(p, 'utf8'); // files in /proc say 0 and may be endless
}
