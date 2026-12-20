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
 * Tests of the type checks (src/index/typeChecks.ts). Each rule has illegal
 * forms, marked with the problem they must raise (`/*!code*\/` right after the
 * reported range), next to legal forms that must raise nothing. What the LRM
 * calls illegal is an error; the rest are warnings.
 */

import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkProblems, typed } from './harness';
import { checkTypes } from '../../src/index/typeChecks';

async function expectProblems(files: Record<string, string>, opts: { core?: boolean; partial?: boolean } = {}): Promise<void> {
  const { p, typer } = await typed(files, opts);
  const bad = checkProblems(p, (f) => checkTypes(typer, f, opts));
  assert.deepEqual(bad, [], '\n' + bad.join('\n'));
}

/** Each problem as `code/severity: message`. */
async function problems(files: Record<string, string>, opts: { core?: boolean; partial?: boolean } = {}): Promise<string[]> {
  const { p, typer } = await typed(files, opts);
  return [...p.ids.values()].flatMap((f) => checkTypes(typer, f, opts).map((x) => `${x.code}/${x.severity}: ${x.message}`));
}

test('18.3: names that are not declared; enum items outside their expected type (7.5 i)', () =>
  expectProblems({
    'names.pss': `
enum level_e { LO, HI }
function void put(level_e l);
struct s {
  rand level_e l;
  rand int n;
  constraint l == HI;
  constraint n > missing_x /*!unresolved-name*/;
  exec post_solve {
    level_e m = LO;
    put(HI);
    n = (int)HI /*!unresolved-name*/;
    n = level_e::HI == l ? 1 : 0;
    undeclared_f /*!unresolved-name*/(1);
  }
}
`,
  }));

test('18.3: the enum-item hint names the enum and its qualified form', async () => {
  const got = await problems({ 'hint.pss': 'enum e_e { A_ITEM }\nstruct s { int n; exec post_solve { n = (int)A_ITEM; } }\n' });
  assert.deepEqual(got, ["unresolved-name/1: 'A_ITEM' is not declared in this scope. It is an item of enum e_e: where no e_e value is expected, write e_e::A_ITEM (LRM 7.5 i, 8.4.3)."]);
});

test('partial projects: missing names are hints, not errors', async () => {
  const got = await problems({ 'partial.pss': 'struct s { int n; exec post_solve { n = elsewhere_v; } }\n' }, { partial: true });
  assert.deepEqual(got.map((x) => x.split(':')[0]), ['unresolved-name/4']);
});

test('18.3 b, 7.6.3, 7.9: members that a type does not have', () =>
  expectProblems({
    'members.pss': `
struct base_s { int b; }
struct der_s : base_s { int d; }
extend struct der_s { int e; }
struct s {
  der_s x;
  int i;
  string t;
  list<int> l;
  map<int, string> m;
  exec post_solve {
    i = x.b + x.d + x.e;
    i = x.nope /*!unknown-member*/;
    i = t.size() + l.size() + m.size();
    i = t.length /*!unknown-member*/();
    i = l.size /*!unknown-member*/;
    l.push_back(1);
    l.append /*!unknown-member*/(1);
    i = i.field /*!unknown-member*/;
    i = "a,b".split(",").size();
  }
}
`,
  }));

test('7.12: values that do not convert are errors; bool, enum and numeric crossings need a cast', () =>
  expectProblems({
    'conv.pss': `
enum mode_e { M0, M1 }
struct pt_s { int x; }
struct s {
  pt_s p;
  string t;
  bool b;
  int i;
  mode_e m;
  exec post_solve {
    t = 5 /*!type-mismatch*/;
    i = "five" /*!type-mismatch*/;
    p = 3 /*!type-mismatch*/;
    b = 1 /*!needs-cast*/;
    i = b /*!needs-cast*/;
    m = 1 /*!needs-cast*/;
    i = m /*!needs-cast*/;
    b = (bool)1;
    i = (int)b;
    m = (mode_e)1;
    i = (int)m;
    t = "ok";
    p = {.x = 1};
    float64 f = i;
  }
}
`,
  }));

test('8.7.2: values wider than their target are truncated (warning); literals that fit are fine', () =>
  expectProblems({
    'narrow.pss': `
struct s {
  bit[8] wide;
  bit[4] small;
  int[16] mid;
  exec post_solve {
    small = wide /*!narrowing*/;
    small = 15;
    small = 16 /*!narrowing*/;
    small = 4'hF;
    mid = wide;
    wide = mid /*!narrowing*/;
    int whole = 1.5 /*!narrowing*/;
  }
}
`,
  }));

test('20.2.4, 20.2.2, 20.2.7: arguments, output parameters and void calls', () =>
  expectProblems({
    'calls.pss': `
import function void io(input int a, output int b, inout int c);
function int two(int a, int b);
function int opt(int a, int b = 2);
function void nothing();
struct s {
  int v, w;
  list<int> l;
  exec post_solve {
    io(1, v, w);
    io(1, v + 1 /*!output-argument*/, w);
    io(1, v, 3 /*!output-argument*/);
    v = two(1, 2);
    v = two(1) /*!call-arity*/;
    v = two(1, 2, 3) /*!call-arity*/;
    v = opt(1);
    v = opt(1, 3);
    nothing();
    v = nothing() /*!void-value*/;
    l.insert(0, 1);
    l.insert(0) /*!call-arity*/;
  }
}
`,
  }));

test('20.2.4 b: parameters after a defaulted one need defaults', () =>
  expectProblems({
    'defaults.pss': `
function void ok_f(int a, int b = 1, int c = 2);
function void bad_f(int a = 1, int b /*!default-order*/);
`,
  }));

test('20.7.5: return values match the function', () =>
  expectProblems({
    'returns.pss': `
function int give() {
  return 1;
}
function int forget() {
  return; /*!return-value*/
}
function void plain() {
  return;
}
function void extra() {
  return 1 /*!return-value*/;
}
function string word() {
  return 2 /*!type-mismatch*/;
}
`,
  }));

test('11.4.5 a, 20.7.9, 20.7.7 a: conditions must be bool; constraints only warn (13.1.5)', () =>
  expectProblems({
    'cond.pss': `
component pss_top {
action leaf_a { }
action top_a {
  rand int n;
  rand bool f;
  constraint f;
  constraint n > 0;
  constraint n /*!condition-type*/;
  activity {
    if (f) { do leaf_a; }
    if (n /*!condition-type*/) { do leaf_a; }
    if (n != 0) { do leaf_a; }
  }
  exec post_solve {
    int k = 0;
    if (k /*!condition-type*/) { }
    if (k > 0) { }
    repeat { k += 1; } while (k /*!condition-type*/);
    repeat { k += 1; } while (k < 3);
  }
}
}
`,
  }));

test('8.5, 7.10: operators on operands they do not take (warnings); references compare with null', () =>
  expectProblems({
    'ops.pss': `
component sub_c { }
struct s {
  string t;
  int i;
  bool b;
  sub_c c;
  chandle h;
  exec post_solve {
    i = i + 1;
    b = t == "x";
    b = t == 1 /*!operator-type*/;
    b = b == i /*!operator-type*/;
    b = c != null;
    b = h == null;
    b = t > "a" /*!operator-type*/;
  }
}
`,
  }));

test('severities: what the LRM calls illegal is an error, the rest are warnings', async () => {
  const got = await problems({
    'sev.pss': `
function int two(int a, int b);
struct s {
  string t;
  bool b;
  bit[4] n;
  int i;
  exec post_solve {
    t = 1;
    b = 1;
    n = i;
    i = two(1);
    if (i) { }
  }
  constraint i;
}
`,
  });
  assert.deepEqual(got.map((x) => x.split(':')[0]).sort(), ['call-arity/1', 'condition-type/1', 'condition-type/2', 'narrowing/2', 'needs-cast/2', 'type-mismatch/1']);
});

test('syntax errors and repaired regions raise no type problems', async () => {
  const { p, typer } = await typed({ 'ok.pss': 'struct s { int i; }\n' });
  // A source with an error does not pass the harness; check the typer on a tree with one directly.
  void p;
  void typer;
  const { getParser } = await import('../walker/helpers');
  const { summarize } = await import('../../src/walker/pssWalker');
  const { ProjectIndex } = await import('../../src/index/projectIndex');
  const { Resolver } = await import('../../src/index/resolver');
  const { Typer } = await import('../../src/index/typer');
  const parser = await getParser();
  const text = 'function void f(int a);\nstruct s { int i; exec post_solve { f(1, ); i = "x" + ; } }\n';
  const index = new ProjectIndex();
  const tree = parser.parse(text);
  const id = index.setFile('err.pss', summarize(tree, text));
  const t = new Typer(new Resolver(index));
  t.setTree(id, tree);
  assert.deepEqual(checkTypes(t, id).map((x) => x.code), []);
});

test('legal forms seen in real models raise nothing', () =>
  expectProblems({
    'legal.pss': `
component vid_c { action show_a { rand int n; } }
struct first_s { rand int attr; }
struct wrap_s <struct T> : T { }
struct s {
  rand wrap_s<first_s> w;
  constraint w.attr > 0;
}
component top_c {
  vid_c vid;
  action run_a {
    rand int k;
    activity {
      do vid_c::show_a with { n > 1; comp == this.comp.vid; };
      do missing_c::act_a with { anything > 1; };
    }
    exec post_solve {
      first_s f;
      randomize f with { attr < 4; };
      int z = "a,b".split(",").size();
      bool present = comp != null;
    }
  }
}
struct partial_s : not_here_s {
  int own;
  exec post_solve { own = inherited_v; }
}
`,
  }));
