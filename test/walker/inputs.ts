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

/* The inputs the walker is checked against: grammar corpus, LRM examples, labs. */

import * as fs from 'fs';
import * as path from 'path';

export interface Input {
  /** Where it came from, for messages: `corpus/02-actions.txt#3`, `lrm/ex012.pss`. */
  name: string;
  text: string;
}

export const REPO = path.resolve(__dirname, '..', '..', '..');
const GRAMMAR = path.join(REPO, 'src', 'grammar', 'treesitter');

/** The input of every test in the grammar's corpus files. */
export function corpusInputs(): Input[] {
  const dir = path.join(GRAMMAR, 'test', 'corpus');
  const out: Input[] = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.txt')).sort()) {
    const lines = fs.readFileSync(path.join(dir, file), 'utf8').split('\n');
    let i = 0;
    let n = 0;
    while (i < lines.length) {
      if (!/^={3,}/.test(lines[i]!)) { i++; continue; }
      const title = lines[i + 1] ?? '';
      i += 3;
      const body: string[] = [];
      while (i < lines.length && !/^-{3,}\s*$/.test(lines[i]!)) body.push(lines[i++]!);
      out.push({ name: `corpus/${file}#${++n} ${title}`, text: body.join('\n') });
    }
  }
  return out;
}

function pssFiles(dir: string, prefix: string): Input[] {
  if (!fs.existsSync(dir)) return [];
  return (fs.readdirSync(dir, { recursive: true }) as string[])
    .filter((f) => f.endsWith('.pss'))
    .sort()
    .map((f) => ({ name: `${prefix}/${f}`, text: fs.readFileSync(path.join(dir, f), 'utf8') }));
}

/** LRM examples extracted by `npm run grammar:check` (not in git; empty if not extracted). */
export function lrmInputs(): Input[] {
  return pssFiles(path.join(GRAMMAR, '.corpus', 'lrm'), 'lrm');
}

/** pss-lab labs: `PSS_LAB`, or `../pss-lab/labs` next to this repository (empty if absent). */
export function labInputs(): Input[] {
  return pssFiles(process.env.PSS_LAB ?? path.join(REPO, '..', 'pss-lab', 'labs'), 'labs');
}
