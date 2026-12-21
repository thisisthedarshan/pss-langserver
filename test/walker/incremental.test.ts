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
 * Incremental reparsing, as the server does it while a document is edited:
 * the old tree is told what changed (diffEdit, editTree) and passed to the
 * parser. Each reparse must give the same tree as parsing the new text from
 * scratch, over random edits to every input.
 */

import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffEdit, editTree, pointAt } from '../../src/walker/parser';
import { getParser } from './helpers';
import { corpusInputs, labInputs, lrmInputs } from './inputs';

test('pointAt: rows and UTF-16 columns', () => {
  assert.deepEqual(pointAt('ab\ncd', 0), { row: 0, column: 0 });
  assert.deepEqual(pointAt('ab\ncd', 2), { row: 0, column: 2 });
  assert.deepEqual(pointAt('ab\ncd', 3), { row: 1, column: 0 });
  assert.deepEqual(pointAt('😀\nx😀y', 6), { row: 1, column: 3 });
});

test('diffEdit: the span between the common prefix and suffix', () => {
  assert.equal(diffEdit('same', 'same'), undefined);
  assert.deepEqual(diffEdit('int a;\n', 'int ab;\n'), {
    startIndex: 5, oldEndIndex: 5, newEndIndex: 6,
    startPosition: { row: 0, column: 5 }, oldEndPosition: { row: 0, column: 5 }, newEndPosition: { row: 0, column: 6 },
  });
  // Two changes far apart become one edit spanning both.
  const e = diffEdit('a\nb\nc\nd', 'X\nb\nc\nY')!;
  assert.deepEqual([e.startIndex, e.oldEndIndex, e.newEndIndex], [0, 7, 7]);
  assert.deepEqual(e.oldEndPosition, { row: 3, column: 1 });
  // Deleting everything, and typing into an empty file.
  assert.deepEqual([diffEdit('abc', '')!.oldEndIndex, diffEdit('', 'abc')!.newEndIndex], [3, 3]);
  // A pair that shares its high surrogate is not split: the edit starts before it.
  const s = diffEdit('x😀', 'x😁')!;
  assert.deepEqual([s.startIndex, s.oldEndIndex, s.newEndIndex], [1, 3, 3]);
  // ... nor one that shares its low surrogate (U+1F600 and U+1F400 differ only in the high one... here the low).
  const t = diffEdit('\u{1F600}y', '\u{1F700}y')!;
  assert.equal(t.oldEndIndex - t.startIndex, 2);
});

/** A small deterministic generator, so a failure can be replayed. */
function rng(seed: number): () => number {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 0x100000000;
  };
}

const PIECES = ['', ' ', '\n', ';', '{', '}', '(', ')', 'x', 'int ', 'rand ', 'a.b', '::', '/*', '*/', '//', '"', '0x1F', 'constraint { x < 3; }', 'action a { }', '😀', '\\esc ', '"""'];

/** One random edit: insert, delete or replace a piece somewhere in the text, often inside a word. */
function randomEdit(text: string, r: () => number): string {
  const at = Math.floor(r() * (text.length + 1));
  const len = r() < 0.5 ? 0 : Math.floor(r() * Math.min(40, text.length - at + 1));
  const piece = r() < 0.3 ? '' : PIECES[Math.floor(r() * PIECES.length)]!;
  return text.slice(0, at) + piece + text.slice(at + len);
}

test('incremental reparses give the same tree as a full parse, over random edits to every input', async () => {
  const parser = await getParser();
  const inputs = [...corpusInputs(), ...lrmInputs(), ...labInputs()];
  // The grammar corpus is committed; the LRM examples and labs are only on machines that have them.
  assert.ok(inputs.length >= corpusInputs().length && corpusInputs().length > 50);
  let edits = 0;
  inputs.forEach((input, n) => {
    const r = rng(n + 1);
    let text = input.text;
    let tree = parser.parse(text);
    for (let k = 0; k < 6; k++) {
      // Most edits stay inside the text so far; some undo to the original, like an editor's undo.
      const next = k === 5 ? input.text : randomEdit(text, r);
      const edit = diffEdit(text, next);
      if (edit) editTree(tree, edit);
      const inc = parser.parse(next, tree);
      const full = parser.parse(next);
      edits++;
      if (inc.rootNode.toString() !== full.rootNode.toString()) {
        const msg = `${input.name}, edit ${k}: ${JSON.stringify(edit)}`;
        inc.delete();
        full.delete();
        tree.delete();
        assert.fail(`incremental tree differs from full parse: ${msg}`);
      }
      full.delete();
      tree.delete();
      tree = inc;
      text = next;
    }
    tree.delete();
  });
  assert.equal(edits, inputs.length * 6);
});
