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

import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { editTree, loadPssParser } from '../../src/walker/parser';

test('parses a component', async () => {
  const parser = await loadPssParser();
  const tree = parser.parse('component c { }');
  assert.equal(tree.rootNode.type, 'source_file');
  assert.equal(tree.rootNode.hasError, false);
  tree.delete();
});

test('offsets are UTF-16 code units, so they slice the JavaScript string', async () => {
  const parser = await loadPssParser();
  const text = '/* “quoted” \u{1F600} */ component c { }';
  const tree = parser.parse(text);
  const name = tree.rootNode.descendantsOfType('identifier')[0]!;
  assert.equal(text.slice(name.startIndex, name.endIndex), 'c');
  tree.delete();
});

test('reparses after an edit', async () => {
  const parser = await loadPssParser();
  const before = 'component c { }';
  const after = 'component cd { }';
  const tree = parser.parse(before);
  editTree(tree, { startIndex: 11, oldEndIndex: 11, newEndIndex: 12, startPosition: { row: 0, column: 11 }, oldEndPosition: { row: 0, column: 11 }, newEndPosition: { row: 0, column: 12 } });
  const next = parser.parse(after, tree);
  assert.equal(next.rootNode.descendantsOfType('identifier')[0]!.text, 'cd');
  tree.delete();
  next.delete();
});
