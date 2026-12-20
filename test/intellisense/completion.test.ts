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
 * Tests of completion (src/intellisense/completion.ts): typed completion at
 * argument, assignment, comparison, condition and `.` positions (design 12),
 * enum items narrowed by domains, aggregate literals, `a.b` paths, members of
 * user types and built-in methods, `::` members, designators, keywords by
 * context, and the places where nothing is offered. Fixtures are original.
 */

import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { labels, setup } from './harness';

const MODEL = `
enum mode_e { IDLE, RUN, STOP }
extend enum mode_e { PAUSE }
struct cfg_s { rand bit[8] lanes; rand mode_e mode; string tag; list<int> ids; map<string, bit[4]> regs; }
function void send(bit[8] w, mode_e m);
function bit[8] width_of(cfg_s c);
import function void fill(output int dst, inout int acc, int src);
const int LIMIT = 8;
component top_c {
  cfg_s cfg;
  action go_a {
    rand mode_e in [IDLE, RUN] m;
    rand bit[8] n;
    rand bit[4] small;
    rand int wide;
    rand bool on;
    rand string label_s;
    exec post_solve {
      BODY
    }
  }
}
`;

const at = (body: string) => MODEL.replace('BODY', body);

test('arguments: the parameter type decides; enum items first; what does not convert is left out', async () => {
  const got = await labels(at('send(n, ‸);'));
  assert.deepEqual(got.slice(0, 5), ['IDLE', 'RUN', 'STOP', 'PAUSE', 'm']); // extension items too (7.5)
  assert.ok(got.includes('cfg.mode') && got.includes('comp.cfg.mode'), got.join(' '));
  for (const no of ['n', 'small', 'wide', 'on', 'label_s', 'width_of', 'LIMIT']) assert.ok(!got.includes(no), `${no} offered: ${got.join(' ')}`);
});

test('arguments: an output or inout parameter takes only what can be written', async () => {
  const got = await labels(at('fill(‸'));
  assert.deepEqual(got.slice(0, 2), ['wide', 'n']); // exact int first, then what converts
  for (const no of ['LIMIT', 'width_of', 'IDLE', 'this', 'comp', 'cfg.lanes']) assert.ok(!got.includes(no), `${no} offered: ${got.join(' ')}`);
});

test('assignments and initializers: exact types first, then what converts, then narrowing; others left out', async () => {
  const got = await labels(at('bit[8] x = ‸;'));
  const i = (l: string) => got.indexOf(l);
  assert.ok(i('n') >= 0 && i('small') >= 0 && i('wide') >= 0, got.join(' '));
  assert.ok(i('n') < i('small') && i('small') < i('wide'), got.join(' ')); // exact, converts, narrows
  assert.ok(i('width_of') >= 0 && i('LIMIT') >= 0);
  for (const no of ['m', 'on', 'label_s', 'send', 'x']) assert.ok(!got.includes(no), `${no} offered: ${got.join(' ')}`);
});

test('conditions and logical operators expect bool: true and false first, then bool values; no calls', async () => {
  for (const body of ['if (‸) { }', 'if (on && ‸) { }', 'repeat { } while (‸);']) {
    const got = await labels(at(body));
    assert.deepEqual(got.slice(0, 3), ['true', 'false', 'on'], body + ': ' + got.join(' '));
    assert.ok(!got.includes('n') && !got.includes('label_s'), body + ': ' + got.join(' '));
  }
});

test('comparisons and in sets: the other side decides, narrowed by its domain', async () => {
  assert.deepEqual((await labels(at('bool b = m == ‸;'))).slice(0, 3), ['IDLE', 'RUN', 'm']); // m is declared in [IDLE, RUN]
  assert.deepEqual((await labels(at('bool b = m in [‸];'))).slice(0, 3), ['IDLE', 'RUN', 'm']);
  assert.deepEqual((await labels(at('bool b = cfg.mode == ‸;'))).slice(0, 4), ['IDLE', 'RUN', 'STOP', 'PAUSE']);
  const num = await labels(at('bool b = small < ‸;'));
  assert.equal(num[0], 'small');
  assert.ok(!num.includes('label_s') && !num.includes('m'), num.join(' '));
});

test('match choices and return statements expect the subject and the return type', async () => {
  assert.deepEqual((await labels(at('match (cfg.mode) { [‸]: { } }'))).slice(0, 4), ['IDLE', 'RUN', 'STOP', 'PAUSE']);
  const ret = await labels('enum e_e { A, B }\nfunction e_e pick(int i) {\n  return ‸;\n}\n');
  assert.deepEqual(ret, ['A', 'B', 'pick']);
});

test('qualified enum items: E:: lists the items, extensions included, narrowed by the domain', async () => {
  assert.deepEqual(await labels(at('m = mode_e::‸;')), ['IDLE', 'RUN']);
  assert.deepEqual(await labels(at('cfg.mode = mode_e::‸;')), ['IDLE', 'RUN', 'STOP', 'PAUSE']);
});

test('struct values and an aggregate literal snippet with the field names', async () => {
  const s = await setup(at('cfg_s c = ‸;'));
  const items = s.engine.complete(s.file, s.offset).items;
  assert.deepEqual(items.slice(0, 3).map((i) => i.label), ['cfg', '{.lanes, .mode, .tag, .ids, .regs}', 'comp.cfg']);
  const lit = items[1]!;
  assert.equal(lit.insertText, '{.lanes = ${1}, .mode = ${2}, .tag = ${3}, .ids = ${4}, .regs = ${5}}');
  assert.equal(lit.insertTextFormat, 2);
});

test('fields reachable through values in scope, as a.b paths ranked below direct values', async () => {
  const got = await labels(at('bit[8] x = ‸;'));
  assert.ok(got.indexOf('cfg.lanes') > got.indexOf('wide'), got.join(' '));
  assert.ok(got.includes('comp.cfg.lanes'));
  assert.ok(!got.some((l) => l.includes('ids')), 'collections are not walked: ' + got.join(' '));
  const deep = await labels(`
struct leaf_s { int v; }
struct mid_s { leaf_s leaf; }
struct top_s { mid_s mid; }
struct deep_s { top_s t; }
struct use_s {
  deep_s d;
  exec post_solve { int x = ‸; }
}
`);
  assert.ok(deep.includes('d.t.mid.leaf.v') === false, 'four steps is past the limit');
  const three = await labels(`
struct leaf_s { int v; }
struct mid_s { leaf_s leaf; }
struct top_s { mid_s mid; }
struct use_s {
  top_s t;
  exec post_solve { int x = ‸; }
}
`);
  assert.ok(three.includes('t.mid.leaf.v'), three.join(' '));
});

test('after a dot: fields of the type, its extensions and supertypes; methods of components', async () => {
  const got = await labels(`
struct base_s { int b; }
struct der_s : base_s { int d; }
extend struct der_s { int e; }
component worker_c { function int busy(); int load; }
component top_c {
  worker_c w;
  der_s x;
  exec init_up { int k = x.‸; }
}
`);
  assert.deepEqual(got, ['d', 'e', 'b']);
  const comp = await labels(`
component worker_c { function int busy(); int load; action a { } }
component top_c {
  worker_c w;
  exec init_up { w.‸ }
}
`);
  assert.ok(comp.includes('busy') && comp.includes('load') && !comp.includes('a'), comp.join(' '));
});

test('after a dot: built-in methods of strings and collections, with element types', async () => {
  const s = await setup(at('cfg.tag.‸'));
  const str = s.engine.complete(s.file, s.offset).items;
  assert.deepEqual(str.map((i) => i.label).sort(), ['chars', 'find', 'find_all', 'find_last', 'lower', 'size', 'split', 'upper']);
  const find = str.find((i) => i.label === 'find')!;
  assert.equal(find.detail, 'find(string sub_str, int first_pos = 0): int');
  assert.equal(find.insertText, 'find(${1:sub_str})'); // the defaulted parameter is left out
  const map = await setup(at('cfg.regs.‸'));
  const keys = map.engine.complete(map.file, map.offset).items.find((i) => i.label === 'keys')!;
  assert.equal(keys.detail, 'keys(): set<string>');
  const typed = await labels(at('bit[4] v = cfg.ids.‸;'));
  assert.ok(!typed.includes('clear') && !typed.includes('to_set'), 'void and set results do not fit bit[4]: ' + typed.join(' '));
  assert.ok(typed.includes('size') && typed.includes('pop_front'), typed.join(' '));
  assert.deepEqual(await labels(at('n.‸')), []); // scalars have no members
});

test('after a literal or a parenthesized object', async () => {
  assert.ok((await labels(at('int k = "a,b".split(",").‸;'))).includes('size'));
});

test('after ::, members of a package or of a component type', async () => {
  const got = await labels(`
package util_p {
  struct pair_s { int a; }
  function int twice(int x);
  const int K = 2;
}
struct use_s {
  exec post_solve { int v = util_p::‸; }
}
`);
  assert.deepEqual(got, ['twice', 'K', 'pair_s']);
  const types = await labels(`
package util_p { struct pair_s { int a; } function int twice(int x); }
struct use_s { util_p::‸ p; }
`);
  assert.deepEqual(types, ['pair_s']);
});

test('field designators: aggregate literals and traversal initializers, without the fields already given', async () => {
  const model = `
struct pt_s { int x; int y; static const int Z = 1; }
component c {
  action leaf_a { rand int words; rand bool fast; }
  action top_a {
    activity { BODY }
    exec post_solve { pt_s p; EXEC }
  }
}
`;
  assert.deepEqual(await labels(model.replace('BODY', '').replace('EXEC', 'p = {.‸};')), ['x', 'y']);
  assert.deepEqual(await labels(model.replace('BODY', '').replace('EXEC', 'p = {.x = 1, .‸};')), ['y']);
  assert.deepEqual(await labels(model.replace('BODY', 'do leaf_a {.‸};').replace('EXEC', '')), ['words', 'fast']);
});

test('traversals: action types after do; the traversed action fields first in its with block (13.1.4)', async () => {
  const model = `
component c {
  action leaf_a { rand int words; }
  action top_a {
    leaf_a h;
    rand int total;
    activity { BODY }
  }
}
`;
  assert.deepEqual((await labels(model.replace('BODY', 'do ‸'))).slice(0, 2), ['leaf_a', 'top_a']);
  assert.equal((await labels(model.replace('BODY', 'do leaf_a with { ‸ };')))[0], 'words');
  assert.equal((await labels(model.replace('BODY', 'h with { ‸ };')))[0], 'words');
});

test('template value arguments: constants of the parameter type (10.4.1 c)', async () => {
  const model = `
enum mode_e { IDLE, RUN }
const int WIDTH = 8;
struct holder_s <mode_e M = IDLE, int W = 4, type T = holder_s> { }
struct use_s {
  rand mode_e m;
  rand int n;
  ARG
}
`;
  assert.deepEqual(await labels(model.replace('ARG', 'holder_s<‸> h;')), ['IDLE', 'RUN']);
  assert.deepEqual(await labels(model.replace('ARG', 'holder_s<RUN, ‸> h;')), ['WIDTH']);
});

test('keywords by context, and types where a declaration can start', async () => {
  const comp = await labels('component c {\n  ‸\n}\n');
  for (const k of ['action', 'pool', 'bind', 'exec', 'function', 'int']) assert.ok(comp.includes(k), `${k}: ${comp.join(' ')}`);
  for (const k of ['rand', 'do', 'input', 'if']) assert.ok(!comp.includes(k), `${k} offered in a component`);
  const act = await labels('component c { action a {\n  ‸\n} }\n');
  for (const k of ['rand', 'input', 'output', 'lock', 'share', 'activity', 'constraint']) assert.ok(act.includes(k), `${k}: ${act.join(' ')}`);
  const exec = await labels('struct s { int v; exec post_solve {\n  ‸\n} }\n');
  for (const k of ['if', 'foreach', 'repeat', 'while', 'return', 'randomize', 'int', 'v']) assert.ok(exec.includes(k), `${k}: ${exec.join(' ')}`);
  assert.ok(!exec.includes('do') && !exec.includes('rand'));
  const act2 = await labels('component c { action leaf_a { } action a { activity {\n  ‸\n} } }\n');
  for (const k of ['do', 'parallel', 'schedule', 'sequence', 'select', 'replicate']) assert.ok(act2.includes(k), `${k}: ${act2.join(' ')}`);
  const cons = await labels('struct s { rand int v; constraint {\n  ‸\n} }\n');
  for (const k of ['soft', 'unique', 'foreach', 'if', 'default', 'v']) assert.ok(cons.includes(k), `${k}: ${cons.join(' ')}`);
  const file = await labels('‸\n');
  for (const k of ['package', 'component', 'struct', 'enum', 'import', 'extend']) assert.ok(file.includes(k), `${k}: ${file.join(' ')}`);
});

test('nothing in comments, strings and numbers, or at the name of a declaration', async () => {
  assert.deepEqual(await labels(at('// a comment ‸')), []);
  assert.deepEqual(await labels(at('/* block ‸ */')), []);
  assert.deepEqual(await labels(at('label_s = "text ‸";')), []);
  assert.deepEqual(await labels(at('wide = 12‸;')), []);
  assert.deepEqual(await labels(at('int fresh_name‸;')), []);
});

test('the prefix typed so far filters, and items replace the whole word', async () => {
  const s = await setup(at('bit[8] x = wi‸de;'));
  const items = s.engine.complete(s.file, s.offset).items;
  assert.deepEqual(items.map((i) => i.label).slice(0, 2), ['width_of', 'wide']);
  const text = s.texts.get('test.pss')!;
  assert.equal(text.slice(items[0]!.replace.start, items[0]!.replace.end), 'wide');
});

test('a request leaves the index and the typer as they were', async () => {
  const s = await setup(at('send(n, ‸);'));
  const before = s.index.file(s.file)!.summary;
  const generation = s.index.generation;
  const tree = s.typer.treeOf(s.file);
  s.engine.complete(s.file, s.offset);
  s.engine.signatureHelp(s.file, s.offset);
  assert.equal(s.index.file(s.file)!.summary, before);
  assert.equal(s.index.generation, generation);
  assert.equal(s.typer.treeOf(s.file), tree);
});

test('members where a type is expected: fits first, then structs and collections that lead to one; others left out', async () => {
  const got = await labels(`
struct sub_s { int deep; }
struct other_s { string name; }
struct cfg_s { int depth; bool en; string tag; sub_s sub; other_s other; list<string> names; }
component pss_top {
  cfg_s cfg;
  action a { rand int n; exec post_solve { n = comp.cfg.‸; } }
}
`);
  assert.deepEqual(got, ['depth', 'sub', 'names']);
});

test('hinted values first: @default, @range bounds (inside open bounds), @min and @max of the target', async () => {
  const lib = `
/**
 * Sets up.
 * @param len beats @range 1..16 @default 4
 * @param ch channel @min 0 @max 7
 */
function void setup_f(int len, int ch);
`;
  const field = '/** Depth. @range [0..32) */\n    rand int depth;';
  assert.deepEqual((await labels({ 'lib.pss': lib, 'use.pss': `struct s { exec post_solve { setup_f(‸); } }\n` })).slice(0, 3), ['4', '1', '16']);
  assert.deepEqual((await labels({ 'lib.pss': lib, 'use.pss': `struct s { exec post_solve { setup_f(1, ‸); } }\n` })).slice(0, 2), ['0', '7']);
  assert.deepEqual((await labels(`struct s {\n    ${field}\n    constraint { depth == ‸; }\n}\n`)).slice(0, 2), ['0', '31']);
  assert.deepEqual((await labels(`struct s {\n    ${field}\n    exec post_solve { depth = ‸; }\n}\n`)).slice(0, 2), ['0', '31']);
  // Without hints nothing is added.
  assert.ok(!(await labels(`struct s { rand int d; constraint { d == ‸; } }\n`)).some((l) => /^\d+$/.test(l)));
});

// ---------------------------------------------------------------- contexts from the first editor trial

const PLAT = `
package p_pkg {
  function bit[8] p_fn(bit[8] v);
  static const int P_MAX = 4;
  struct p_s { int x; }
  component p_c {
    bit[8] cfg;
    action p_a { }
  }
}
buffer mem_b { rand bit[16] words; }
resource chan_r { }
typedef mem_b alias_b;
typedef int my_int;
component sub_c {
  action use_a { input mem_b src; }
}
component pss_top {
  pool mem_b bufs;
  sub_c sub;
  BODY
  action fill_a {
    output mem_b out;
    lock chan_r ch;
    rand bool on;
    exec body {
      EXEC
    }
  }
  action copy_a { input mem_b src; output mem_b dst; }
}
`;
const plat = (body: string, exec = '') => PLAT.replace('BODY', body).replace('EXEC', exec);

test('import: the packages, then their members', async () => {
  const pk = await labels({ 'a.pss': 'import ‸;\n', 'b.pss': PLAT.replace('BODY', '').replace('EXEC', '') }, { core: true });
  for (const p of ['p_pkg', 'std_pkg', 'addr_reg_pkg']) assert.ok(pk.includes(p), pk.join(' '));
  const m = await labels({ 'a.pss': 'import p_pkg::‸\n', 'b.pss': plat('') }, { core: true });
  for (const x of ['p_fn', 'P_MAX', 'p_s', 'p_c']) assert.ok(m.includes(x), m.join(' '));
});

test('p:: and p::c:: at a statement start: functions, constants and fields as well as types', async () => {
  const got = await labels(plat('', 'p_pkg::‸'));
  for (const x of ['p_fn', 'P_MAX', 'p_s', 'p_c']) assert.ok(got.includes(x), got.join(' '));
  const c = await labels(plat('', 'p_pkg::p_c::‸'));
  for (const x of ['cfg', 'p_a']) assert.ok(c.includes(x), c.join(' '));
});

test('bind: pools after the keyword; then *, a list, instances and the matching action fields', async () => {
  const head = await labels(plat('bind ‸'));
  assert.deepEqual(head, ['bufs']);
  const tail = await labels(plat('bind bufs ‸;'));
  for (const x of ['*', '{ }', 'sub', 'fill_a.out', 'copy_a.src', 'copy_a.dst']) assert.ok(tail.includes(x), tail.join(' '));
  assert.ok(!tail.includes('fill_a.ch'), 'a resource field does not bind a buffer pool: ' + tail.join(' '));
});

test('pool, input/output and lock offer only the kinds of type they take (through typedefs), and packages that have one', async () => {
  const pool = await labels(plat('pool ‸'));
  for (const x of ['mem_b', 'chan_r', 'alias_b']) assert.ok(pool.includes(x), pool.join(' '));
  for (const x of ['my_int', 'p_s', 'p_pkg', 'sub_c']) assert.ok(!pool.includes(x), `${x}: ${pool.join(' ')}`);
  const out = await labels(plat('action x_a { output ‸; }'), { core: true });
  assert.deepEqual(out.filter((x) => !x.endsWith('_pkg') || x === 'p_pkg').sort(), ['alias_b', 'mem_b']);
  const lock = await labels(plat('action x_a { lock ‸; }'));
  assert.deepEqual(lock, ['chan_r']);
});

test('a call that is a whole statement ends with a semicolon; a call in an expression does not', async () => {
  const s = await setup(plat('function void go(int n) { }', 'g‸'));
  const item = s.engine.complete(s.file, s.offset).items.find((i) => i.label === 'go')!;
  assert.equal(item.insertText, 'go(${1:n});$0');
  const e = await setup(plat('function int twice(int n) { return n; }', 'int v = tw‸'));
  assert.equal(e.engine.complete(e.file, e.offset).items.find((i) => i.label === 'twice')!.insertText, 'twice(${1:n})$0');
});

test('doc comments: commands after @, names after @param (a function\'s parameters, a type\'s fields)', async () => {
  const cmds = await labels('/**\n * Fill.\n * @‸\n */\nfunction void f(int a, int b);\n');
  for (const x of ['brief', 'param', 'return', 'range', 'default']) assert.ok(cmds.includes(x), cmds.join(' '));
  assert.deepEqual(await labels('/**\n * Fill.\n * @param a first\n * @param ‸\n */\nfunction void f(int a, int b);\n'), ['b']);
  assert.deepEqual(await labels('/**\n * A buffer.\n * @param ‸\n */\nbuffer mem_b { rand bit[16] words; bit[8] seed; }\n'), ['words', 'seed']);
  assert.deepEqual(await labels('/**\n * Just prose ‸\n */\nfunction void f(int a);\n'), []);
});

test('completion items name their declaration, and resolve to its hover text', async () => {
  const s = await setup(plat('', 'o‸'));
  const item = s.engine.complete(s.file, s.offset).items.find((i) => i.label === 'out')!;
  assert.ok(item.data);
  const doc = s.engine.completionDoc(item.data!)!;
  assert.match(doc, /output mem_b out/);
  assert.match(doc, /in action fill_a/);
});

test('calls fit the exec: no solve functions in target execs, no target functions in solve execs', async () => {
  const src = (kind: string) => `
solve function string sfmt(string f);
target function string tread(int a);
function string any_s(int a);
component c { action a { exec ${kind} { string s; s = ‸; } } }
`;
  const body = await labels(src('body'));
  assert.ok(body.includes('tread') && body.includes('any_s') && !body.includes('sfmt'), body.join(' '));
  const post = await labels(src('post_solve'));
  assert.ok(post.includes('sfmt') && post.includes('any_s') && !post.includes('tread'), post.join(' '));
  const core = await labels(src('body').replace('s = ‸;', 'message(HIGH, ‸);'), { core: true });
  assert.ok(!core.includes('format') && !core.includes('file_read'), core.join(' '));
});

test('a constraint item starts after `constraint`, `->` and an `if (...)` head: random fields first, constraint keywords, any type', async () => {
  const at = (c: string) => labels(`component pss_top { action a {\n  int plain;\n  rand int in [1..10] myrand;\n  ${c}\n  exec body { }\n} }`);
  for (const c of ['constraint ‸', 'constraint ‸;', 'constraint m‸', 'constraint if (plain > 1) ‸', 'constraint plain > 1 -> ‸', 'constraint { if (plain > 1) ‸ }', 'constraint { foreach (plain) ‸ }']) {
    const l = await at(c);
    assert.equal(l[0], 'myrand', c);
    if (!c.includes('m‸')) {
      assert.ok(l.includes('plain') && l.includes('if') && l.includes('unique') && !l.includes('true'), `${c}: ${l.join(' ')}`);
    }
  }
  // `dynamic constraint _` is a name; so is `constraint` after a member access
  assert.deepEqual(await at('dynamic constraint ‸'), []);
});
