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
 * Robustness: the walker must survive any text an editor can hold.
 * - Truncations at random points never throw and keep the audit clean.
 * - Random edits, reparsed incrementally from the old tree as an open
 *   document is, give the same summary as a fresh parse.
 * The generator is seeded, so a failure names a reproducible case.
 */

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { audit } from './audit';
import { dump } from './dump';
import { getParser } from './helpers';
import { corpusInputs, Input, lrmInputs, REPO } from './inputs';
import { editTree, Point } from '../../src/walker/parser';
import { summarize } from '../../src/walker/pssWalker';
import { summarizeWithRecovery } from '../../src/walker/recovery';

const SEED = Number(process.env.PSS_FUZZ_SEED ?? 20261220);
const ROUNDS = Number(process.env.PSS_FUZZ_ROUNDS ?? 12);

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function inputs(): Input[] {
  const dir = path.join(REPO, 'test', 'walker', 'golden');
  const golden = fs.readdirSync(dir).filter((f) => f.endsWith('.pss')).map((f) => ({ name: `golden/${f}`, text: fs.readFileSync(path.join(dir, f), 'utf8') }));
  // Every 8th LRM example keeps the run short while covering many constructs.
  return [...golden, ...corpusInputs().filter((_, i) => i % 3 === 0), ...lrmInputs().filter((_, i) => i % 8 === 0)];
}

function point(text: string, offset: number): Point {
  let row = 0;
  let col = 0;
  for (let i = 0; i < offset; i++) {
    if (text.charCodeAt(i) === 10) {
      row++;
      col = 0;
    } else col++;
  }
  return { row, column: col };
}

const PIECES = ['{', '}', '(', ')', ';', ',', '.', '::', '=', 'a', ' ', '\n', '"', '/*', '*/', '"""', 'action ', 'int x', '[', ']'];

test('truncations never throw and keep the audit clean', async () => {
  const p = await getParser();
  const r = rng(SEED);
  const problems: string[] = [];
  for (const inp of inputs()) {
    for (let k = 0; k < ROUNDS; k++) {
      const cut = Math.floor(r() * (inp.text.length + 1));
      const text = inp.text.slice(0, cut);
      const tree = p.parse(text);
      try {
        const s = summarize(tree, text);
        for (const pr of audit(tree, text, s)) problems.push(`${inp.name} cut at ${cut}: ${pr.kind}: ${pr.detail}`);
        summarizeWithRecovery(p, tree, text);
      } catch (e) {
        problems.push(`${inp.name} cut at ${cut}: threw ${(e as Error).message}`);
      } finally {
        tree.delete();
      }
    }
  }
  assert.deepEqual(problems.slice(0, 10), [], `${problems.length} problems (seed ${SEED})`);
});

test('incremental reparses give the same summary as fresh parses', async () => {
  const p = await getParser();
  const r = rng(SEED + 1);
  const problems: string[] = [];
  for (const inp of inputs()) {
    let text = inp.text;
    let tree = p.parse(text);
    for (let k = 0; k < ROUNDS; k++) {
      const start = Math.floor(r() * (text.length + 1));
      const del = r() < 0.5 ? Math.min(text.length - start, Math.floor(r() * 6)) : 0;
      const ins = r() < 0.7 ? PIECES[Math.floor(r() * PIECES.length)]! : '';
      const next = text.slice(0, start) + ins + text.slice(start + del);
      editTree(tree, {
        startIndex: start,
        oldEndIndex: start + del,
        newEndIndex: start + ins.length,
        startPosition: point(text, start),
        oldEndPosition: point(text, start + del),
        newEndPosition: point(next, start + ins.length),
      });
      const incremental = p.parse(next, tree);
      tree.delete();
      tree = incremental;
      text = next;
      const fresh = p.parse(text);
      try {
        const a = dump(summarize(incremental, text), text);
        const b = dump(summarize(fresh, text), text);
        if (a !== b) problems.push(`${inp.name} edit ${k} at ${start} (-${del} +${JSON.stringify(ins)}): incremental and fresh summaries differ`);
      } catch (e) {
        problems.push(`${inp.name} edit ${k}: threw ${(e as Error).message}`);
      } finally {
        fresh.delete();
      }
    }
    tree.delete();
  }
  assert.deepEqual(problems.slice(0, 10), [], `${problems.length} problems (seed ${SEED})`);
});
