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

/* Tests of pattern alignment (src/format/align.ts). */

import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { fmt } from './helpers';

const lines = (...l: string[]): string => l.join('\n') + '\n';
const body = (...l: string[]): string => lines('component c {', 'function void f() {', ...l, '}', '}');
const inner = (text: string): string[] => text.split('\n').slice(2, -3).map(l => l.slice(8));

test('= aligns in a chunk; <=, == and += are other tokens', async () => {
  const r = await fmt(body('a = 1;', 'long_name = 2;', 'if (b == 3) f();', 'c += 4;', 'yy = 6;'), { formatPatterns: ['='] });
  assert.deepEqual(inner(r.text), ['a         = 1;', 'long_name = 2;', 'if (b == 3) f();', 'c += 4;', 'yy        = 6;']);
});

test('the outermost = on a line aligns', async () => {
  const r = await fmt(body('bool x = (a == b);', 'int long_one = 2;'), { formatPatterns: ['=', '=='] });
  assert.deepEqual(inner(r.text), ['bool x       = (a == b);', 'int long_one = 2;']);
});

test('chunks end after 3 lines without the pattern; comment lines do not count; global joins them', async () => {
  const src = body('a = 1;', '// one', '// two', '// three', 'bb = 2;', 'f();', 'f();', 'f();', 'ccc = 3;');
  const chunk = inner((await fmt(src, { formatPatterns: ['='] })).text);
  assert.deepEqual([chunk[0], chunk[4], chunk[8]], ['a  = 1;', 'bb = 2;', 'ccc = 3;']);
  const global = inner((await fmt(src, { formatPatterns: ['='], alignScope: 'global' })).text);
  assert.deepEqual([global[0], global[4], global[8]], ['a   = 1;', 'bb  = 2;', 'ccc = 3;']);
});

test('// aligns after = in the order given', async () => {
  const r = await fmt(body('a = 1; // x', 'long_name = 22; // y'), { formatPatterns: ['=', '//'] });
  assert.deepEqual(inner(r.text), ['a         = 1;  // x', 'long_name = 22; // y']);
});

test('alignment is visual: wide characters count two columns', async () => {
  const r = await fmt(body('message(NONE, "名前"); // a', 'message(NONE, "abcd"); // b'), { formatPatterns: ['//'] });
  assert.deepEqual(inner(r.text), ['message(NONE, "名前"); // a', 'message(NONE, "abcd"); // b']);
  const r2 = await fmt(body('message(NONE, "名"); // a', 'message(NONE, "abcd"); // b'), { formatPatterns: ['//'] });
  assert.deepEqual(inner(r2.text), ['message(NONE, "名");   // a', 'message(NONE, "abcd"); // b']);
});

test('lines at another indent or block are separate chunks', async () => {
  const r = await fmt(lines('struct s {', 'int a = 1;', 'int long_b = 2;', '}', 'struct t {', 'int c = 3;', '}'), { formatPatterns: ['='], alignScope: 'global' });
  assert.equal(r.text, lines('struct s {', '    int a      = 1;', '    int long_b = 2;', '}', 'struct t {', '    int c = 3;', '}'));
});

test('a comment continued under a trailing comment follows it', async () => {
  const r = await fmt(body('a = 1;     // first part', '           // second part', 'long_name = 2;', '// own line'), { formatPatterns: ['=', '//'] });
  assert.deepEqual(inner(r.text), ['a         = 1; // first part', '               // second part', 'long_name = 2;', '// own line']);
});
