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
 * Tests of semantic tokens (src/intellisense/semanticTokens.ts): what each
 * name is and how it is used, inactive `compile if` branches, the LSP
 * encoding (UTF-16 columns), range and delta requests, and a run over real
 * code that checks the tokens are sorted, single-line and never overlap.
 */

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { corpusInputs } from '../walker/inputs';
import { setup, type Setup } from './harness';
import { modifierNames, semanticTokens, TOKEN_MODIFIERS, TOKEN_SUPER_TYPES, TOKEN_TYPES, tokenEdits } from '../../src/intellisense/semanticTokens';
import type { SemanticTokens, SemanticTokensDelta } from '../../src/intellisense/protocol';

/** `name type mod,mod` for every token of the file. */
async function described(src: string, opts: { core?: boolean } = {}): Promise<string[]> {
  const s = await setup({ 'test.pss': src }, opts);
  return semanticTokens(s.engine, s.ids.get('test.pss')!).map((t) => `${src.slice(t.start, t.end)} ${t.type}${t.mods ? ' ' + modifierNames(t.mods).join(',') : ''}`.trimEnd());
}

const has = (got: string[], ...want: string[]) => {
  for (const w of want) assert.ok(got.includes(w), `missing "${w}" in:\n  ${got.join('\n  ')}`);
};

test('types: packages, components, actions, struct flavours, enums, functions, template parameters, labels', async () => {
  const got = await described(`
package util_p {
  function int twice(int x);
  const int K = 2;
}
enum mode_e { IDLE, RUN }
typedef bit[8] byte_t;
struct cfg_s <int W = 8, type T = byte_t> { rand bit[W] lanes; T extra; }
buffer data_b { rand int size; }
stream pkt_s { }
state phase_s { }
resource ch_r { }
component top_c {
  cfg_s cfg;
  pool data_b bufs;
  function void note(string msg);
  monitor watch_m { }
  covergroup cg_c (int v) { cp_v : coverpoint v; }
  action go_a {
    output data_b out_b;
    lock ch_r ch;
    rand mode_e m;
    activity { step1: do go_a; }
    exec post_solve {
      int local_v = util_p::twice(util_p::K);
      foreach (cfg.lanes[i]) { local_v = i; }
    }
  }
}
`);
  has(got,
    'util_p namespace declaration', 'twice function declaration', 'x parameter declaration', 'K variable declaration,readonly',
    'mode_e enum declaration', 'IDLE enumMember declaration', 'byte_t type declaration',
    'cfg_s struct declaration', 'W typeParameter declaration,readonly', 'T typeParameter declaration', 'W typeParameter readonly', 'T typeParameter',
    'lanes property declaration,random', 'data_b buffer declaration', 'pkt_s stream declaration', 'phase_s state declaration', 'ch_r resource declaration',
    'top_c component declaration', 'cfg property declaration,structTyped', 'bufs property declaration,flowObjectTyped', 'note method declaration',
    'watch_m monitor declaration', 'cg_c covergroup declaration', 'v parameter declaration', 'cp_v coverpoint declaration',
    'go_a action declaration', 'out_b property declaration,flowObjectTyped', 'ch property declaration,resourceTyped', 'step1 label declaration', 'go_a action',
    'local_v variable declaration', 'util_p namespace', 'twice function', 'K variable readonly', 'i variable declaration', 'i variable',
  );
});

test('modifiers: writes, constants, static, abstract, deprecated in the doc comment', async () => {
  const got = await described(`
/** Old.
 * @deprecated use new_f */
function int old_f();
component c {
  static const int MAX = 4;
  abstract action base_a { }
  action a : base_a {
    rand int n;
    exec post_solve {
      int v = old_f();
      v = MAX;
      v += n;
      n = v;
    }
  }
}
`);
  has(got, 'old_f function declaration,deprecated', 'old_f function deprecated', 'MAX property declaration,readonly,static', 'MAX property readonly,static',
    'base_a action declaration,abstract', 'base_a action abstract', 'v variable modification', 'n property modification,random', 'n property random');
  assert.equal(got.filter((g) => g === 'v variable modification').length, 2, 'v = and v += write; the initializer is the declaration');
});

test('annotations, built-in attributes and methods, the core library', async () => {
  const got = await described(`
import std_pkg::*;
annotation note_a { string text; }
component c {
  @note_a {.text = "x"}
  action a {
    exec post_solve {
      bit[32] id = uid;
      string t = "abc";
      int n = t.size();
      message(LOW, "n=", n);
    }
  }
}
`, { core: true });
  has(got, 'std_pkg namespace defaultLibrary', 'note_a decorator declaration', 'note_a decorator', 'text property', 'uid property readonly,defaultLibrary', 'size method defaultLibrary',
    'message function defaultLibrary', 'LOW enumMember defaultLibrary');
});

test('inactive compile if branches: one comment token per line, nothing else inside; undecided conditions keep both', async () => {
  const src = `
const bool FAST = false;
struct s {
  int v;
  exec post_solve {
    compile if (FAST) {
      v = 1;
      v = 2;
    } else {
      v = 3;
    }
  }
}
`;
  const got = await described(src);
  assert.deepEqual(got.filter((g) => g.includes('inactive')), ['{ comment inactive', 'v = 1; comment inactive', 'v = 2; comment inactive', '} comment inactive']);
  assert.equal(got.filter((g) => g === 'v property modification').length, 1, 'only v = 3 is active: ' + got.join(' | '));
  const nested = await described('const bool A = false;\nstruct s { int v; exec post_solve {\n  compile if (A) {\n    compile if (A) { v = 1; }\n  }\n} }\n');
  assert.deepEqual(nested.filter((g) => g.includes('inactive')), ['{ comment inactive', 'compile if (A) { v = 1; } comment inactive', '} comment inactive'], 'the outer branch covers the inner');
  const undecided = await described('struct s { int v; exec post_solve { compile if (OTHER) { v = 1; } else { v = 2; } } }');
  assert.ok(!undecided.some((g) => g.includes('inactive')) && undecided.filter((g) => g === 'v property modification').length === 2, undecided.join(' | '));
});

/** Back from the relative form to `line:char:length:type:mods`. */
function decode(s: Setup, data: number[]): string[] {
  const legend = s.engine.semanticTokensLegend();
  const out: string[] = [];
  let line = 0;
  let char = 0;
  for (let i = 0; i < data.length; i += 5) {
    line += data[i]!;
    char = data[i]! ? data[i + 1]! : char + data[i + 1]!;
    out.push(`${line}:${char}:${data[i + 2]}:${legend.tokenTypes[data[i + 3]!]}:${data[i + 4]}`);
  }
  return out;
}

test('encoding: lines and UTF-16 columns relative to the token before', async () => {
  const src = 'struct s {\n  string t = "é😀"; int n = t.size();\n  int m;\n}\n';
  const s = await setup({ 'test.pss': src });
  const got = decode(s, s.engine.semanticTokens(s.ids.get('test.pss')!).data);
  // "😀" is two UTF-16 units: `n` is at column 24, not 23.
  assert.deepEqual(got, ['0:7:1:struct:1', '1:9:1:property:1', '1:24:1:property:1', '1:28:1:property:0', '1:30:4:method:64', '2:6:1:property:1']);
});

test('range: only the tokens inside, the first one at its absolute line', async () => {
  const src = 'struct s {\n  int a;\n  int b;\n  int c;\n}\n';
  const s = await setup({ 'test.pss': src });
  const r = s.engine.semanticTokensRange(s.ids.get('test.pss')!, src.indexOf('int b'), src.indexOf('int c'));
  assert.equal(r.resultId, undefined);
  assert.deepEqual(decode(s, r.data), ['2:6:1:property:1']);
});

test('delta: edits that turn the last result into the new one; a stale result id gets full tokens', async () => {
  const before = 'struct s {\n  int a;\n  int b;\n}\n';
  const s = await setup({ 'test.pss': before });
  const id = s.ids.get('test.pss')!;
  const first = s.engine.semanticTokens(id);
  // Change the file: `b` becomes a static constant (its modifiers change), then ask for the delta.
  const after = 'struct s {\n  int a;\n  static const int bb = 1;\n}\n';
  const fresh = await setup({ 'test.pss': after });
  const expected = fresh.engine.semanticTokens(fresh.ids.get('test.pss')!).data;
  const { getParser } = await import('../walker/helpers');
  const { summarizeWithRecovery } = await import('../../src/walker/recovery');
  const parser = await getParser();
  const tree = parser.parse(after);
  s.index.setFile('test.pss', summarizeWithRecovery(parser, tree, after));
  s.typer.setTree(id, tree);
  s.texts.set('test.pss', after);
  (s.engine as unknown as { texts: (f: number) => string }).texts = () => after;
  const d = s.engine.semanticTokensDelta(id, first.resultId!) as SemanticTokensDelta;
  assert.ok(d.edits, 'a delta');
  assert.notEqual(d.resultId, first.resultId);
  const applied = [...first.data];
  for (const e of [...d.edits].reverse()) applied.splice(e.start, e.deleteCount, ...(e.data ?? []));
  assert.deepEqual(applied, expected);
  for (const e of d.edits) assert.equal(e.start % 5, 0, 'edits start on a token');
  const stale = s.engine.semanticTokensDelta(id, first.resultId!) as SemanticTokens;
  assert.deepEqual(stale.data, expected, 'the previous id is no longer the last one');
  assert.deepEqual(tokenEdits([0, 1, 1, 0, 0], [0, 1, 1, 0, 0]), []);
});

test('legend: every PSS type falls back to a standard one, and the standard legend folds them', async () => {
  const standard = ['namespace', 'type', 'class', 'enum', 'interface', 'struct', 'typeParameter', 'parameter', 'variable', 'property', 'enumMember', 'event', 'function', 'method', 'macro', 'keyword', 'modifier', 'comment', 'string', 'number', 'regexp', 'operator', 'decorator', 'label'];
  for (const t of TOKEN_TYPES) assert.ok(standard.includes(TOKEN_SUPER_TYPES[t] ?? t), t);
  assert.ok(TOKEN_MODIFIERS.length <= 31);
  const s = await setup({ 'test.pss': 'component c { action a { } }\n' }, { standardTokenTypes: true });
  const legend = s.engine.semanticTokensLegend();
  assert.ok(legend.tokenTypes.every((t) => standard.includes(t)), legend.tokenTypes.join(' '));
  assert.deepEqual(decode(s, s.engine.semanticTokens(s.ids.get('test.pss')!).data), ['0:10:1:class:1', '0:21:1:class:1']);
});

const GOLDEN = path.join(__dirname, '..', '..', '..', 'test', 'walker', 'golden');

test('package paths: each part is a namespace, the last one declared', async () => {
  has(await described('package soc :: io { }\n'), 'soc namespace', 'io namespace declaration');
});

test('real code: sorted, single-line, non-empty and non-overlapping tokens, and no throws', async () => {
  const inputs = [
    ...(fs.existsSync(GOLDEN) ? fs.readdirSync(GOLDEN).filter((f) => f.endsWith('.pss')).map((f) => ({ name: f, text: fs.readFileSync(path.join(GOLDEN, f), 'utf8') })) : []),
    ...corpusInputs(),
  ];
  let count = 0;
  for (const input of inputs) {
    const s = await setup({ [input.name]: input.text }, { core: true });
    const id = s.ids.get(input.name)!;
    const tokens = semanticTokens(s.engine, id);
    let last = -1;
    for (const t of tokens) {
      const word = input.text.slice(t.start, t.end);
      assert.ok(t.end > t.start && t.start >= last, `${input.name}: ${t.start} after ${last}`);
      assert.ok(!word.includes('\n'), `${input.name}: multi-line token ${JSON.stringify(word)}`);
      if (t.type !== 'comment') assert.match(word, /^([A-Za-z_][A-Za-z0-9_]*|\\\S+)$/, `${input.name}: ${JSON.stringify(word)} as ${t.type}`); // plain or escaped (\bus+index)
      last = t.end;
    }
    const full = s.engine.semanticTokens(id).data;
    assert.equal(full.length, tokens.length * 5);
    count += tokens.length;
  }
  assert.ok(count > 800, `${count} tokens`);
});

test('modifiers: rand fields, and the kind of type each field, handle, variable or parameter holds', async () => {
  const got = await described(`
enum mode_e { IDLE, RUN }
struct cfg_s { rand int n; }
buffer data_b { }
resource ch_r { }
component sub_c { }
component top_c {
  sub_c sub;
  pool data_b bufs;
  action leaf_a { }
  action go_a {
    rand mode_e m;
    rand cfg_s cfg;
    mode_e plain;
    list<int> nums;
    input data_b in_b;
    lock ch_r ch;
    leaf_a step;
    activity { step; }
    exec post_solve { int v = cfg.n; plain = m; }
    function void use_f(mode_e arg) { }
  }
}
`);
  has(got,
    'm property declaration,random,enumTyped',
    'cfg property declaration,random,structTyped',
    'plain property declaration,enumTyped',
    'nums property declaration,collectionTyped',
    'in_b property declaration,flowObjectTyped',
    'ch property declaration,resourceTyped',
    'step property declaration,actionTyped',
    'sub property declaration,componentTyped',
    'bufs property declaration,flowObjectTyped',
    'arg parameter declaration,enumTyped',
    'v variable declaration',
    // References carry the same modifiers, plus modification where written.
    'cfg property random,structTyped',
    'n property random',
    'plain property modification,enumTyped',
    'm property random,enumTyped',
  );
});

test('modifiers: comp is a component handle', async () => {
  const got = await described('component c_c { action a_a { exec post_solve { int x = comp.k; } } int k; }\n');
  has(got, 'comp variable readonly,defaultLibrary,componentTyped');
});

test('lexical tokens: keywords, literals, operators and comments, one per line, only when asked for', async () => {
  const src = 'struct s {\n  // note\n  rand bit[8] n = 8\'hF0; ///< doc\n  string t = """a\n  b""";\n  constraint { n > 2; }\n}\n';
  const s = await setup({ 'test.pss': src });
  const file = s.ids.get('test.pss')!;
  const words = (lexical: boolean) => semanticTokens(s.engine, file, 0, Infinity, lexical).map((t) => `${src.slice(t.start, t.end)} ${t.type}`);
  assert.ok(!words(false).some((w) => /keyword|string|number|operator/.test(w)), 'names only by default');
  const got = words(true);
  has(got, 'struct keyword', '// note comment', 'rand keyword', 'bit keyword', "8'hF0 number", '///< doc comment', 'string keyword',
    '""" string', 'a string', 'b string', '= operator', 'constraint keyword', '> operator', '2 number', 'n property', 's struct');
  assert.ok(!got.some((w) => /^[{}();,[\]] /.test(w)), 'no punctuation: ' + got.join(' | '));
});
