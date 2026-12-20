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
 * Tests of the type model (src/index/types.ts) and the expression typer
 * (src/index/typer.ts). Sources carry markers right after an expression:
 *
 *   a + b /*:bit[32]*\/      the outermost expression ending there has this type
 *   a + b /*<int*\/          the innermost one (`b`) is expected to have this type
 *                            (`-`: no expected type)
 *
 * Fixtures are written for these tests; the LRM sections they follow are named
 * in the test titles.
 */

import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { typed } from './harness';
import { BOOL, INT, STRING, builtinMethod, builtinMethods, conversion, fits, literalType, typeName, type Ty } from '../../src/index/types';
import { lineCol } from '../../src/walker/summary';
import type { Node } from '../../src/walker/parser';

const EXPR = new Set([
  'binary_expression', 'unary_expression', 'ref_path', 'function_call', 'conditional_expression', 'cast_expression',
  'integer_number', 'based_number', 'floating_point_number', 'string_literal', 'bool_literal', 'in_expression',
  'paren_expression', 'struct_literal', 'value_list_literal', 'map_literal', 'null_ref',
]);

/** The outermost (or innermost) expression ending at the last non-space character before `offset`. */
function exprBefore(root: Node, text: string, offset: number, innermost: boolean): Node | undefined {
  let end = offset;
  while (end > 0 && /\s/.test(text[end - 1]!)) end--;
  let n: Node | null = root.descendantForIndex(end - 1, end - 1);
  let best: Node | undefined;
  for (; n; n = n.parent) {
    if (n.endIndex !== end) break;
    if (EXPR.has(n.type)) {
      best = n;
      if (innermost) break;
    }
  }
  return best;
}

async function expectTypes(files: Record<string, string>, opts: { core?: boolean } = {}): Promise<void> {
  const { p, typer, trees } = await typed(files, opts);
  const name = (d: { file: number; row: number }) => p.resolver.decl(d).name;
  const bad: string[] = [];
  let count = 0;
  for (const [path, text] of p.texts) {
    const file = p.ids.get(path)!;
    const s = p.index.file(file)!.summary;
    for (const m of text.matchAll(/\/\*([:<])([^*]*)\*\//g)) {
      count++;
      const lc = lineCol(s, m.index);
      const where = `${path}:${lc.line + 1}:${lc.character + 1}`;
      const e = exprBefore(trees.get(path)!.rootNode, text, m.index, m[1] === '<');
      if (!e) {
        bad.push(`${where}: no expression before the marker`);
        continue;
      }
      const t = m[1] === ':' ? typer.typeOf(file, e) : typer.expectedType(file, e);
      const got = t ? typeName(t, name) : '-';
      if (got !== m[2]) bad.push(`${where}: '${e.text}' ${m[1] === ':' ? 'has type' : 'expects'} ${got}, marked ${m[2]}`);
    }
  }
  if (!count) bad.push('no markers checked');
  assert.deepEqual(bad, [], '\n' + bad.join('\n'));
}

// ------------------------------------------------------------ the type model

const noSub = () => false;
const int = (bits: number, signed: boolean): Ty => ({ k: 'int', bits, signed });

test('Table 21: literal types and values', () => {
  const show = (x: string) => {
    const { ty, value } = literalType(x);
    return `${typeName(ty, () => '')}=${value}`;
  };
  assert.equal(show('5'), 'int=5');
  assert.equal(show('2147483648'), 'int[33]=2147483648'); // 2^31 needs 32 bits plus the sign
  assert.equal(show('0x10'), 'bit[32]=16');
  assert.equal(show('0x1_0000_0000'), 'bit[33]=4294967296');
  assert.equal(show("'h1_0000_0000"), 'bit[33]=4294967296');
  assert.equal(show('0b101'), 'bit[32]=5');
  assert.equal(show('017'), 'int=15'); // unsized octal is int
  assert.equal(show("'o17"), 'int=15');
  assert.equal(show("'d9"), 'int=9'); // unsized decimal is int
  assert.equal(show("8'hFF"), 'bit[8]=255');
  assert.equal(show("4'b1010"), 'bit[4]=10');
  assert.equal(show("8'sd5"), 'int[8]=5');
  assert.equal(show('1.5').startsWith('int'), true); // a float literal is not an integer literal: the typer gives float64
});

test('fits: whether a value fits an integer type', () => {
  assert.equal(fits(255n, int(8, false)), true);
  assert.equal(fits(256n, int(8, false)), false);
  assert.equal(fits(127n, int(8, true)), true);
  assert.equal(fits(128n, int(8, true)), false);
  assert.equal(fits(-128n, int(8, true)), true);
  assert.equal(fits(-1n, int(8, false)), false);
});

test('7.12: conversions between types', () => {
  const c = (t: Ty, s: Ty) => conversion(t, s, noSub);
  assert.equal(c(INT, int(8, false)), 'ok'); // numeric types are compatible (7.12 c)
  assert.equal(c(int(8, false), INT), 'narrowing');
  assert.equal(c(INT, { k: 'float', bits: 64 }), 'narrowing');
  assert.equal(c({ k: 'float', bits: 32 }, INT), 'ok');
  assert.equal(c(BOOL, INT), 'cast'); // numeric, bool and enum cross only by cast (7.12 a)
  assert.equal(c(INT, BOOL), 'cast');
  assert.equal(c(STRING, INT), 'none');
  assert.equal(c(INT, STRING), 'none');
  assert.equal(c({ k: 'chandle' }, { k: 'null' }), 'ok');
  assert.equal(c(INT, { k: 'null' }), 'none');
  assert.equal(c(INT, { k: 'void' }), 'none');
  assert.equal(c(INT, { k: 'unknown' }), 'ok'); // unknown never raises a problem
  const list = (e: Ty): Ty => ({ k: 'collection', kind: 'list', elem: e });
  assert.equal(c(list(INT), list(INT)), 'ok');
  assert.equal(c(list(INT), list(STRING)), 'none');
  assert.equal(c(list(INT), { k: 'collection', kind: 'set', elem: INT }), 'none');
  assert.equal(c(list(INT), { k: 'aggregate' }), 'ok');
  assert.equal(c(INT, { k: 'aggregate' }), 'none');
});

test('7.6.3 and 7.9: built-in methods of strings and collections, with element types substituted', () => {
  const name = (t: Ty) => typeName(t, () => 'E');
  const sig = (t: Ty, m: string) => {
    const b = builtinMethod(t, m);
    return b ? `${b.name}(${b.params.map((x) => name(x.type)).join(', ')}) -> ${name(b.returns)}` : 'none';
  };
  assert.deepEqual(builtinMethods(STRING).map((m) => m.name).sort(), ['chars', 'find', 'find_all', 'find_last', 'lower', 'size', 'split', 'upper']);
  assert.equal(sig(STRING, 'split'), 'split(string) -> list<string>');
  const list: Ty = { k: 'collection', kind: 'list', elem: int(8, false) };
  assert.deepEqual(builtinMethods(list).map((m) => m.name).sort(), ['clear', 'delete', 'insert', 'join', 'pop_back', 'pop_front', 'push_back', 'push_front', 'shuffle', 'size', 'str_from_chars', 'to_set'].sort());
  assert.equal(sig(list, 'pop_front'), 'pop_front() -> bit[8]');
  assert.equal(sig(list, 'push_back'), 'push_back(bit[8]) -> void');
  assert.equal(sig(list, 'to_set'), 'to_set() -> set<bit[8]>');
  const map: Ty = { k: 'collection', kind: 'map', key: STRING, elem: INT };
  assert.equal(sig(map, 'keys'), 'keys() -> set<string>');
  assert.equal(sig(map, 'values'), 'values() -> list<int>');
  assert.equal(sig(map, 'delete'), 'delete(string) -> int'); // returns the removed value
  const set: Ty = { k: 'collection', kind: 'set', elem: STRING };
  assert.deepEqual(builtinMethods(set).map((m) => m.name).sort(), ['clear', 'delete', 'insert', 'size', 'to_list']);
  const array: Ty = { k: 'collection', kind: 'array', elem: INT, size: 4 };
  assert.equal(sig(array, 'sum'), 'sum() -> int');
  assert.equal(sig(array, 'to_list'), 'to_list() -> list<int>');
  assert.equal(sig({ k: 'collection', kind: 'array', elem: int(8, false), size: 2 }, 'sum'), 'sum() -> int'); // Table 8
  assert.equal(sig({ k: 'collection', kind: 'array', elem: { k: 'float', bits: 32 }, size: 2 }, 'sum'), 'sum() -> float64');
  assert.equal(builtinMethod(INT, 'size'), undefined); // scalars have none
});

// ------------------------------------------------------------ expression types

test('8.7.1 Tables 21 and 22: types of expressions', () =>
  expectTypes({
    'expr.pss': `
enum mode_e { IDLE, RUN }
struct cfg_s {
  rand bit[8] lanes;
  rand int[16] gain;
  rand bool on;
  rand mode_e mode;
  float64 ratio;
  string tag;
  list<bit[4]> ids;
  map<string, int> by_name;
  set<int> seen;
  array<bit[8], 4> raw;
}
function bit[16] crc(bit[8] b);
struct use_s {
  cfg_s c;
  exec post_solve {
    int a = c.lanes + c.gain /*:bit[16]*/; // signed only if both are (Table 22)
    int b = c.lanes + 1 /*:bit[32]*/;
    int d = c.gain * c.gain /*:int[16]*/;
    float64 e = c.ratio + c.lanes /*:float64*/;
    int f = c.lanes ** 2 /*:bit[8]*/;
    int g = c.lanes << 2 /*:bit[8]*/;
    int h = c.lanes & c.gain /*:bit[16]*/;
    bool i = c.lanes == 3 /*:bool*/;
    bool j = c.on && c.lanes > 2 /*:bool*/;
    bool k = c.lanes in [1..3] /*:bool*/;
    int l = |c.lanes /*:bit*/;
    int m = c.lanes[3] /*:bit*/;
    int n = c.lanes[7:4] /*:bit[4]*/;
    int o = crc(c.lanes) /*:bit[16]*/;
    int q = (int)c.on /*:int*/;
    int r = c.on ? c.lanes : c.gain /*:bit[16]*/;
    mode_e s = c.mode /*:mode_e*/;
    int t = c.tag.size() /*:int*/;
    list<string> u = c.tag.split(",") /*:list<string>*/;
    int v = c.ids[0] /*:bit[4]*/;
    int w = c.by_name["x"] /*:int*/;
    set<string> x = c.by_name.keys() /*:set<string>*/;
    int y = c.raw.sum() /*:int*/; // Table 8
    int z = 8'hFF /*:bit[8]*/;
    float64 fl = 1.5 /*:float64*/;
    string st = "a" /*:string*/;
    int sz = "a,b".split(",").size() /*:int*/;
    string ch = c.tag[0] /*:string*/; // a one-character sub-string (8.6.3)
    string sub = c.tag[1..2] /*:string*/;
    int ng = -c.gain /*:int[16]*/;
    bool nt = !c.on /*:bool*/;
  }
}
`,
  }));

test('types through declarations: typedefs, arrays, template parameters, built-in fields', () =>
  expectTypes({
    'decl.pss': `
typedef bit[12] addr_t;
struct base_s { rand int[8] attr; }
struct box_s <struct T> : T { }
struct holder_s <type V> { V v; }
component sub_c { int n; }
component top_c {
  sub_c subs[2];
  action a_a {
    rand addr_t addr;
    rand box_s<base_s> box;
    holder_s<bit[3]> h;
    rand int[4] arr[3];
    exec post_solve {
      int p = addr /*:bit[12]*/;
      int q = box.attr /*:int[8]*/;
      int r = h.v /*:bit[3]*/;
      int s = arr[1] /*:int[4]*/;
      int t = comp.subs[0].n /*:int*/;
      int u = this.addr /*:bit[12]*/;
    }
  }
}
`,
  }));

test('8.7.2 and 7.5 i: expected types in assignment-like and condition contexts', () =>
  expectTypes({
    'expected.pss': `
enum mode_e { IDLE, RUN }
struct pt_s { int x; bit[8] y; }
function void take(bit[8] b, mode_e m, string s);
function bit[4] small() {
  return 1 /*<bit[4]*/;
}
struct use_s {
  rand mode_e mode;
  rand bit[8] v;
  rand bool on;
  list<bit[2]> l;
  map<string, int> m;
  constraint mode == IDLE /*<mode_e*/;
  constraint v > 3 /*<bit[8]*/;
  constraint on /*<bool*/;
  constraint v in [1, 2 /*<bit[8]*/];
  exec post_solve {
    bit[8] a = 5 /*<bit[8]*/;
    v = 7 /*<bit[8]*/;
    take(1 /*<bit[8]*/, RUN /*<mode_e*/, "s" /*<string*/);
    if (on /*<bool*/) { }
    repeat (3 /*<int*/) { }
    pt_s p = {.x = 1 /*<int*/, .y = 2 /*<bit[8]*/};
    l = {1 /*<bit[2]*/};
    m = {"k" /*<string*/ : 3 /*<int*/};
    a = (bit[8])(on /*<bit[8]*/); // a cast is assignment-like (Table 23)
    match (mode) { [RUN /*<mode_e*/]: { } default: { } }
    bool b = on && v == 2 /*<bit[8]*/;
    bool b2 = (on && v == 2) /*<bool*/;
    bool b3 = !(on /*<bool*/);
  }
}
`,
  }));

test('expected enum: a bare enum item resolves where its enum is expected (7.5 i)', async () => {
  const { p } = await typed({
    'enum.pss': `
enum color_e { RED, GREEN }
function void paint(color_e c);
struct s {
  rand color_e c;
  constraint c == GREEN;
  exec post_solve {
    color_e d = RED;
    paint(GREEN);
    int n = (int)RED;
  }
}
`,
  });
  const file = p.ids.get('enum.pss')!;
  const s = p.index.file(file)!.summary;
  const got: string[] = [];
  for (let i = 0; i < s.refs.length; i++) {
    const name = s.strings[s.refs.name[i]!]!;
    if (name === 'RED' || name === 'GREEN') got.push(`${name}:${p.resolver.resolveRef(file, i).length}`);
  }
  assert.deepEqual(got, ['GREEN:1', 'RED:1', 'GREEN:1', 'RED:0']); // a cast expects no enum
});

test('call targets: parameters of user functions and built-in methods', async () => {
  const { p, typer, trees } = await typed({
    'calls.pss': `
function int f(bit[8] a, output int b, int c = 3);
struct s {
  list<int> l;
  exec post_solve {
    int x;
    x = f(1, x);
    l.insert(0, 5);
  }
}
`,
  });
  const file = p.ids.get('calls.pss')!;
  const calls: Node[] = [];
  const visit = (n: Node) => {
    if (n.type === 'function_call' || (n.type === 'member_path_elem' && n.childForFieldName('arguments'))) calls.push(n);
    for (const c of n.namedChildren) if (c) visit(c);
  };
  visit(trees.get('calls.pss')!.rootNode);
  const shown = calls.map((c) => {
    const t = typer.callTarget(file, c);
    return t ? t.params.map((x) => `${x.dir}:${x.name}:${typeName(x.type, () => '')}${x.default ? '=' : ''}`).join(' ') + ` -> ${typeName(t.returns, () => '')}` : 'none';
  });
  assert.deepEqual(shown, ['input:a:bit[8] output:b:int input:c:int= -> int', 'input:index:int input:element:int -> void']);
});
