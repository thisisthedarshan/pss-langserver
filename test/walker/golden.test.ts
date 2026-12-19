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
 * Golden tests: each test/walker/golden/NAME.pss (our own PSS, written for
 * these tests) is summarized and its dump compared with NAME.expected, which
 * was checked by hand. Inputs ending in `.recover.pss` go through the error
 * recovery (recovery.ts) and their dump starts with the repaired ranges.
 *
 * After a deliberate change to the walker, regenerate with
 *   npm run test:walker:update
 * and review every changed .expected file before committing it.
 *
 * Local goldens for inputs that must not be committed (the LRM examples, the
 * labs) can be kept the same way in test/walker/golden/local/, which git
 * ignores.
 */

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { dump } from './dump';
import { summarizeRecovered, summarizeText } from './helpers';
import { REPO } from './inputs';

const DIR = path.join(REPO, 'test', 'walker', 'golden');
const UPDATE = process.env.PSS_GOLDEN_UPDATE === '1';

function inputs(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.pss')).sort().map((f) => path.join(dir, f));
}

export async function goldenOutput(file: string): Promise<string> {
  const text = fs.readFileSync(file, 'utf8');
  if (file.endsWith('.recover.pss')) {
    const { s } = await summarizeRecovered(text);
    const repaired = (s.repaired ?? []).map(([a, b]) => JSON.stringify(text.slice(a, b))).join(' ');
    return `repaired ${repaired || '(none)'}\n${dump(s, text)}`;
  }
  return dump((await summarizeText(text)).s, text);
}

for (const file of [...inputs(DIR), ...inputs(path.join(DIR, 'local'))]) {
  const name = path.relative(DIR, file);
  test(`golden ${name}`, async () => {
    const expectedFile = file.replace(/\.pss$/, '.expected');
    const actual = await goldenOutput(file);
    if (UPDATE || !fs.existsSync(expectedFile)) {
      fs.writeFileSync(expectedFile, actual);
      if (!UPDATE) assert.fail(`${name}: no .expected file; wrote one from the current output. Review it, then rerun.`);
      return;
    }
    assert.equal(actual, fs.readFileSync(expectedFile, 'utf8'), `${name}: the summary differs from ${path.basename(expectedFile)}`);
  });
}
