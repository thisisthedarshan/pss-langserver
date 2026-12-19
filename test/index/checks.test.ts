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
 * Tests of the name checks (src/index/checks.ts). Each rule has an illegal
 * form, marked with the problem it must raise, next to legal forms that must
 * raise nothing: every problem needs a marker and every marker a problem.
 */

import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkProblems, project } from './harness';
import { checkFile } from '../../src/index/checks';

async function expectProblems(files: Record<string, string>, opts: { core?: boolean; partial?: boolean } = {}): Promise<void> {
  const p = await project(files, opts);
  const bad = checkProblems(p, (f) => checkFile(p.resolver, f, opts));
  assert.deepEqual(bad, [], '\n' + bad.join('\n'));
}

async function messages(files: Record<string, string>): Promise<string[]> {
  const p = await project(files);
  return [...p.ids.values()].flatMap((f) => checkFile(p.resolver, f).map((x) => `${x.code}: ${x.message}`));
}

test('18.1.3: imports come first in their scope; compile if may precede them', () =>
  expectProblems({
    'order.pss': `
package q_p { struct q_s { } }
package late_p {
  struct early_s { }
  import q_p::*; /*!import-order*/
}
package ok_p {
  import q_p::*;
  compile if (1 > 0) { import q_p::q_s; }
  struct after_s { q_s x; }
}
component comp_c {
  import q_p::*;
  exec init_up { }
  import q_p::q_s; /*!import-order*/
}
`,
    'file_level.pss': `
struct first_s { }
import q_p::*; /*!import-order*/
`,
  }));

test('18.1.3: explicit imports may not repeat a local name or take one name from two packages; unknown imports', () =>
  expectProblems({
    'explicit.pss': `
package lib1 { struct item_s { } struct other_s { } }
package lib2 { struct item_s { } }
package user_p {
  import lib1::item_s;
  import lib2::item_s; /*!import-duplicate*/
  import lib1::item_s;
  import lib1::other_s; /*!import-conflict*/
  import nowhere_pkg::*; /*!import-unresolved*/
  import lib1::missing_s; /*!import-unresolved*/
  struct other_s { }
}
component holder_c {
  import lib1::other_s; /*!import-conflict*/
  int other_s;
}
component fine_c {
  import lib1::other_s;
  other_s o;
}
`,
  }));

test('18.1.4: an alias may not take a nested package name, nor repeat another alias in its scope', () =>
  expectProblems({
    'alias.pss': `
package outer_p { package left_p { } package right_p { } }
package outer_p {
  import right_p as left_p; /*!alias-conflict*/
  import left_p as short_p;
  import right_p as short_p; /*!alias-duplicate*/
}
package other_p {
  import outer_p::left_p as l;
  import outer_p::right_p as r;
}
`,
  }));

test('18.1.3, 17.2.3: a name wildcard-imported from two packages may not be used unqualified', () =>
  expectProblems({
    'amb.pss': `
package a1 { struct both_s { } struct one_s { } }
package a2 { struct both_s { } }
package amb_p {
  import a1::*;
  import a2::*;
  struct u_s { both_s /*!ambiguous*/ x; a1::both_s y; one_s z; }
}
`,
  }));

test('type names that do not resolve, with where they are declared', async () => {
  await expectProblems({
    'types.pss': `
package base_lib { struct root_s { } }
package mid_lib { import base_lib::*; struct mid_s : root_s { } }
component top_c {
  import mid_lib::*;
  mid_s m;
  root_s /*!unresolved-type*/ r;
  base_lib::root_s q;
  base_lib::nothing_s /*!unresolved-type*/ n;
  totally_unknown_t /*!unresolved-type*/ t;
  action go_a { activity { do no_such_a /*!unresolved-type*/; } }
}
`,
  });
  const msgs = await messages({
    'types.pss': `
package base_lib { struct root_s { } }
component top_c { root_s r; base_lib::nothing_s n; }
`,
  });
  assert.ok(msgs.some((m) => m.includes("'root_s' is not visible here. It is declared in base_lib") && m.includes('import base_lib::*;')), msgs.join('\n'));
  assert.ok(msgs.some((m) => m.includes("'nothing_s' is not declared in package base_lib")), msgs.join('\n'));
});

test('partial projects: unresolved names are hints', async () => {
  const p = await project({ 'part.pss': 'component c { unknown_t x; }' });
  const strict = checkFile(p.resolver, p.ids.get('part.pss')!);
  const partial = checkFile(p.resolver, p.ids.get('part.pss')!, { partial: true });
  assert.deepEqual(strict.map((x) => x.severity), [1]);
  assert.deepEqual(partial.map((x) => x.severity), [4]);
});

test('17.2: extensions of unknown types, kind mismatches, and repeated fields', () =>
  expectProblems({
    'ext.pss': `
struct cfg_s { rand int a; }
component c_c { action act_a { } }
extend action cfg_s /*!extension-kind*/ { }
extend struct no_such_s /*!extension-unresolved*/ { }
extend struct cfg_s { rand int a /*!extension-field*/; rand int b; }
extend struct cfg_s { rand int b /*!extension-field*/; }
package other_p { extend struct cfg_s { rand int b; } }
extend action c_c::act_a { }
extend component c_c { }
`,
  }));

test('design 11: a forward-declared action needs a body from an extension', () =>
  expectProblems({
    'fwd.pss': `
component f_c {
  action later_a /*!forward-without-body*/;
  action done_a;
}
extend component f_c { action done_a { } }
`,
  }));

test('18.3, 7.5 g: duplicate names in a package (across statements and files), a type, and an enum with its extensions', () =>
  expectProblems({
    'dup1.pss': `
import flags_p::*;
package dup_p { struct s { } struct s /*!duplicate*/ { } }
package dup_p { struct s /*!duplicate*/ { } }
struct g_s { rand int x; rand int x /*!duplicate*/; }
package flags_p { const bool FLAG = true; }
compile if (FLAG) { struct w_s { } } else { struct w_s { } }
compile if (OTHER_FLAG) { struct v_s { } } else { struct v_s { } }
enum e_e { A, B }
extend enum e_e { C, A /*!duplicate*/ }
component dc { action go_a { } override action go_a { } }
`,
    'dup2.pss': `
package dup_p { struct s /*!duplicate*/ { } struct t_s { } }
`,
  }));

test('11.8.2: labels are unique in their named sub-activity and differ from its handles', () =>
  expectProblems({
    'labels.pss': `
component pss_top {
  action leaf_a { }
  action lab_a {
    activity {
      L1: parallel {
        if (1 > 0) {
          L2: { leaf_a a; a; }
          { leaf_a a; a; }
        }
        L2 /*!label-conflict*/ : { leaf_a a; a; }
      }
      L: schedule {
        leaf_a a;
        a;
        a /*!label-conflict*/ : { do leaf_a; }
      }
      M: sequence { N: { do leaf_a; } }
      P: sequence { N: { do leaf_a; } }
    }
  }
}
`,
  }));

test('11.5.1.1 f, g: labels inside a replicate need a label array; outside handles may not be traversed inside', () =>
  expectProblems({
    'rep.pss': `
component pss_top {
  action a_a { }
  action b_a { }
  action c_a { }
  action rep_a {
    a_a outside;
    c_a arr[4];
    activity {
      schedule {
        replicate (i : 4) {
          b_a inside;
          outside /*!replicate-handle*/;
          inside;
          arr[i];
          do a_a;
          inner /*!replicate-label*/ : select { do a_a; do b_a; }
        }
        replicate (2) R[] : {
          named : { do a_a; }
        }
      }
    }
  }
}
`,
  }));

test('a clean multi-file project raises nothing, with the core library', () =>
  expectProblems({
    'defs.pss': `
package dev_p {
  import std_pkg::*;
  import addr_reg_pkg::*;
  enum mode_e { IDLE, RUN }
  struct cfg_s { rand mode_e mode; rand bit[8] lanes; }
  component dev_c {
    transparent_addr_space_c<> mem;
    action op_a { rand cfg_s cfg; exec body { message(message_verbosity_e::LOW, "op"); } }
  }
}
`,
    'top.pss': `
import dev_p::*;
component pss_top {
  dev_c dev;
  action test_a {
    activity {
      L: sequence { do dev_c::op_a with { cfg.lanes > 0; }; }
      replicate (2) R[] : { do dev_c::op_a; }
    }
  }
}
extend struct dev_p::cfg_s { rand bit fast; }
`,
  }, { core: true }));

test('messages name the cause, the clause and the fix', async () => {
  const msgs = await messages({
    'm.pss': `
package a1 { struct both_s { } }
package a2 { struct both_s { } }
package user_p { import a1::*; import a2::*; struct u { both_s x; } }
struct cfg_s { rand int a; }
extend struct cfg_s { rand int a; }
`,
  });
  assert.equal(msgs.length, 2, msgs.join('\n'));
  for (const m of msgs) assert.match(m, /\(LRM \d+(\.\d+)*( [a-z])?\)/);
  assert.match(msgs[0]!, /^ambiguous: 'both_s' is declared in both a1 and a2.*Write a1::both_s or a2::both_s\.$/);
  assert.match(msgs[1]!, /^extension-field: 'a' is already a field of cfg_s in its initial definition \(line 5\)/);
});

test('10.4.1 c: a template value argument must be a value of the parameter type', () =>
  expectProblems({
    'targ.pss': `
import std_pkg::*;
import addr_reg_pkg::*;
struct r1_s : packed_s<> { bit[32] v; }
pure component group_c : reg_group_c {
  reg_c<r1_s, READWRITE, 32> good;
  reg_c<r1_s, READ_WRITE /*!unresolved-value*/, 32> bad;
  reg_c<no_such_s /*!unresolved-type*/, READONLY, 32> worse;
}
`,
  }, { core: true }));
