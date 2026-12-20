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

/* Tests of the core formatter (src/format/formatter.ts): layout, spacing, untouched regions and the token check. */

import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { formatText } from '../../src/format/formatter';
import { DEFAULT_OPTIONS } from '../../src/format/options';
import { getParser } from '../walker/helpers';
import { fmt } from './helpers';

const lines = (...l: string[]): string => l.join('\n') + '\n';

test('Google braces, one statement per line, indent', async () => {
  const r = await fmt(lines('component c', '{', 'int a; int b;', 'action a1 {', 'exec body {', 'a = 1;', '}', '}', '}'));
  assert.equal(r.text, lines(
    'component c {',
    '    int a;',
    '    int b;',
    '    action a1 {',
    '        exec body {',
    '            a = 1;',
    '        }',
    '    }',
    '}'));
});

test('else joins the closing brace; tabspaces is used', async () => {
  const r = await fmt(lines('function void f(int x) {', 'if (x>1) {', 'x=2;', '}', 'else {', 'x=3;', '}', '}'), { tabspaces: 2 });
  assert.equal(r.text, lines(
    'function void f(int x) {',
    '  if (x > 1) {',
    '    x = 2;',
    '  } else {',
    '    x = 3;',
    '  }',
    '}'));
});

test('strings and triple-quoted target code are untouched', async () => {
  const src = lines(
    'component c {',
    '  exec body C = """',
    '      if (a){b;c;}  int  x,y;',
    '        // kept',
    '  """;',
    '  function void f() { message(NONE, "a,b;{c}"); }',
    '}');
  const r = await fmt(src);
  assert.ok(r.text.includes('"""\n      if (a){b;c;}  int  x,y;\n        // kept\n  """'), r.text);
  assert.ok(r.text.includes('message(NONE, "a,b;{c}");'), r.text);
});

test('keeps error lines exactly as written', async () => {
  const src = lines('component c {', '  int   a ;', '  rand   int  = ;', '    int b;', '}');
  const r = await fmt(src);
  assert.equal(r.refused, undefined);
  const out = r.text.split('\n');
  assert.ok(out.includes('  rand   int  = ;'), r.text);
  assert.ok(out.includes('    int a;'), r.text);
});

test('brace after comment is not pulled onto the comment line', async () => {
  const r = await fmt(lines('component c // note', '{', '}'));
  assert.equal(r.text, lines('component c // note', '{', '}'));
});

test('spacing: calls, keywords, templates, unary, ranges, never merging tokens', async () => {
  const r = await fmt(lines(
    'component c {',
    'list<int> l;',
    'bit[4] in [1..3] v;',
    'function int f(int a,int b) {',
    'int x=f(1,2)<=3?a:-b;',
    'x = a - -b;',
    'foreach(l[i]) { x+=l[i]; }',
    'return x;',
    '}',
    '}'));
  assert.equal(r.refused, undefined);
  assert.equal(r.text, lines(
    'component c {',
    '    list<int> l;',
    '    bit[4] in [1..3] v;',
    '    function int f(int a, int b) {',
    '        int x = f(1, 2) <= 3 ? a : -b;',
    '        x = a - -b;',
    '        foreach (l[i]) {',
    '            x += l[i];',
    '        }',
    '        return x;',
    '    }',
    '}'));
});

test('continuation lines: call arguments one indent past the name, others two levels', async () => {
  const r = await fmt(lines('component c {', 'function void f() {', 'result = compute(alpha,', 'beta);', 'int y = alpha +', 'beta;', '}', '}'));
  assert.equal(r.text, lines(
    'component c {',
    '    function void f() {',
    '        result = compute(alpha,',
    '                     beta);',
    '        int y = alpha +',
    '                beta;',
    '    }',
    '}'));
});

test('keeps CRLF and every blank line, between comments too', async () => {
  const r = await fmt('component c {\r\n\r\n\r\n\r\n\r\nint a;\r\n// x\r\n\r\n\r\n\r\n// y\r\n}\r\n');
  assert.equal(r.text, 'component c {\r\n\r\n\r\n\r\n\r\n    int a;\r\n    // x\r\n\r\n\r\n\r\n    // y\r\n}\r\n');
});

test('keeps blank lines at the start and end of the file', async () => {
  assert.equal((await fmt('\n\ncomponent c {}\n\n\n')).text, '\n\ncomponent c {}\n\n\n');
});

test('the name after an inline covergroup stays on its closing brace line', async () => {
  const src = lines('struct s {', '    rand bit[4] a;', '    covergroup {', '        coverpoint a;', '    } cs23;', '}');
  assert.equal((await fmt(src)).text, src);
});

test('refuses when the result would parse to other tokens', async () => {
  const p = await getParser();
  let calls = 0;
  const r = formatText('component c { }\n', t => p.parse(calls++ ? t + ' int' : t), DEFAULT_OPTIONS);
  assert.equal(r.changed, false);
  assert.equal(r.text, 'component c { }\n');
  assert.match(r.refused ?? '', /would change/);
});

test('a template declaration keeps the space before <', async () => {
  const r = await fmt(lines('struct s <type T = my_t> { list<T> l; }', 'struct t<type T> { }'));
  assert.equal(r.text, lines('struct s <type T = my_t> {', '    list<T> l;', '}', 'struct t<type T> { }'));
});

test('formatting is idempotent', async () => {
  const src = lines('package p {', 'enum e {A, B,', 'C};', 'struct s { rand int a; constraint a < 3 ; }', '}');
  const once = (await fmt(src)).text;
  assert.equal((await fmt(once)).text, once);
});

test('a one-line inline with-constraint stays on one line', async () => {
  const src = lines('action a {', '    activity {', '        do b with { x == 1; };', '        do b with {', 'x == 2; y == 3; };', '    }', '}');
  assert.equal((await fmt(src)).text, lines(
    'action a {', '    activity {', '        do b with { x == 1; };', '        do b with {', '            x == 2;', '            y == 3;', '        };', '    }', '}'));
});
