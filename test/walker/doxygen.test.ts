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

/* Tests of the doxygen walker (src/walker/doxygen.ts). */

import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { decl, summarizeText } from './helpers';
import { docOf, parseDocComment } from '../../src/walker/doxygen';

test('a block comment: brief, details, params with direction, default and range, returns', () => {
  const text = `/**
 * @brief Adds two numbers.
 *
 * Longer explanation,
 * over two lines.
 * @param[in] x the first
 *   operand
 * @default 4
 * @range 0..7
 * @param[out] y the result
 * @returns the sum
 */`;
  const d = parseDocComment(text, 100);
  assert.equal(d.isDoc, true);
  assert.equal(d.brief, 'Adds two numbers.');
  assert.equal(d.details, 'Longer explanation, over two lines.');
  assert.deepEqual(d.params.map((p) => [p.name, p.direction, p.description, p.default, p.range]), [
    ['x', 'in', 'the first operand', '4', '0..7'],
    ['y', 'out', 'the result', undefined, undefined],
  ]);
  assert.equal(d.returns, 'the sum');
  const x = d.params[0]!;
  assert.equal(text.slice(x.nameStart - 100, x.nameEnd - 100), 'x');
});

test('backslash tags work like @ tags', () => {
  const d = parseDocComment('/// \\brief Short.\n/// \\param n count\n/// \\return nothing');
  assert.equal(d.brief, 'Short.');
  assert.deepEqual(d.params.map((p) => p.name), ['n']);
  assert.equal(d.returns, 'nothing');
});

test('without @brief the first paragraph is the brief', () => {
  const d = parseDocComment('/// First paragraph\n/// continues.\n///\n/// Second paragraph.');
  assert.equal(d.brief, 'First paragraph continues.');
  assert.equal(d.details, 'Second paragraph.');
});

test('two @see and @sa, @deprecated, other tags', () => {
  const d = parseDocComment('/** Brief.\n * @see a_c\n * @sa b_c\n * @deprecated use c_c\n * @author Someone\n * @todo later\n * @note careful\n */');
  assert.deepEqual(d.see, ['a_c', 'b_c']);
  assert.equal(d.deprecated, 'use c_c');
  assert.deepEqual(d.tags.map((t) => [t.tag, t.text]), [['author', 'Someone'], ['todo', 'later'], ['note', 'careful']]);
});

test('an @ inside text is not a tag', () => {
  const d = parseDocComment('/// Mail a@b.com about @param use.');
  assert.equal(d.brief, 'Mail a@b.com about @param use.');
  assert.deepEqual(d.params, []);
});

test('@default and @range not after a @param are plain tags', () => {
  const d = parseDocComment('/// Brief.\n/// @default 3');
  assert.deepEqual(d.tags.map((t) => [t.tag, t.text]), [['default', '3']]);
});

test('@code blocks are kept verbatim, tags inside included', () => {
  const d = parseDocComment('/**\n * Brief.\n * @code\n * do a_a;\n * @param not_a_param\n * @endcode\n */');
  assert.deepEqual(d.params, []);
  assert.equal(d.details, '```\ndo a_a;\n@param not_a_param\n```');
});

test('plain comments are read but are not doc comments', () => {
  for (const t of ['// plain', '/* plain */', '//// banner']) {
    const d = parseDocComment(t);
    assert.equal(d.isDoc, false, t);
  }
  assert.equal(parseDocComment('/* plain */').brief, 'plain');
});

test('trailing forms: //!< and ///<', () => {
  assert.equal(parseDocComment('//!< the width').brief, 'the width');
  assert.equal(parseDocComment('///< the width').isDoc, true);
  assert.equal(parseDocComment('/**< the width */').brief, 'the width');
});

test('a single-line block comment', () => {
  const d = parseDocComment('/** Just a brief. */');
  assert.equal(d.brief, 'Just a brief.');
  assert.equal(d.details, '');
});

test('the doc of a declaration, through the PSS walker', async () => {
  const text = 'component c {\n  /**\n   * Moves data.\n   * @param src where from\n   */\n  function void move(int src);\n}';
  const { s } = await summarizeText(text);
  const d = docOf(s, text, decl(s, 'move'))!;
  assert.equal(d.brief, 'Moves data.');
  const p = d.params[0]!;
  assert.equal(text.slice(p.nameStart, p.nameEnd), 'src');
  assert.equal(docOf(s, text, decl(s, 'c')), undefined);
});
