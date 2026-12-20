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

/* Tests of the formatter options (src/format/options.ts) and visual width (src/format/width.ts). */

import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DEFAULT_OPTIONS, loadConfigFile, normalizeOptions } from '../../src/format/options';
import { visualWidth } from '../../src/format/width';

test('normalizeOptions clamps and falls back', () => {
  assert.equal(normalizeOptions({ wrapAt: 40 }).wrapAt, 69);
  assert.equal(normalizeOptions({ wrapAt: null }).wrapAt, 0);
  assert.equal(normalizeOptions({ wrapAt: 120 }).wrapAt, 120);
  assert.equal(normalizeOptions({ tabspaces: 0 }).tabspaces, 1);
  assert.equal(normalizeOptions({ tabspaces: 12 }).tabspaces, 9);
  assert.equal(normalizeOptions({ tabspaces: 'x' }).tabspaces, 4);
  assert.equal(normalizeOptions({ alignScope: 'x' }).alignScope, 'chunk');
  assert.equal(normalizeOptions({ alignScope: 'global' }).alignScope, 'global');
  assert.deepEqual(normalizeOptions({ formatPatterns: ['=', 3, ' ', ' <= '] }).formatPatterns, ['=', '<=']);
  assert.deepEqual(normalizeOptions({}), DEFAULT_OPTIONS);
});

test('visualWidth counts tab stops, wide and combining characters', () => {
  assert.equal(visualWidth('a\tb', 0, 4), 5);
  assert.equal(visualWidth('\t', 2, 4), 4);
  assert.equal(visualWidth('名前'), 4);
  assert.equal(visualWidth('é'), 1);
  assert.equal(visualWidth('🙂x'), 3);
});

test('loadConfigFile finds the nearest file upward and rejects bad JSON', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pssfmt-'));
  try {
    const deep = path.join(root, 'a', 'b');
    fs.mkdirSync(deep, { recursive: true });
    assert.equal(loadConfigFile(deep)?.tabspaces, undefined);
    fs.writeFileSync(path.join(root, 'a', '.pss-format.json'), '{"tabspaces": 2}');
    assert.equal(loadConfigFile(deep)?.tabspaces, 2);
    fs.writeFileSync(path.join(root, 'a', 'b', '.pss-format.json'), '[1]');
    assert.throws(() => loadConfigFile(deep), /expected a JSON object/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
