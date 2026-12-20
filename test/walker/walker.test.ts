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
 * Unit tests of the walker: one rule per test, with exact expected values.
 * The golden tests (golden.test.ts) cover whole files; these pin the rules
 * other parts of the language server rely on.
 */

import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { chains, decl, declsNamed, getParser, refs, scopeKind, summarizeRecovered, summarizeText } from './helpers';
import { lineCol, Mod, RefFlag, refAt, Role } from '../../src/walker/summary';
import { summarizeWithRecovery } from '../../src/walker/recovery';

// ------------------------------------------------------------------ references

test('a chain marks its earlier elements STEP and its last one with the role', async () => {
  const { s } = await summarizeText('component c { exec body { a.b.c = 1; x += 2; f(y).g(); } }');
  assert.deepEqual(chains(s).sort(), ['a.b.c:WRITE', 'f.g:CALL', 'x:READ_WRITE', 'y:READ'].sort());
  const r = refs(s);
  assert.deepEqual(r.filter((x) => x.name === 'a' || x.name === 'b').map((x) => x.roleName), ['STEP', 'STEP']);
  const f = r.find((x) => x.name === 'f')!;
  assert.equal(f.roleName, 'STEP');
  assert.ok(f.flags & RefFlag.CALLED, 'f(...) is called even in the middle of a chain');
});

test('namespace steps are flagged, and a leading :: is global', async () => {
  const { s } = await summarizeText('component c { ::p::q::T f; }');
  const r = refs(s);
  assert.deepEqual(r.map((x) => [x.name, x.roleName]), [['p', 'STEP'], ['q', 'STEP'], ['T', 'TYPE']]);
  assert.ok(r[0]!.flags & RefFlag.GLOBAL);
  assert.ok(r[0]!.flags & RefFlag.NS && r[1]!.flags & RefFlag.NS && !(r[2]!.flags & RefFlag.NS));
});

test('indexing is flagged and the index expression is read', async () => {
  const { s } = await summarizeText('component c { exec body { a[i].v = 1; } }');
  const r = refs(s);
  assert.ok(r.find((x) => x.name === 'a')!.flags & RefFlag.INDEXED);
  assert.equal(r.find((x) => x.name === 'i')!.roleName, 'READ');
  assert.deepEqual(chains(s).sort(), ['a.v:WRITE', 'i:READ']);
});

test('activity roles: traversal by type and by handle, labels, binds', async () => {
  const { s } = await summarizeText(`component c {
    buffer b_s { }
    action a_a { output b_s o; }
    action r_a { a_a h; activity { h; do a_a; parallel join_branch (L) { L: h; } bind h.o h.o; } } }`);
  const c = chains(s);
  for (const x of ['h:TRAVERSE_HANDLE', 'a_a:TRAVERSE', 'L:LABEL', 'h.o:BIND']) assert.ok(c.includes(x), x);
});

test('template references in triple-quoted strings only', async () => {
  const { s } = await summarizeText('component c { int n; exec body C = """{{n}}"""; exec header C = "{{n}}"; }');
  const r = refs(s).filter((x) => x.name === 'n');
  assert.equal(r.length, 1);
  assert.ok(r[0]!.flags & RefFlag.TEMPLATE);
});

test('constraint references are flagged', async () => {
  const { s } = await summarizeText('struct s { rand int a; constraint { a > 1; } }');
  assert.ok(refs(s).find((x) => x.name === 'a')!.flags & RefFlag.CONSTRAINT);
});

test('refAt finds the reference under an offset', async () => {
  const text = 'component c { exec body { counter = 1; } }';
  const { s } = await summarizeText(text);
  const at = text.indexOf('counter') + 3;
  const row = refAt(s, at);
  assert.ok(row >= 0);
  assert.equal(s.strings[s.refs.name[row]!], 'counter');
  assert.equal(refAt(s, text.indexOf('exec')), -1);
});

// ------------------------------------------------------------------ declarations

test('field types, domains, modifiers and values', async () => {
  const { s } = await summarizeText('struct s { rand bit[8] in [0..3] a = 2; static const int K = 4 * 2; private: string t; }');
  const a = decl(s, 'a');
  assert.deepEqual(a.type, { k: 'bit', width: { start: a.type!.k === 'bit' ? a.type!.width!.start : 0, end: a.type!.k === 'bit' ? a.type!.width!.end : 0, text: '8', const: 8n }, domain: (a.type as { domain: unknown }).domain });
  assert.ok(a.mods & Mod.RAND);
  assert.equal(a.value!.const, 2n);
  const k = decl(s, 'K');
  assert.ok(k.mods & Mod.STATIC && k.mods & Mod.CONST);
  assert.equal(k.value!.const, 8n);
  assert.ok(decl(s, 't').mods & Mod.PRIVATE);
});

test('functions keep parameter order, directions, defaults and the return type', async () => {
  const { s } = await summarizeText('function bit[4] f(input int a, output bool b, int c = 3, string ... rest);');
  const f = decl(s, 'f');
  assert.equal(f.type!.k, 'bit');
  assert.deepEqual(f.params!.map((p) => s.decls[p]!.name), ['a', 'b', 'c', 'rest']);
  assert.ok(decl(s, 'a').mods & Mod.INPUT);
  assert.ok(decl(s, 'b').mods & Mod.OUTPUT);
  assert.equal(decl(s, 'c').value!.const, 3n);
  assert.ok(decl(s, 'rest').mods & Mod.VARARGS);
});

test('locals in bodies are not interface declarations; fields are', async () => {
  const { s } = await summarizeText('component c { int f; exec body { int l = 1; } function void g() { int m; } }');
  assert.ok(decl(s, 'f').iface >= 0);
  assert.equal(decl(s, 'l').iface, -1);
  assert.equal(decl(s, 'm').iface, -1);
});

test('foreach iterators and indexes are local and carry their collection', async () => {
  const { s } = await summarizeText('component c { list<int> xs; action a { activity { foreach (e : comp.xs[i]) { } } } }');
  for (const n of ['e', 'i']) {
    const d = decl(s, n);
    assert.equal(d.iface, -1, n);
    assert.equal(d.value!.text, 'comp.xs', n);
    assert.equal(d.type, undefined, `${n}: typed from the collection by the resolver`);
  }
});

test('repeat and replicate indexes are int', async () => {
  const { s } = await summarizeText('action a { activity { repeat (i : 3) { } replicate (j : 2) { } } }');
  assert.deepEqual(decl(s, 'i').type, { k: 'int' });
  assert.deepEqual(decl(s, 'j').type, { k: 'int' });
});

test('a label owns the scope of exactly the statement it labels', async () => {
  const { s } = await summarizeText('action a { activity { L: if (x) { } else { } S: sequence { } R: replicate (2) E[]: { } } }');
  const owner = (n: string) => s.scopes.filter((sc) => sc.decl >= 0 && s.decls[sc.decl]!.name === n).map((sc) => sc.kind + (sc.detail ? `(${sc.detail})` : ''));
  assert.deepEqual(owner('L'), [], 'an if statement opens no scope; its branches are not the label\'s');
  assert.deepEqual(owner('S'), ['block(sequence)']);
  assert.deepEqual(owner('R'), ['replicate']);
  assert.deepEqual(owner('E'), ['block(sequence)']);
  assert.equal(decl(s, 'E').detail, 'replicate');
});

test('package paths, nested packages and the pkg of extensions', async () => {
  const { s } = await summarizeText('package a::b { package c { struct t { } } extend struct t { } }');
  assert.equal(s.scopes[decl(s, 't').scope]!.pkg, 'a::b::c');
  assert.deepEqual(s.extensions.map((e) => e.pkg), ['a::b']);
});

test('imports: wildcard, explicit, alias', async () => {
  const { s } = await summarizeText('package p { import q::*; import r::T; import ::s as z; }');
  assert.deepEqual(s.imports.map((i) => [i.kind, i.path.map((p) => p.name).join('::'), i.global, i.alias ?? '']), [
    ['wildcard', 'q', false, ''], ['explicit', 'r::T', false, ''], ['alias', 's', true, 'z'],
  ]);
  assert.equal(decl(s, 'z').kind, 'packageAlias');
});

test('compile if: both branches, nested conditions, local conditions', async () => {
  const { s } = await summarizeText('compile if (A) { struct x { } } else { struct x { } } compile if (B) { compile if (C) { struct y { } } } function void f() { compile if (D) { int z; } }');
  assert.deepEqual(declsNamed(s, 'x').map((d) => [d.cond, d.branch]), [[0, true], [0, false]]);
  assert.equal(s.conditions[2]!.parent, 1);
  assert.equal(decl(s, 'y').cond, 2);
  assert.equal(s.conditions[3]!.iface, false);
});

test('misplaced declarations are kept, flagged and reported', async () => {
  const { s } = await summarizeText('struct s { action a { } }');
  assert.equal(decl(s, 'a').misplaced, true);
  assert.deepEqual(s.diagnostics.map((d) => [d.code, d.message]), [['misplaced', 'An action declaration is not allowed here']]);
});

// ------------------------------------------------------------------ doc comments

test('doc comments: leading runs attach, a blank line detaches, trailing //!< attaches to all names', async () => {
  const text = `component c {
  /// lead 1
  /// lead 2
  int a;

  // detached

  int b;
  int t1, t2; //!< both
  int d; // plain trailing: not attached
}`;
  const { s } = await summarizeText(text);
  const doc = (n: string) => { const d = decl(s, n).doc; return d ? text.slice(d[0], d[1]) : undefined; };
  assert.equal(doc('a'), '/// lead 1\n  /// lead 2');
  assert.equal(doc('b'), undefined);
  assert.equal(doc('t1'), '//!< both');
  assert.equal(doc('t2'), '//!< both');
  assert.equal(doc('d'), undefined);
});

test('comments aligned under a trailing comment continue it; one at the code\'s indentation documents the next item', async () => {
  const text = `component c {
  int a; // trailing, continued
         // on this line
  int b;
  int e; //!< doc of e,
         //!< continued
  int f; // trailing
  // doc of g
  int g;
}`;
  const { s } = await summarizeText(text);
  const doc = (n: string) => { const d = decl(s, n).doc; return d ? text.slice(d[0], d[1]) : undefined; };
  assert.equal(doc('b'), undefined);
  assert.equal(doc('e'), '//!< doc of e,\n         //!< continued');
  assert.equal(doc('g'), '// doc of g');
});

test('a comment above a loop is not the loop variable\'s doc', async () => {
  const { s } = await summarizeText('component c { exec body {\n  // loop\n  repeat (i : 2) { }\n} }');
  assert.equal(decl(s, 'i').doc, undefined);
});

// ------------------------------------------------------------------ positions

test('positions are UTF-16 offsets that slice the text', async () => {
  const text = '/* “q” \u{1F600} */ component c { int x; }';
  const { s } = await summarizeText(text);
  const x = decl(s, 'x');
  assert.equal(text.slice(x.nameStart, x.nameEnd), 'x');
});

test('line starts handle \\n, \\r\\n and a lone \\r', async () => {
  const text = 'component a { }\r\ncomponent b { }\rcomponent c { }\n';
  const { s } = await summarizeText(text);
  assert.deepEqual([...s.lineStarts], [0, 17, 33, 49]);
  assert.deepEqual(lineCol(s, decl(s, 'c').nameStart), { line: 2, character: 10 });
});

// ------------------------------------------------------------------ interface hash

async function hash(text: string): Promise<string> {
  return (await summarizeText(text)).s.interfaceHash;
}

test('the interface hash ignores bodies, comments and moved text', async () => {
  const base = await hash('component c { int f; exec body { int l = 1; } function void g() { int m; } }');
  for (const v of [
    'component c { int f; exec body { int l = 2; l += 1; } function void g() { int m; } }',
    '// new comment\n\n\ncomponent c {\n  int f;\n  exec body { int l = 1; }\n  function void g() { int m; } }',
    'component c { int f; exec body { int l = 1; } function void g() { int m; compile if (X) { int q; } } }',
  ]) assert.equal(await hash(v), base, v);
});

test('the interface hash changes with what other files can see', async () => {
  const base = await hash('package p { struct c { int f; } }');
  for (const v of [
    'package p { struct c { int g; } }',
    'package p { struct c { bit f; } }',
    'package p { struct c { rand int f; } }',
    'package p { struct c { int f = 1; } }',
    'package p { struct c { int f; } import q::*; }',
    'package p { struct c { int f; } extend struct c { } }',
    'package p { compile if (X) { struct c { int f; } } }',
    'package r { struct c { int f; } }',
    'package p { buffer c { int f; } }',
  ]) assert.notEqual(await hash(v), base, v);
});

// ------------------------------------------------------------------ robustness

test('very long and very deep expressions do not overflow', async () => {
  const long = 'component c { int x = ' + Array(20000).fill('a').join(' + ') + '; }';
  const { s } = await summarizeText(long);
  assert.equal(refs(s).length, 20000);
  const deep = 'component c { int x = ' + '('.repeat(3000) + 'a' + ')'.repeat(3000) + '; }';
  const d = (await summarizeText(deep)).s;
  assert.ok(d.decls.length >= 2);
});

test('recovery: an unfinished statement does not lose the file', async () => {
  const text = 'component c {\n  action a {\n    exec body {\n      int first = 1;\n      first = f(first, \n    }\n  }\n  action b { }\n}\n';
  const plain = (await summarizeText(text)).s;
  assert.equal(declsNamed(plain, 'c').length, 0, 'tree-sitter alone loses component c here');
  const at = text.indexOf('first = f');
  const { s } = await summarizeRecovered(text, { edited: { start: at, end: at + 10 } });
  assert.equal(scopeKind(s, decl(s, 'a')), 'component');
  assert.equal(scopeKind(s, decl(s, 'b')), 'component');
  assert.equal(scopeKind(s, decl(s, 'first')), 'exec');
  assert.equal(s.repaired!.length, 1);
  assert.equal(text.slice(s.repaired![0]![0], s.repaired![0]![1]).trim(), 'first = f(first,');
  assert.deepEqual(s.diagnostics.map((d) => d.message), ["Unfinished statement 'first = f(first,'"]);
});

test('recovery leaves local mistakes alone', async () => {
  const p = await getParser();
  const text = 'component c { int x = ; int y; }';
  const s = summarizeWithRecovery(p, p.parse(text), text);
  assert.equal(s.repaired, undefined);
  assert.ok(declsNamed(s, 'y').length === 1);
});

test('declarations inside ERROR nodes are never interface declarations', async () => {
  const { s } = await summarizeText('component c { exec body { int l = f(1, }\n action b { } }');
  for (const d of s.decls) if (d.name === 'l') assert.equal(d.iface, -1);
});

test('rand on a component field gets a message with its cause (LRM 9.1.4.1 a), the field is still declared', async () => {
  for (const src of ['component c {\n  rand int x;\n}\n', 'component c {\n  public rand int x;\n}\n', 'extend component c {\n  rand int x;\n}\n']) {
    const { s } = await summarizeText(src);
    assert.deepEqual(s.diagnostics.map((d) => [d.code, src.slice(d.start, d.end)]), [['misplaced', 'rand']], src);
    assert.match(s.diagnostics[0]!.message, /component fields are not random \(LRM 9\.1\.4\.1 a\)/);
    assert.equal(declsNamed(s, 'x').length, 1);
  }
  // Elsewhere rand is legal, and other errors keep the plain message.
  assert.deepEqual((await summarizeText('struct s { rand int x; }\n')).s.diagnostics, []);
  assert.match((await summarizeText('component c {\n  int + x;\n}\n')).s.diagnostics[0]!.message, /^Syntax error/);
});
