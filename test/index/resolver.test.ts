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
 * Tests of name resolution (src/index/resolver.ts) against the rules of the
 * LRM: 18.1 packages, 18.1.3 imports, 18.1.4 aliases, 18.2 declaration order,
 * 18.3 name resolution, 17.2 extension visibility, 19 compile if, and 11.8
 * named sub-activities with replicate label arrays (11.5.1.1). Our own
 * fixtures, modelled on the rules; see harness.ts for the markers.
 */

import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { check, nameOf, project } from './harness';
import { isPackage } from '../../src/index/projectIndex';

async function expectResolved(files: Record<string, string>): Promise<void> {
  const p = await project(files);
  const bad = check(p);
  assert.deepEqual(bad, [], '\n' + bad.join('\n'));
}

// ---------------------------------------------------------------- 18.1 packages

test('18.1: package statements, nested and path declarations, qualified and global references', () =>
  expectResolved({
    'pkgs.pss': `
package lib::detail {
  struct impl_s /*#impl*/ { }
}
package lib {
  struct api_s /*#api*/ { }
}
package lib {
  struct more_s /*#more*/ { api_s /*=api*/ a; }
  package inner {
    struct deep_s /*#deep*/ { api_s /*=api*/ a; }
  }
}
struct gs /*#gs*/ { }
package q {
  struct gs /*#qgs*/ { }
  struct user_s {
    gs /*=qgs*/ a;
    ::gs /*=gs*/ b;
  }
}
component pss_top {
  lib::detail::impl_s /*=impl*/ i;
  lib /*=pkg:lib*/ ::api_s a;
  lib::more_s /*=more*/ m;
  lib::inner::deep_s /*=deep*/ d;
  lib::detail /*=pkg:lib::detail*/ ::impl_s x;
  lib::nothing_s /*=none*/ n;
  impl_s /*=none*/ u;
}
`,
  }));

test('18.1.1 a: one package from statements in several files', () =>
  expectResolved({
    'a.pss': `
package shared_p {
  struct from_a_s /*#from_a*/ { from_b_s /*=from_b*/ b; }
}
`,
    'b.pss': `
package shared_p {
  struct from_b_s /*#from_b*/ { from_a_s /*=from_a*/ a; }
}
component pss_top { shared_p::from_a_s /*=from_a*/ x; shared_p::from_b_s /*=from_b*/ y; }
`,
  }));

// ---------------------------------------------------------------- 18.1.3 imports

const colours = `
package red {
  struct shade_s /*#red_shade*/ { }
  struct only_red_s /*#only_red*/ { }
  struct both_s /*#red_both*/ { }
}
package blue {
  struct shade_s /*#blue_shade*/ { }
  struct both_s /*#blue_both*/ { }
}
`;

test('18.1.3: explicit over wildcard, a name from two wildcard imports, local declarations first', () =>
  expectResolved({
    'imports.pss':
      colours +
      `
package mixer {
  import red::*;
  import blue::*;
  import blue::shade_s /*=blue_shade*/;
  struct m_s {
    shade_s /*=blue_shade*/ a;
    only_red_s /*=only_red*/ b;
    both_s /*=none*/ c;
    red::both_s /*=red_both*/ d;
    blue::both_s /*=blue_both*/ e;
  }
}
package local_wins {
  import red::*;
  struct only_red_s /*#local_only*/ { }
  struct u_s { only_red_s /*=local_only*/ x; }
}
`,
  }));

test('18.1.3: an import is limited to its statement, and a file-level import to its file', () =>
  expectResolved({
    'a.pss':
      'import blue::*;\n' +
      colours +
      `
package user_p {
  import red::*;
  struct a_s { only_red_s /*=only_red*/ x; }
}
package user_p {
  struct b_s { only_red_s /*=none*/ x; }
}
component comp_c {
  import red::*;
  only_red_s /*=only_red*/ x;
}
extend component comp_c {
  only_red_s /*=none*/ y;
}
struct file_s { shade_s /*=blue_shade*/ s; }
`,
    'b.pss': `
struct other_file_s { shade_s /*=none*/ s; blue::shade_s /*=blue_shade*/ t; }
`,
  }));

test('18.1.3: imports are not transitive (modelled on Example 271)', () =>
  expectResolved({
    'chain.pss': `
package base_lib { struct root_s /*#root*/ { } }
package mid_lib {
  import base_lib::*;
  struct mid_s /*#mid*/ : root_s /*=root*/ { }
}
component top_c {
  import mid_lib::*;
  mid_s /*=mid*/ m;
  root_s /*=none*/ r;
  base_lib::root_s /*=root*/ q;
}
`,
  }));

test('18.1.3: a wildcard import reaches nested package names, not their members (modelled on Example 258)', () =>
  expectResolved({
    'nested.pss': `
package outer_p {
  struct o_s /*#o_s*/ { }
  package nested_p { struct n_s /*#n_s*/ { } }
}
struct o_s /*#global_o*/ { }
struct t_s /*#global_t*/ { }
package consumer_p {
  import outer_p::*;
  struct c_s {
    o_s /*=o_s*/ a;
    ::o_s /*=global_o*/ b;
    t_s /*=global_t*/ c;
    nested_p::n_s /*=n_s*/ d;
    n_s /*=none*/ e;
  }
}
`,
  }));

test('18.1.4: a package alias is a qualifier in its own statement only', () =>
  expectResolved({
    'alias.pss': `
package vendor_a::x::y { struct item_s /*#a_item*/ { } }
package vendor_b::x::y { struct item_s /*#b_item*/ { } }
package consumer {
  import vendor_a::x::y as va;
  import ::vendor_b::x::y as vb;
  struct s {
    va::item_s /*=a_item*/ a;
    vb::item_s /*=b_item*/ b;
    vendor_a::x::y::item_s /*=a_item*/ c;
  }
}
package consumer {
  struct t { va::item_s /*=none*/ a; }
}
package other {
  import consumer::*;
  struct u { va::item_s /*=none*/ a; consumer::va::item_s /*=none*/ b; }
}
`,
  }));

test('18.1.3: the import paths themselves resolve', () =>
  expectResolved({
    'paths.pss': `
package top_p { package sub_p { struct z_s /*#z*/ { } } }
package user_q {
  import top_p::sub_p /*=pkg:top_p::sub_p*/ ::*;
  import top_p::sub_p::z_s /*=z*/;
  import ::top_p /*=pkg:top_p*/ as tp;
}
`,
  }));

// ---------------------------------------------------------------- 18.3 name resolution

test('18.3: nested namespace, imported package, encapsulating package (modelled on Examples 265 to 270)', () =>
  expectResolved({
    'r265.pss': `
package P1 { struct s /*#p1_s*/ { } }
package P2 {
  struct s /*#p2_s*/ { }
  component C1 {
    import P1::*;
    struct s /*#c1_s*/ { }
    s /*=c1_s*/ f;
  }
  component C2 {
    import P1::*;
    s /*=p1_s*/ f;
  }
}
package P3 {
  import P1::*;
  struct s /*#p3_s*/ { }
  component C3 { s /*=p3_s*/ f; }
}
package P4 {
  import P1::*;
  component C4 { s /*=p1_s*/ f; }
}
package P5 {
  import P1::*;
  struct s /*#p5_s*/ { }
  component C5 {
    import P5::*;
    s /*=p5_s*/ f;
  }
}
package Q1 {
  struct s /*#q1_s*/ { }
  package Q2 {
    struct s /*#q2_s*/ { }
    component C6 {
      import Q1::*;
      s /*=q1_s*/ f;
      Q2::s /*=q2_s*/ g;
    }
  }
}
`,
  }));

test('18.3 b: members of the type, its extensions, supertypes, component imports, outer types', () =>
  expectResolved({
    'members.pss': `
package helpers_p { const int H = 3; struct help_s /*#help*/ { } }
struct base_s { rand int inherited /*#inherited*/; }
struct kid_s : base_s {
  rand int own /*#own*/;
  constraint { own /*=own*/ > inherited /*=inherited*/; added /*=added*/ < 9; }
}
extend struct kid_s { rand int added /*#added*/; }
component outer_c {
  import helpers_p::*;
  int outer_field /*#outer_field*/;
  struct inner_s /*#inner*/ { int x; }
  action act_a {
    rand int a_field /*#a_field*/;
    help_s /*=help*/ h;
    inner_s /*=inner*/ i;
    exec post_solve {
      a_field /*=a_field*/ = comp.outer_field /*=outer_field*/;
    }
  }
}
`,
  }));

test('18.3 a: enum items of the expected type, with visible extensions', async () => {
  const p = await project({
    'enums.pss': `
package modes_p {
  enum mode_e /*#mode_e*/ { IDLE /*#idle*/, RUN /*#run*/ }
}
package ext_p {
  import modes_p::*;
  extend enum mode_e { TURBO /*#turbo*/ }
}
package user_p {
  import modes_p::*;
  struct u_s { mode_e m; }
}
package user_ext_p {
  import modes_p::*;
  import ext_p::*;
  struct v_s { mode_e m; }
}
`,
  });
  const file = p.ids.get('enums.pss')!;
  const s = p.index.file(file)!.summary;
  const at = (name: string) => {
    const d = s.decls.find((x) => x.kind === 'struct' && x.name === name)!;
    return { file, scope: d.body, offset: d.end - 1 };
  };
  const mode = p.tags.get('mode_e')! as { file: number; row: number };
  const look = (where: ReturnType<typeof at>, name: string) => p.resolver.lookup(where, name, { expectedEnum: mode }).map((x) => nameOf(p, x));
  assert.deepEqual(look(at('u_s'), 'RUN'), ['run']);
  assert.deepEqual(look(at('u_s'), 'TURBO'), [], 'TURBO is in an extension of a package not imported here');
  assert.deepEqual(look(at('v_s'), 'TURBO'), ['turbo']);
  assert.deepEqual(p.resolver.lookup(at('u_s'), 'RUN').map((x) => nameOf(p, x)), [], 'without an expected enum type, items are not in scope');
});

// ---------------------------------------------------------------- 17.2 extensions

test('17.2: members of an extension are visible in its package, enclosing packages of the reference, and where it is wildcard-imported', () =>
  expectResolved({
    'ext.pss': `
package lib_p {
  struct cfg_s /*#cfg*/ { rand int base_f /*#base_f*/; }
}
package feature_p {
  import lib_p::*;
  extend struct cfg_s { rand int feat_f /*#feat_f*/; }
  struct in_feature_s { cfg_s c; constraint { c.feat_f /*=feat_f*/ > 0; c.base_f /*=base_f*/ > 0; } }
  package deeper_p {
    struct in_deeper_s { lib_p::cfg_s c; constraint { c.feat_f /*=feat_f*/ > 0; } }
  }
}
package plain_p {
  import lib_p::*;
  struct in_plain_s { cfg_s c; constraint { c.feat_f /*=none*/ > 0; c.base_f /*=base_f*/ > 0; } }
}
package importer_p {
  import lib_p::*;
  import feature_p::*;
  struct in_importer_s { cfg_s c; constraint { c.feat_f /*=feat_f*/ > 0; } }
}
extend struct lib_p::cfg_s { rand int global_f /*#global_f*/; }
package any_p {
  struct in_any_s { lib_p::cfg_s c; constraint { c.global_f /*=global_f*/ > 0; } }
}
`,
  }));

test('17.2.3: same field name in extensions of different packages; each package sees its own', () =>
  expectResolved({
    'shadow.pss': `
package lib_p { struct pkt_s { } }
package one_p {
  import lib_p::*;
  extend struct pkt_s { rand int tag /*#one_tag*/; }
  struct u1 { pkt_s p; constraint { p.tag /*=one_tag*/ == 1; } }
}
package two_p {
  import lib_p::*;
  extend struct pkt_s { rand int tag /*#two_tag*/; }
  struct u2 { pkt_s p; constraint { p.tag /*=two_tag*/ == 2; } }
}
package both_p {
  import lib_p::*;
  import one_p::*;
  import two_p::*;
  struct u3 { pkt_s p; constraint { p.tag /*=one_tag,two_tag*/ == 3; } }
}
`,
  }));

test('17.2: an action declared in a component, extended in a package, traversed elsewhere (modelled on Example 247)', () =>
  expectResolved({
    'ex247.pss': `
component dma_c {
  action xfer_a /*#xfer*/ { rand int size /*#size*/; }
}
package tuning_p {
  extend action dma_c::xfer_a /*=xfer*/ {
    rand int burst /*#burst*/;
    constraint { burst /*=burst*/ <= size /*=size*/; }
  }
}
component pss_top {
  import tuning_p::*;
  dma_c dma /*#dma*/;
  action test_a {
    activity {
      do dma_c::xfer_a /*=xfer*/ with { burst /*=burst*/ == 4; size /*=size*/ > 8; };
    }
  }
}
component untuned_c {
  dma_c dma;
  action test_a {
    activity {
      do dma_c::xfer_a with { burst /*=none*/ == 4; };
    }
  }
}
`,
  }));

test('17.2: an extension body sees the type, its outer type, and its own package', () =>
  expectResolved({
    'extbody.pss': `
package lib_p {
  component host_c {
    int host_field /*#host_field*/;
    action job_a { rand int n /*#n*/; }
  }
}
package add_p {
  const int LIMIT /*#limit*/ = 8;
  extend action lib_p::host_c::job_a {
    constraint { n /*=n*/ < LIMIT /*=limit*/; }
    exec post_solve { int v = host_field /*=host_field*/; }
  }
}
`,
  }));

test('a forward-declared action resolves to the body an extension gives it', () =>
  expectResolved({
    'fwd.pss': `
component sys_c {
  action later_a;
  action user_a { activity { do later_a /*=later_body*/; } }
}
extend component sys_c {
  action later_a /*#later_body*/ { }
}
`,
  }));

// ---------------------------------------------------------------- 19 compile if

test('19: declarations and imports in a compile if branch that folds the other way are skipped', () =>
  expectResolved({
    'defs.pss':
      colours +
      `
package cfg_p {
  const int WIDTH /*#width*/ = 32;
  const bool FAST = false;
}
`,
    'cif.pss': `
import cfg_p::*;
compile if (FAST) {
  import red::*;
} else {
  import blue::*;
}
compile if (WIDTH /*=width*/ == 32) {
  struct word_s /*#word32*/ { }
} else {
  struct word_s /*#word64*/ { }
}
compile if (compile has(word_s /*=word32*/)) {
  struct has_word_s /*#has_word*/ { }
}
compile if (compile has(missing_s)) {
  struct no_word_s { }
}
compile if (UNKNOWN_FLAG) {
  struct maybe_s /*#maybe_a*/ { }
} else {
  struct maybe_s /*#maybe_b*/ { }
}
component pss_top {
  word_s /*=word32*/ w;
  shade_s /*=blue_shade*/ s;
  has_word_s /*=has_word*/ h;
  no_word_s /*=none*/ n;
  maybe_s /*=maybe_a,maybe_b*/ m;
  compile if (WIDTH > 16 && !FAST) {
    int wide /*#wide*/;
  } else {
    int narrow;
  }
  exec init_up { wide /*=wide*/ = 1; narrow /*=none*/ = 2; }
}
`,
  }));

// ---------------------------------------------------------------- 18.2, 11.8 activities

test('18.2: procedural variables and activity handles only after their declaration', () =>
  expectResolved({
    'order.pss': `
component pss_top {
  int v /*#field_v*/;
  action leaf_a { rand int x; }
  action order_a {
    exec post_solve {
      v /*=field_v*/ = 1;
      int v /*#local_v*/;
      v /*=local_v*/ = 2;
    }
    activity {
      h /*=none*/;
      leaf_a h /*#h*/;
      h /*=h*/;
    }
  }
}
`,
  }));

test('11.8: labels and handles as members of their action, label hierarchy, unnamed scopes hidden', () =>
  expectResolved({
    'labels.pss': `
component pss_top {
  action leaf_a { rand int v /*#v*/; }
  action outer_a /*#outer*/ {
    leaf_a field_h /*#field_h*/;
    activity {
      field_h /*=field_h*/;
      leaf_a top_h /*#top_h*/;
      top_h /*=top_h*/;
      grp /*#grp*/ : sequence {
        leaf_a in_grp /*#in_grp*/;
        in_grp;
        tl /*#tl*/ : do leaf_a;
        parallel {
          rp /*#rp*/ : repeat (3) {
            leaf_a deep /*#deep*/;
            deep;
          }
          sequence {
            leaf_a hidden;
            hidden;
          }
        }
        if (in_grp.v /*=v*/ > 1) {
          nested /*#nested*/ : { leaf_a n2 /*#n2*/; n2; }
        }
      }
      cond_lbl /*#cond_lbl*/ : if (field_h.v > 0) {
        leaf_a in_if /*#in_if*/;
        in_if;
      }
      top_tl /*#top_tl*/ : do leaf_a;
    }
    constraint {
      grp /*=grp*/ .in_grp /*=in_grp*/ .v /*=v*/ > 0;
      grp.tl /*=tl*/ .v /*=v*/ > 0;
      grp.rp /*=rp*/ .deep /*=deep*/ .v /*=v*/ > 0;
      grp.nested /*=nested*/ .n2 /*=n2*/ .v > 0;
      cond_lbl.in_if /*=in_if*/ .v > 0;
      top_h /*=none*/ .v > 0;
      top_tl /*=top_tl*/ .v /*=v*/ > 0;
      grp.hidden /*=none*/ .v > 0;
      grp.deep /*=none*/ .v > 0;
    }
  }
  action user_a {
    outer_a o;
    constraint { o.grp.rp.deep.v /*=v*/ > 0; o.field_h /*=field_h*/ .v > 0; o.top_h /*=none*/ .v > 0; }
    activity {
      o with { grp.in_grp /*=in_grp*/ .v == 1; };
      do outer_a /*=outer*/ with { grp.tl.v /*=v*/ == 2; field_h /*=field_h*/ .v == 3; };
    }
  }
}
`,
  }));

test('11.5.1.1: a replicate label array names each expansion (modelled on Example 115)', () =>
  expectResolved({
    'replicate.pss': `
component pss_top {
  action a_a { rand int x /*#x*/; }
  action b_a { rand int y /*#y*/; }
  action c_a { }
  action compound_a /*#compound*/ {
    rand int in [2..4] count /*#count*/;
    activity {
      parallel {
        replicate (count /*=count*/) RL /*#RL*/ [] : {
          a_a a /*#a*/;
          b_a b /*#b*/;
          a;
          b;
        }
      }
      if (RL /*=RL*/ [count - 1].a /*=a*/ .x /*=x*/ == 0) {
        do c_a;
      }
      named /*#named*/ : replicate (i /*#i*/ : 2) items /*#items*/ [] : {
        a_a e /*#e*/;
        e;
        b_a f;
        f with { y /*=y*/ == i /*=i*/; };
      }
    }
  }
  action test_a {
    activity {
      do compound_a /*=compound*/ with {
        RL /*=RL*/ [0].a /*=a*/ .x /*=x*/ == 10;
        RL[1].b /*=b*/ .y /*=y*/ == 3;
        named /*=named*/ .items /*=items*/ [0].e /*=e*/ .x == 1;
      };
    }
  }
}
`,
  }));

// ---------------------------------------------------------------- member chains

test('member chains: struct fields, component instances, collections, function results, this, super, typedefs, iterators', () =>
  expectResolved({
    'chains.pss': `
struct point_s /*#point*/ { rand int px /*#px*/; rand int py; }
typedef point_s pt_t /*#pt_t*/;
struct shape_s /*#shape*/ {
  point_s corner /*#corner*/;
  pt_t centre;
  point_s pts[4];
  list<point_s> path;
  map<int, point_s> by_id;
  constraint {
    corner /*=corner*/ .px /*=px*/ > 0;
    centre.px /*=px*/ > 0;
    pts[0].px /*=px*/ > 0;
    path[1].px /*=px*/ > 0;
    by_id[2].px /*=px*/ > 0;
    this /*=shape*/ .corner /*=corner*/ .px > 0;
    foreach (p /*#p*/ : pts) { p /*=p*/ .px /*=px*/ > 0; }
    foreach (q : path[k /*#k*/]) { q.px /*=px*/ > k /*=k*/; }
  }
}
struct base_shape_s { rand int area /*#area*/; }
struct square_s : base_shape_s { constraint { super.area /*=area*/ > 0; } }
function point_s make_point /*#make_point*/ ();
component sub_c /*#sub_c*/ { int depth /*#depth*/; }
component pss_top {
  sub_c sub /*#sub*/;
  exec init_up {
    int d = sub /*=sub*/ .depth /*=depth*/;
    int e = make_point /*=make_point*/ ().px /*=px*/;
  }
}
`,
  }));

test('11.3.1.1: a traversal label nested in unlabeled statements constrains the sub-action from outside (modelled on Example 82)', () =>
  expectResolved({
    'ex82.pss': `
component mover_c { action copy_a /*#copy*/ { rand int len /*#len*/; } }
component pss_top {
  mover_c m;
  action chain_a {
    activity {
      repeat (4) {
        select {
          step /*#step*/ : do mover_c::copy_a;
          do mover_c::copy_a;
        }
      }
    }
  }
  action run_a {
    activity {
      do chain_a with { step /*=step*/ .len /*=len*/ > 16; };
    }
  }
}
`,
  }));

test('built-in attributes: comp, uid, instance_id, initial, prev', () =>
  expectResolved({
    'builtins.pss': `
resource chan_r /*#chan_r*/ { rand int prio; constraint { instance_id /*=builtin:instance_id*/ < 4; } }
state power_s /*#power_s*/ {
  constraint initial /*=builtin:initial*/ -> on == 0;
  constraint { prev /*=builtin:prev*/ .on /*=on*/ == 0 -> on == 1; this.prev /*=builtin:prev*/ .on == 0 -> on == 1; }
  rand bit on /*#on*/;
}
component dev_c /*#dev_c*/ {
  int depth /*#depth*/;
  pool [4] chan_r chans;
  bind chans *;
  action op_a /*#op_a*/ {
    lock chan_r ch /*#ch*/;
    input power_s pwr;
    exec body {
      int d = comp /*=builtin:comp*/ .depth /*=depth*/;
      int c = ch /*=ch*/ .instance_id /*=builtin:instance_id*/;
      int u = ch.uid /*=builtin:uid*/ + comp.uid /*=builtin:uid*/;
      bit p = pwr.prev /*=none*/ .on;
      bit i = pwr.initial /*=builtin:initial*/;
    }
  }
}
component pss_top {
  dev_c devs[2];
  action top_a {
    activity {
      do dev_c::op_a with { comp /*=builtin:comp*/ == this.comp /*=builtin:comp*/ ; };
    }
  }
}
`,
  }));

test('templates: parameters bind to the arguments of the instance (design 10), through supertypes, defaults, functions and typedefs', () =>
  expectResolved({
    'tmpl.pss': `
struct base_trait_s { rand int common /*#common*/; }
struct fast_trait_s : base_trait_s { rand int speed /*#speed*/; }
struct slow_trait_s : base_trait_s { rand int delay /*#delay*/; }
struct holder_s<struct T : base_trait_s = slow_trait_s> { rand T item /*#item*/; }
struct pair_s<struct A : base_trait_s, struct B : base_trait_s = fast_trait_s> : holder_s<A> { rand B second /*#second*/; }
component box_c<type V> { function V get /*#get*/ (); }
typedef holder_s<fast_trait_s> fast_holder_t;
struct user_s {
  holder_s<fast_trait_s> h1;
  holder_s<> h2;
  pair_s<slow_trait_s> p;
  fast_holder_t th;
  constraint {
    h1.item /*=item*/ .speed /*=speed*/ > 0;
    h1.item.common /*=common*/ > 0;
    h2.item.delay /*=delay*/ > 0;
    p.item /*=item*/ .delay /*=delay*/ > 0;
    p.second /*=second*/ .speed /*=speed*/ > 0;
    th.item.speed /*=speed*/ > 0;
  }
}
resource fast_r : holder_s<fast_trait_s> {
  constraint { item.speed /*=speed*/ == instance_id; }
}
struct generic_s<struct T : base_trait_s> {
  rand T it;
  constraint { it.common /*=common*/ > 0; it.speed /*=none*/ > 0; }
}
component pss_top {
  box_c<fast_trait_s> box;
  exec init_up { int s = box.get /*=get*/ ().speed /*=speed*/; }
}
`,
  }));

test('10.4.1 c: a bare name given for a template value parameter of enum type is an item of that enum', async () => {
  await expectResolved({
    'targs.pss': `
enum mode_e { SLOW /*#slow*/, FAST /*#fast*/ }
const int WIDTH /*#width*/ = 8;
struct item_s /*#item*/ { }
struct holder_s<mode_e M = SLOW, int W = 4, type T = item_s> { }
component c {
  holder_s<FAST /*=fast*/> a;
  holder_s<SLOW /*=slow*/, WIDTH /*=width*/> b;
  holder_s<FAST /*=fast*/, 2, item_s /*=item*/> d;
  holder_s<FAST, 2, FAST /*=none*/> e;
  holder_s<WIDTH /*=width*/> f;
}
struct derived_s : holder_s<FAST /*=fast*/> { }
typedef holder_s<SLOW /*=slow*/> slow_t;
`,
  });
  const p = await project({
    'regs.pss': `
import std_pkg::*;
import addr_reg_pkg::*;
struct r1_s : packed_s<> { bit[32] v; }
pure component my_reg_c : reg_c<r1_s, READONLY /*=core*/, 32> { }
pure component group_c : reg_group_c { reg_c<r1_s, READWRITE /*=core*/, 32> r; }
`,
  }, { core: true });
  const bad = check(p);
  assert.deepEqual(bad, [], '\n' + bad.join('\n'));
});

test('10.3: a template parameter as the supertype binds to the instance argument', () =>
  expectResolved({
    'tsuper.pss': `
struct first_s { rand int attr /*#attr*/; }
struct wrap_s <struct T> : T { }
struct user_s {
  rand wrap_s<first_s> w;
  constraint w.attr /*=attr*/ > 0;
}
`,
  }));

test('16.4: object bindings name action types through component instances, and fields of those types', () =>
  expectResolved({
    'bind.pss': `
buffer buf_s { }
component inner_c {
  pool buf_s bufs /*#bufs*/;
  action mover_a /*#mover*/ { input buf_s src /*#src*/; output buf_s dst /*#dst*/; }
}
component outer_c {
  inner_c sub /*#sub*/;
  pool buf_s mine /*#mine*/;
  action local_a /*#local*/ { output buf_s out /*#out*/; }
  bind mine /*=mine*/ { inner_c /*=inner*/::mover_a /*=mover*/.src /*=src*/, sub /*=sub*/.mover_a /*=mover*/.dst /*=dst*/, local_a /*=local*/.out /*=out*/, local_a.nope /*=none*/ };
  bind sub /*=sub*/.bufs /*=bufs*/ *;
}
`.replace('component inner_c {', 'component inner_c /*#inner*/ {'),
  }));

test('13.4.6: names in the with constraints of randomize are found in the randomized variables (as in Example 161)', () =>
  expectResolved({
    'rand.pss': `
struct pair_s { rand int x /*#x*/; rand int y /*#y*/; }
component pss_top {
action top_a {
  rand int limit /*#limit*/;
  exec post_solve {
    pair_s p /*#p*/;
    randomize p /*=p*/ with { x /*=x*/ < limit /*=limit*/; p /*=p*/.y /*=y*/ > 0; };
    randomize p with { nothing_here /*=none*/ > 0; };
  }
}
}
`,
  }));

test('19.1: names in an inline covergroup are its own coverpoints', () =>
  expectResolved({
    'cg.pss': `
struct s {
  rand bit[4] a, b;
  covergroup {
    cpa /*#cpa*/ : coverpoint a;
    cpb /*#cpb*/ : coverpoint b;
    both : cross cpa /*=cpa*/, cpb /*=cpb*/;
  } cov;
}
`,
  }));

test('7.13, 15.2: the names of annotation parameters and covergroup port maps are fields of that annotation or covergroup', () =>
  expectResolved({
    'ann.pss': `
const int text = 0;
annotation note_a { string text /*#text*/; int level /*#level*/; }
covergroup cg_c (int v /*#v*/) { cp : coverpoint v; }
component c {
  @note_a {.text /*=text*/ = "x", .level /*=level*/ = 2}
  action a {
    rand int count;
    cg_c cov (.v /*=v*/ (count));
  }
}
`,
  }));
