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
 * The walker over every PSS input at hand: the grammar's corpus sections,
 * the LRM examples (.corpus/lrm, when extracted locally) and the labs
 * (PSS_LAB or ../pss-lab/labs, when present). Each must summarize without
 * throwing, with and without recovery, and pass the structural audit.
 * Totals and speed are printed.
 */

import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { audit } from './audit';
import { getParser } from './helpers';
import { corpusInputs, Input, labInputs, lrmInputs } from './inputs';
import { summarize } from '../../src/walker/pssWalker';
import { summarizeWithRecovery } from '../../src/walker/recovery';

async function run(label: string, inputs: Input[]): Promise<void> {
  const p = await getParser();
  let bytes = 0;
  let parseMs = 0;
  let walkMs = 0;
  let repaired = 0;
  const problems: string[] = [];
  for (const inp of inputs) {
    bytes += inp.text.length;
    let t = performance.now();
    const tree = p.parse(inp.text);
    parseMs += performance.now() - t;
    try {
      t = performance.now();
      const s = summarize(tree, inp.text);
      walkMs += performance.now() - t;
      for (const pr of audit(tree, inp.text, s)) problems.push(`${inp.name}: ${pr.kind}: ${pr.detail}`);
      const r = summarizeWithRecovery(p, tree, inp.text);
      if (r.repaired) {
        repaired++;
        for (const pr of audit(tree, inp.text, r)) problems.push(`${inp.name} (recovered): ${pr.kind}: ${pr.detail}`);
      }
    } catch (e) {
      problems.push(`${inp.name}: threw ${(e as Error).stack}`);
    } finally {
      tree.delete();
    }
  }
  const mb = bytes / 1e6;
  console.log(`${label}: ${inputs.length} inputs, ${(bytes / 1024).toFixed(0)} KB, parse ${parseMs.toFixed(0)} ms, walk ${walkMs.toFixed(0)} ms (${(mb / (walkMs / 1000)).toFixed(1)} MB/s), repaired ${repaired}`);
  assert.deepEqual(problems.slice(0, 20), [], `${problems.length} problems`);
}

test('grammar corpus sections', async () => run('corpus', corpusInputs()));

test('LRM examples (local)', { skip: lrmInputs().length === 0 && 'no .corpus/lrm' }, async () => run('lrm', lrmInputs()));

test('labs (local)', { skip: labInputs().length === 0 && 'no labs found' }, async () => run('labs', labInputs()));
