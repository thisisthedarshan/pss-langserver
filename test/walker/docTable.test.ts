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
 * Tests of the doc table (src/walker/docTable.ts) and its Markdown
 * (src/walker/docRender.ts): linking, the queries behind hover, go to
 * definition, rename and signature help, doc problems, and an audit over
 * every input at hand plus random comments.
 */

import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { decl, getParser, summarizeText } from './helpers';
import { corpusInputs, labInputs, lrmInputs, type Input } from './inputs';
import { buildDocTable, docEntryOf, docHitAt, docRefsTo, hintNumber, hintsOf, paramDocOf, paramOwner, type DocTable } from '../../src/walker/docTable';
import { completionDetail, declMarkdown, memberMarkdown, paramMarkdown, signatureDocs } from '../../src/walker/docRender';
import { summarize } from '../../src/walker/pssWalker';
import type { FileSummary } from '../../src/walker/summary';

async function table(text: string): Promise<{ s: FileSummary; t: DocTable }> {
  const { s } = await summarizeText(text);
  return { s, t: buildDocTable(s, text) };
}

const row = (s: FileSummary, name: string, kind?: string) => s.decls.findIndex((d) => d.name === name && (!kind || d.kind === kind));

const FN = `package p {
  /**
   * Copies. Uses @p len and @a src.
   * @param[in] src the source
   * @param len the length @default 64 @range 1..4096
   * @see helper, q::other
   * @copydoc base_fn
   */
  function void copy(int src,
                     int len = 64,  ///< own doc of len
                     int extra);
  function void helper();
}`;

test('entries link to their declarations; @param names link to the parameters', async () => {
  const { s, t } = await table(FN);
  const e = docEntryOf(t, row(s, 'copy'))!;
  assert.deepEqual(e.decls, [row(s, 'copy')]);
  assert.deepEqual(e.paramDecls, [row(s, 'src', 'parameter'), row(s, 'len', 'parameter')]);
  assert.equal(docEntryOf(t, row(s, 'helper')), undefined);
  assert.equal(paramOwner(s, row(s, 'len', 'parameter')), row(s, 'copy'));
  assert.equal(paramOwner(s, row(s, 'copy')), -1);
});

test('paramDocOf: the function\'s @param and the parameter\'s own comment', async () => {
  const { s, t } = await table(FN);
  const len = paramDocOf(t, s, row(s, 'len', 'parameter'))!;
  assert.equal(len.param!.description, 'the length');
  assert.equal(len.param!.default!.text, '64');
  assert.equal(len.own!.doc.brief, 'own doc of len');
  assert.equal(paramDocOf(t, s, row(s, 'extra', 'parameter')), undefined);
  assert.equal(paramDocOf(t, s, row(s, 'copy')), undefined, 'not a parameter');
  assert.equal(paramMarkdown(t, s, row(s, 'len', 'parameter')), 'the length\n\nDefault: `64` · Range: `1..4096`\n\nown doc of len');
  assert.equal(paramMarkdown(t, s, row(s, 'src', 'parameter')), '*(in)* the source');
});

test('docHitAt: @param names, @p and @a words resolve to the parameter; @see, @copydoc give a name and a scope', async () => {
  const { s, t } = await table(FN);
  const at = (needle: string, nth = 0) => {
    let i = -1;
    for (let k = 0; k <= nth; k++) i = FN.indexOf(needle, i + 1);
    return i;
  };
  const copy = s.decls[row(s, 'copy')]!;
  const hit = (o: number) => docHitAt(t, s, o)!;
  assert.deepEqual([hit(at('src the')).kind, hit(at('src the')).decl], ['param', row(s, 'src', 'parameter')]);
  assert.deepEqual([hit(at('len and')).kind, hit(at('len and')).decl], ['p', row(s, 'len', 'parameter')]);
  assert.deepEqual([hit(at('src.')).kind, hit(at('src.')).decl], ['a', row(s, 'src', 'parameter')]);
  const see = hit(at('helper,') + 2);
  assert.deepEqual([see.kind, see.name, see.decl, see.scope], ['see', 'helper', -1, copy.body]);
  assert.deepEqual([hit(at('q::other')).name, hit(at('base_fn')).kind], ['q::other', 'copydoc']);
  // the end of a name still hits it; text that names nothing does not
  assert.equal(hit(at('src the') + 3).name, 'src');
  assert.equal(docHitAt(t, s, at('Copies')), undefined);
  assert.equal(docHitAt(t, s, at('function void helper')), undefined);
});

test('docRefsTo: every comment range naming a parameter (for rename and highlights)', async () => {
  const { s, t } = await table(FN);
  const names = docRefsTo(t, s, row(s, 'len', 'parameter')).map((r) => FN.slice(r.start, r.end) + '@' + r.start);
  assert.deepEqual(names, [`len@${FN.indexOf('len and')}`, `len@${FN.indexOf('len the')}`]);
  assert.deepEqual(docRefsTo(t, s, row(s, 'extra', 'parameter')), []);
});

test('signatureDocs: the function without its params, then each parameter in order', async () => {
  const { s, t } = await table(FN);
  const sig = signatureDocs(t, s, row(s, 'copy'));
  assert.ok(sig.documentation!.startsWith('Copies.'));
  assert.ok(!sig.documentation!.includes('**Parameters**'));
  assert.deepEqual(sig.params.map((p) => p?.split('\n')[0]), ['*(in)* the source', 'the length', undefined]);
  assert.deepEqual(signatureDocs(t, s, row(s, 'helper')), { params: [] });
});

test('completionDetail and declMarkdown', async () => {
  const { s, t } = await table(FN);
  assert.equal(completionDetail(t, row(s, 'copy')), 'Copies.');
  assert.equal(completionDetail(t, row(s, 'helper')), undefined);
  assert.match(declMarkdown(t, row(s, 'copy'))!, /\*\*Parameters\*\*\n- `src` \*\(in\)\* — the source\n- `len` — the length · Default: `64` · Range: `1\.\.4096`/);
  assert.match(declMarkdown(t, row(s, 'copy'))!, /\*\*See also\*\* helper, q::other/);
});

test('a @file comment documents the file, attached or not', async () => {
  const attached = await table('/** @file\n * @brief The file. */\npackage p { }');
  assert.equal(attached.t.entries[attached.t.file]!.doc.brief, 'The file.');
  assert.equal(docEntryOf(attached.t, row(attached.s, 'p')), undefined);
  const apart = await table('/// @file\n/// The file.\n\npackage p { }');
  assert.equal(apart.t.entries[apart.t.file]!.doc.details, 'The file.');
  const none = await table('/** Not a file comment. */\npackage p { }');
  assert.equal(none.t.file, -1);
  assert.equal(docEntryOf(none.t, row(none.s, 'p'))!.doc.brief, 'Not a file comment.');
});

test('a comment naming another entity (@fn) is not the doc of what follows', async () => {
  const { s, t } = await table('package p {\n  /** @fn void g()\n   * About g. */\n  function void f();\n}');
  assert.equal(docEntryOf(t, row(s, 'f')), undefined);
  assert.equal(t.entries[0]!.doc.about!.text, 'void g()');
});

test('one comment shared by declarations of one statement', async () => {
  const { s, t } = await table('struct s { int a, b; ///< both\n}');
  assert.equal(t.entries.length, 1);
  assert.equal(docEntryOf(t, row(s, 'a')), docEntryOf(t, row(s, 'b')));
});

test('template parameters: @tparam links, trailing docs, hover', async () => {
  const { s, t } = await table('/// S.\n/// @tparam T elem\nstruct s <type T, int N = 4 ///< depth\n> { }');
  assert.equal(paramDocOf(t, s, row(s, 'T'))!.param!.description, 'elem');
  assert.equal(paramMarkdown(t, s, row(s, 'N')), 'depth');
});

test('doc problems: unknown, duplicate, direction, hints (messages name the cause)', async () => {
  const { t } = await table(`package p {
  /// @param[out] a x
  /// @param a again
  /// @param zz y
  /// @param n @range 9..1 @default 3
  import function void f(input int a, int n = 5);
}`);
  assert.deepEqual(t.problems.map((p) => p.code), ['doc-param-direction', 'doc-param-duplicate', 'doc-param-unknown', 'doc-hint', 'doc-hint', 'doc-hint']);
  assert.match(t.problems[0]!.message, /declared input/);
  assert.match(t.problems[2]!.message, /Its parameters are: a, n\./);
  assert.match(t.problems[3]!.message, /empty/);
  assert.match(t.problems[5]!.message, /does not match the declared default of 'n', 5/);
});

test('direction is checked only against an explicit direction (LRM 20.4: undirected defaults to input; aggregates pass by handle)', async () => {
  const { t } = await table('package p {\n  /// @param[out] s filled in\n  function void fill(my_s s);\n  struct my_s { }\n}');
  assert.deepEqual(t.problems, []);
});

test('the declared default is checked against the hints when there is no @default', async () => {
  const { t } = await table('package p {\n  /// @param n @range 0..7\n  function void f(int n = 9);\n}');
  assert.deepEqual(t.problems.map((p) => p.message), ["The declared default of 'n', 9, is outside @range 0..7."]);
});

test('hintNumber: decimal, signed, hex, binary, sized and based literals', () => {
  assert.deepEqual(['12', '-3', '+4', '0x1F', '0b101', "4'hF", "'d10", "8'sh7f", 'READ', '1.5'].map(hintNumber), [12n, -3n, 4n, 31n, 5n, 15n, 10n, 127n, undefined, undefined]);
});

/** Structural checks of a doc table against its file. */
function auditTable(t: DocTable, s: FileSummary, text: string): string[] {
  const out: string[] = [];
  let prev = -1;
  t.entries.forEach((e, i) => {
    if (e.start < prev) out.push(`entry ${i} out of order`);
    prev = e.start;
    if (e.start < 0 || e.end > text.length || e.start > e.end) out.push(`entry ${i} range ${e.start}-${e.end}`);
    const inside = (a: number, b: number, what: string) => {
      if (a < e.start || b > e.end || a > b) out.push(`entry ${i}: ${what} ${a}-${b} outside ${e.start}-${e.end}`);
    };
    e.doc.params.forEach((p, k) => {
      inside(p.nameStart, p.nameEnd, 'param');
      if (text.slice(p.nameStart, p.nameEnd) !== p.name) out.push(`entry ${i}: param ${p.name} text`);
      const r = e.paramDecls[k]!;
      if (r >= 0 && s.decls[r]!.name !== p.name) out.push(`entry ${i}: param ${p.name} linked to ${s.decls[r]!.name}`);
    });
    for (const r of e.doc.refs) {
      inside(r.start, r.end, 'ref');
      if (text.slice(r.start, r.end) !== r.name) out.push(`entry ${i}: ref ${r.name} text`);
    }
    for (const r of e.decls) if (t.byDecl[r] !== i) out.push(`entry ${i}: byDecl[${r}] = ${t.byDecl[r]}`);
  });
  if (t.byDecl.length !== s.decls.length) out.push('byDecl length');
  for (const p of t.problems) if (p.start < 0 || p.end > text.length || p.start > p.end) out.push(`problem range ${p.start}-${p.end}`);
  return out;
}

async function run(label: string, inputs: Input[]): Promise<void> {
  const p = await getParser();
  const problems: string[] = [];
  let ms = 0;
  let entries = 0;
  let docs = 0;
  for (const inp of inputs) {
    const tree = p.parse(inp.text);
    try {
      const s = summarize(tree, inp.text);
      const t0 = performance.now();
      const t = buildDocTable(s, inp.text);
      ms += performance.now() - t0;
      entries += t.entries.length;
      docs += t.entries.filter((e) => e.doc.isDoc).length;
      for (const pr of auditTable(t, s, inp.text)) problems.push(`${inp.name}: ${pr}`);
    } catch (e) {
      problems.push(`${inp.name}: threw ${(e as Error).stack}`);
    } finally {
      tree.delete();
    }
  }
  console.log(`docs ${label}: ${inputs.length} inputs, ${entries} comments (${docs} doxygen), ${ms.toFixed(1)} ms`);
  assert.deepEqual(problems.slice(0, 20), [], `${problems.length} problems`);
}

test('doc tables of the grammar corpus', async () => run('corpus', corpusInputs()));
test('doc tables of the LRM examples (local)', { skip: lrmInputs().length === 0 && 'no .corpus/lrm' }, async () => run('lrm', lrmInputs()));
test('doc tables of the labs (local)', { skip: labInputs().length === 0 && 'no labs found' }, async () => run('labs', labInputs()));

test('random doc comments on random declarations: no throw, every range exact', async () => {
  let seed = Number(process.env.PSS_FUZZ_SEED ?? 20261220);
  const rnd = () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)]!;
  // Realistic clauses, mixed with noise that can break them.
  const clauses = [
    '@param a the a', '@param[in] a first', '@param[in,out] len count @default 4 @range [0..7]', '\\param x the x @min 1 @max 9',
    '@param len,x two @range 1-20', '@param zz unknown', '@tparam T elem', '@tparam N depth @default 2', '@return r', '@retval 0 ok',
    '@see f, s::b', '@ref f "text"', 'uses @p len and @a x', '@b bold @c code', '@code{.c} int f(); @endcode', '@verbatim v @endverbatim',
    '@internal hidden @endinternal', '@cond c @endcond', '@brief Brief here', '@details more', '@note n', '@par Title', '@deprecated old',
    '@link s the struct @endlink', '\\f$ x \\f$', 'Sentence one. Sentence two?', '@default 3', '@range 1..2',
  ];
  const noise = ['@param', '@default', '@range', '@code', '@endcode', '@internal', '@cond', '@file', '@fn f', '\\f[', '\\f]', '```', '~~~', '.', '\\.', '\\@', ',', '-', '#', '>', '😀', '(0,', '8)', '"', '{'];
  const words: string[] = [];
  const opens = ['/**', '/*!', '///', '//!', '/*', '//', '/*****\n *'];
  const p = await getParser();
  const problems: string[] = [];
  let linked = 0;
  let hints = 0;
  for (let round = 0; round < Number(process.env.PSS_FUZZ_ROUNDS ?? 12) * 25; round++) {
    const open = pick(opens);
    let body = '';
    for (let k = 0, n = 1 + Math.floor(rnd() * 8); k < n; k++) {
      body += (rnd() < 0.5 ? '\n * ' : ' ') + pick(clauses);
      if (rnd() < 0.25) body += ' ' + pick(noise);
    }
    void words;
    const line = open.startsWith('//');
    const comment = line ? body.split('\n').map((l, i) => (i ? '  ' + open : open) + l.replace(/^ \*/, '')).join('\n') : `${open}${body} */`;
    const text = `package p {\n  ${comment}\n  function int f(int a, int len = 4, int x);\n  struct s <type T, int N = 2> { int b; }\n}\n`;
    const tree = p.parse(text);
    try {
      const s = summarize(tree, text);
      const t = buildDocTable(s, text);
      for (const pr of auditTable(t, s, text)) problems.push(`${JSON.stringify(comment)}: ${pr}`);
      for (const e of t.entries) {
        linked += e.paramDecls.filter((r) => r >= 0).length;
        hints += e.doc.params.filter((q) => q.default || q.range || q.min || q.max).length;
      }
      for (let o = 0; o < text.length; o += 3) docHitAt(t, s, o);
      for (let r = 0; r < s.decls.length; r++) {
        docRefsTo(t, s, r);
        paramMarkdown(t, s, r);
        declMarkdown(t, r);
        signatureDocs(t, s, r);
      }
    } catch (e) {
      problems.push(`${JSON.stringify(comment)}: threw ${(e as Error).stack}`);
    } finally {
      tree.delete();
    }
  }
  assert.deepEqual(problems.slice(0, 10), []);
  console.log(`docs fuzz: ${linked} linked params, ${hints} with hints`);
  assert.ok(linked > 100 && hints > 50, `the random comments exercised little: ${linked} linked params, ${hints} with hints`);
});

test('the walker summary for doc tests is the one the helpers give', async () => {
  const { s } = await table(FN);
  assert.equal(decl(s, 'copy').kind, 'function');
});

test('field hints: checked against each other and the initial value; unused on a type; found by hintsOf', async () => {
  const { hintsOf } = await import('../../src/walker/docTable');
  const { s, t } = await table(`
struct s {
  /** Lanes. @range 1..8 */
  int lanes = 12;
  /** Burst. @default 4 */
  int burst = 8;
  /** Empty range. @range 9..3 */
  int odd;
  /** Fine. @range 0..15 @default 3 */
  int ok = 3;
  int trail; ///< trailing @min 2 @max 9
}
/** On a type. @range 1..2 */
struct t_s { }
function void f(int a, int b ///< own @range 0..1
);
`);
  const got = t.problems.map((p) => `${s.decls.find((d) => d.nameStart <= p.start && p.start <= d.nameEnd)?.name ?? '-'}: ${p.message}`);
  assert.deepEqual(got, [
    "lanes: The initial value of 'lanes', 12, is outside @range 1..8.",
    "-: @default 4 does not match the initial value of 'burst', 8.",
    '-: @range 9..3 is empty: its low bound 9 is above its high bound 3.',
    "-: Value hints describe a field, constant or parameter, not struct 't_s'; this one is not used.",
  ]);
  assert.equal(hintsOf(t, s, row(s, 'ok'))!.default!.text, '3');
  assert.deepEqual([hintsOf(t, s, row(s, 'trail'))!.min!.text, hintsOf(t, s, row(s, 'trail'))!.max!.text], ['2', '9']);
  assert.equal(hintsOf(t, s, row(s, 'b'))!.range!.text, '0..1');
  assert.equal(hintsOf(t, s, row(s, 'a')), undefined);
  assert.equal(hintsOf(t, s, row(s, 't_s')), undefined);
  // Hover shows a field's hints.
  assert.match(declMarkdown(t, row(s, 'ok'))!, /Default: `3` · Range: `0\.\.15`/);
});

test('@param on a type names its fields: linked, documented, hinted; unknown only when the type has no base', async () => {
  const src = `/**
 * A block of memory.
 * @param words how many words @range 1..256
 * @param seed fill pattern
 * @param ghost not here
 */
buffer mem_b {
  rand bit[16] words;
  bit[8] seed; ///< own text first
}
/**
 * Derived.
 * @param base_field from the base type
 */
buffer big_b : mem_b { rand bit[8] extra; }
`;
  const { s, t } = await table(src);
  const words = row(s, 'words');
  const seed = row(s, 'seed');
  assert.equal(paramOwner(s, words), row(s, 'mem_b'));
  assert.deepEqual(docEntryOf(t, row(s, 'mem_b'))!.paramDecls, [words, seed, -1]);
  assert.equal(paramDocOf(t, s, words)!.param!.description, 'how many words');
  assert.deepEqual(hintNumber(hintsOfRange(t, s, words)), 256n);
  assert.equal(memberMarkdown(t, s, seed), 'own text first\n\nfill pattern');
  assert.equal(completionDetail(t, words, s), 'how many words');
  const problems = t.problems.filter((p) => p.code === 'doc-param-unknown').map((p) => p.message);
  assert.deepEqual(problems, ["'ghost' is not a field of buffer 'mem_b'. Its fields are: words, seed."]);
});

function hintsOfRange(t: DocTable, s: FileSummary, r: number): string {
  return hintsOf(t, s, r)!.range!.hi!;
}
