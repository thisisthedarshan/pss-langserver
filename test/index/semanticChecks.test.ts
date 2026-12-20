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
 * Tests of the semantic checks (src/index/semanticChecks.ts). Each rule has
 * illegal forms, marked with the problem they must raise (`/*!code*\/` right
 * after the reported range), next to the legal forms that must raise
 * nothing. Fixtures are original.
 */

import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkProblems, typed } from './harness';
import { checkSemantics } from '../../src/index/semanticChecks';

async function expectProblems(files: Record<string, string>): Promise<void> {
  const { p, typer } = await typed(files);
  const bad = checkProblems(p, (f) => checkSemantics(typer, f));
  assert.deepEqual(bad, [], '\n' + bad.join('\n'));
}

async function messages(src: string): Promise<string[]> {
  const { p, typer } = await typed({ 'm.pss': src });
  return checkSemantics(typer, p.ids.get('m.pss')!).map((x) => `${x.code}/${x.severity}: ${x.message}`);
}

test('7.1, 7.9: constants, the elements of constant aggregates and constant collections cannot be written', () =>
  expectProblems({
    'const.pss': `
enum mode_e { IDLE, RUN }
const int LIMIT = 4;
struct pair_s { int a; int b; }
struct holder_s <int W = 4> {
  static const int MAX = 8;
  static const pair_s fixed = {.a = 1, .b = 2};
  static const list<int> ids = {1, 2};
  int n;
  rand mode_e m;
  list<int> free_ids;
  pair_s loose;
  exec post_solve {
    MAX /*!const-write*/ = 1;
    LIMIT /*!const-write*/ += 1;
    fixed.a /*!const-write*/ = 3;
    ids /*!const-write*/[0] = 5;
    ids.push_back /*!const-write*/(3);
    W /*!const-write*/ = 2;
    mode_e::IDLE /*!const-write*/ = m;
    n = MAX + fixed.b + ids[1] + W + ids.size();
    m = mode_e::RUN;
    loose.a = 1;
    free_ids.push_back(3);
    free_ids[0] = n;
  }
}
`,
  }));

test('20.2.3, 20.7.6, 20.7.8: const parameters and loop indexes and iterators are read-only', () =>
  expectProblems({
    'readonly.pss': `
struct pair_s { int a; int b; }
function int sum_f(const pair_s p, int q) {
  p.a /*!const-write*/ = 1;
  p /*!const-write*/ = {.a = 1, .b = 2};
  q = q + p.a;
  return q;
}
struct s {
  list<int> l;
  int n;
  exec post_solve {
    foreach (l[i]) { i /*!const-write*/ = 0; n = i; }
    foreach (v : l) { v /*!const-write*/ = 1; n = v; }
    repeat (j : 3) { j /*!const-write*/ = 1; n = j; }
    foreach (l[k]) { l[k] = n; }
  }
}
`,
  }));

test('9.1.4.1 e, 9.1.6: component data fields are set only in init_down and init_up; mutable ones never from target execs', () =>
  expectProblems({
    'comp.pss': `
component worker_c {
  int count;
  mutable int total;
  list<int> log;
  exec init_down { count = 1; total = 0; log.push_back(1); }
  exec init_up { count = count + 1; }
  exec run_start { count /*!component-field-write*/ = 2; total /*!mutable-target-write*/ = 1; }
  function void bump() { count = count + 1; }
  action work_a {
    rand int n;
    exec pre_solve { comp.total = comp.total + 1; n = comp.count; }
    exec post_solve { comp.count /*!component-field-write*/ = 5; comp.log.push_back /*!component-field-write*/(2); }
    exec body { comp.total /*!mutable-target-write*/ = 0; }
  }
}
component pss_top {
  worker_c w;
  exec init_down { w.count = 7; }
}
`,
  }));

test('9.1.4.1 f, g: static members are not reached through comp; structs in a component use only its static members', () =>
  expectProblems({
    'access.pss': `
component top_c {
  static const int MAX = 4;
  int depth;
  static function int twice(int x);
  function int plain();
  struct inner_s {
    rand int v;
    constraint v < MAX;
    constraint v < depth /*!component-member-in-struct*/;
    exec post_solve { v = twice(v); v = plain /*!component-member-in-struct*/(); }
  }
  action a {
    rand int n;
    constraint n < comp.depth;
    constraint n < comp.MAX /*!static-via-comp*/;
    constraint n < top_c::MAX;
    exec post_solve { n = comp.twice /*!static-via-comp*/(n); n = comp.plain(); }
  }
}
`,
  }));

test('9.1.6 b: mutable is not for component instances; references and data may be mutable', () =>
  expectProblems({
    'mutable.pss': `
component sub_c { }
component top_c {
  mutable sub_c s /*!mutable-instance*/;
  mutable ref sub_c r;
  mutable int n;
  sub_c plain;
}
`,
  }));

test('20.1.2, 20.5: exec kinds by type, header and declaration as templates, no templates for solve execs', () =>
  expectProblems({
    'exec.pss': `
component c {
  exec init_down { }
  exec pre_solve /*!exec-kind*/ { }
  exec body /*!exec-kind*/ { }
  exec run_start { }
  exec header C = """#include <x.h>""";
  exec declaration /*!exec-template*/ { }
  action a {
    exec init_up /*!exec-kind*/ { }
    exec pre_solve { }
    exec body C = """do_it();""";
    exec post_solve /*!exec-template*/ C = """x""";
    exec run_end { }
  }
}
struct s {
  exec body /*!exec-kind*/ { }
  exec post_solve { }
}
buffer b {
  exec pre_body { }
}
`,
  }));

test('20.2.1.3, 20.1.2: solve functions not from target execs, target functions not from solve execs', () =>
  expectProblems({
    'platform.pss': `
solve function int plan_f();
target function void poke_f(int v);
target C function void emit_f() = """emit();""";
function int any_f();
component c {
  exec init_down { emit_f /*!function-platform*/(); }
  action a {
    rand int n;
    exec pre_solve { n = plan_f(); n = any_f(); poke_f /*!function-platform*/(1); }
    exec body { poke_f(n); n = any_f(); emit_f(); n = plan_f /*!function-platform*/(); }
  }
}
`,
  }));

test('messages say what is wrong, the rule with its clause, and the fix', async () => {
  assert.deepEqual(
    await messages('struct s { static const int MAX = 1; exec post_solve { MAX = 2; } }\n'),
    ["const-write/1: 'MAX' is a static constant: its value can be read but not changed (LRM 7.1). Remove this assignment, or declare 'MAX' without const if it must change."],
  );
  assert.deepEqual(
    await messages('component c { int n; action a { exec body { comp.n = 1; } } }\n'),
    ["component-field-write/1: 'n' is a component data field: it is fixed once the component tree is built, so only exec init_down and init_up blocks may set it (LRM 9.1.4.1 d, e). Declare it mutable if it must change while the scenario is solved (LRM 9.1.6)."],
  );
  assert.deepEqual(
    await messages('component c { exec post_solve { } }\n'),
    ['exec-kind/1: exec post_solve is not valid in a component: it is valid only in actions, flow and resource objects and structs (LRM 20.1.2). In a component, set fields in exec init_down or init_up.'],
  );
});
