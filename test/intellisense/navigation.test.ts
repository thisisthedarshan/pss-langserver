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
 * Tests of go to definition and find references (src/intellisense/navigation.ts).
 * Each location is shown as `file:text`, the text it covers, so a test reads
 * as what an editor would highlight.
 */

import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Location } from '../../src/index/queries';
import { setup, type Setup } from './harness';

function shown(s: Setup, locs: Location[]): string[] {
  const name = new Map([...s.ids].map(([p, id]) => [id, p]));
  return locs.map((l) => {
    const p = name.get(l.file)!;
    const text = s.texts.get(p)!;
    const line = text.slice(0, l.start).split('\n').length;
    return `${p}:${line}:${text.slice(l.start, l.end)}`;
  });
}

async function definition(files: Record<string, string>): Promise<string[]> {
  const s = await setup(files);
  return shown(s, s.engine.definition(s.file, s.offset));
}

async function references(files: Record<string, string>, includeDeclaration = true): Promise<string[]> {
  const s = await setup(files);
  return shown(s, s.engine.references(s.file, s.offset, includeDeclaration));
}

test('definition: a type, a field through a chain, and an enum item, across files', async () => {
  const lib = 'enum mode_e { OFF, ON }\nstruct cfg_s { rand mode_e m; }\n';
  assert.deepEqual(await definition({ 'lib.pss': lib, 'use.pss': `struct u_s { cfg_‸s c; }\n` }), ['lib.pss:2:cfg_s']);
  assert.deepEqual(await definition({ 'lib.pss': lib, 'use.pss': `struct u_s { cfg_s c; constraint { c.‸m == mode_e::ON; } }\n` }), ['lib.pss:2:m']);
  assert.deepEqual(await definition({ 'lib.pss': lib, 'use.pss': `struct u_s { cfg_s c; constraint { c.m == mode_e::O‸N; } }\n` }), ['lib.pss:1:ON']);
});

test('definition: a declaration names itself; a package has every package statement; built-ins have none', async () => {
  assert.deepEqual(await definition({ 'a.pss': 'struct a‸_s { }\n' }), ['a.pss:1:a_s']);
  const pkg = await definition({ 'p1.pss': 'package io_p { struct x_s { } }\n', 'p2.pss': 'package io_p { struct y_s { } }\n', 'use.pss': 'import io_‸p::*;\n' });
  assert.deepEqual(pkg.sort(), ['p1.pss:1:io_p', 'p2.pss:1:io_p']);
  assert.deepEqual(await definition({ 'c.pss': 'component c_c { int k; action a_a { exec post_solve { int x = co‸mp.k; } } }\n' }), []);
  assert.deepEqual(await definition({ 'c.pss': 'struct s { int x = unknown_‸v; }\n' }), []);
});

test('references: every use across files, writes included, the declaration first only when asked', async () => {
  const files = {
    'lib.pss': 'struct cfg_s { rand int n; }\n',
    'a.pss': 'struct a_s { cfg_s c; constraint { c.n < 4; } }\n',
    'b.pss': `struct b_s { cfg_s c; exec post_solve { c.n‸ = 2; c.n += 1; } }\n`,
  };
  assert.deepEqual(await references(files), ['lib.pss:1:n', 'a.pss:1:n', 'b.pss:1:n', 'b.pss:1:n']);
  assert.deepEqual(await references(files, false), ['a.pss:1:n', 'b.pss:1:n', 'b.pss:1:n']);
});

test('references: a type through extends, inheritance and template arguments; a field of the same name elsewhere is not one', async () => {
  const got = await references({
    'lib.pss': 'struct base_s‸ { int n; }\nstruct other_s { int base_s_like; }\n',
    'use.pss': 'struct d_s : base_s { }\nextend struct base_s { int m; }\nstruct box_s<type T = base_s> { }\nstruct q_s { box_s<base_s> b; int n; }\n',
  });
  assert.deepEqual(got, ['lib.pss:1:base_s', 'use.pss:1:base_s', 'use.pss:2:base_s', 'use.pss:3:base_s', 'use.pss:4:base_s']);
});

test('references: a parameter includes its names in the doc comment', async () => {
  const got = await references({ 'f.pss': '/** Scales @p v.\n * @param v the value */\nfunction int scale_f(int v‸) { return v * 2; }\n' });
  assert.deepEqual(got, ['f.pss:3:v', 'f.pss:3:v', 'f.pss:1:v', 'f.pss:2:v']);
});

test('references: a package from imports and qualified names', async () => {
  const got = await references({
    'p.pss': 'package io_p { struct x_s { } }\n',
    'use.pss': `import io_p::*;\nstruct u_s { io_‸p::x_s a; }\n`,
  });
  assert.deepEqual(got.sort(), ['p.pss:1:io_p', 'use.pss:1:io_p', 'use.pss:2:io_p']);
});

test('doc templates: @brief, @tparam, @param and @return in the form the doc reader parses; nothing for a line without a declaration', async () => {
  const { parseDocComment } = await import('../../src/walker/doxygen');
  const s = await setup({ 't.pss': 'struct box_s<type T, int N = 2> {\n  rand int n;\n}\nfunction int add_f(int a, int b);\nfunction void note_f();\n\n' });
  const f = s.ids.get('t.pss')!;
  const box = s.engine.docTemplate(f, 0);
  assert.equal(box.keyword, 'box_s');
  assert.equal(box.content, '/**\n * @brief box_s\n * @tparam T\n * @tparam N\n */');
  assert.deepEqual(s.engine.docTemplate(f, 1), { keyword: 'n', content: '/** @brief n */' });
  const add = s.engine.docTemplate(f, 3);
  assert.equal(add.content, '/**\n * @brief add_f\n * @param a\n * @param b\n * @return\n */');
  assert.deepEqual(parseDocComment(add.content).params.map((p) => p.name), ['a', 'b']);
  assert.equal(s.engine.docTemplate(f, 4).content, '/** @brief note_f */');
  assert.deepEqual(s.engine.docTemplate(f, 5), { keyword: '', content: '' });
  assert.deepEqual(s.engine.docTemplate(f, 99), { keyword: '', content: '' });
});

test('type definition: the type of a field, a handle, a parameter and a call; a type is its own', async () => {
  const lib = 'struct cfg_s { int k; }\ncomponent top_c { cfg_s c; action a_a { } function cfg_s get(cfg_s p); }\n';
  const typeDef = async (use: string) => {
    const s = await setup({ 'lib.pss': lib, 'use.pss': use });
    return shown(s, s.engine.typeDefinition(s.file, s.offset));
  };
  assert.deepEqual(await typeDef('extend component top_c { exec init_up { c‸.k = 1; } }\n'), ['lib.pss:1:cfg_s']);
  assert.deepEqual(await typeDef('extend component top_c { action b_a { a_a h‸1; } }\n'), ['lib.pss:2:a_a']);
  assert.deepEqual(await typeDef('extend component top_c { exec init_up { int x = ge‸t(c).k; } }\n'), ['lib.pss:1:cfg_s']);
  assert.deepEqual(await typeDef('struct u_s { cfg‸_s v; }\n'), ['lib.pss:1:cfg_s']);
  assert.deepEqual(await typeDef('struct u_s { int v‸; }\n'), []);
});

test('implementation: the extensions of a type and the types derived from it', async () => {
  const s = await setup({
    'lib.pss': 'struct base‸_s { }\n',
    'ext.pss': 'extend struct base_s { int more; }\n',
    'sub.pss': 'struct sub_s : base_s { }\nstruct other_s { }\n',
  });
  assert.deepEqual(shown(s, s.engine.implementation(s.file, s.offset)).sort(), ['ext.pss:1:base_s', 'sub.pss:1:sub_s']);
});
