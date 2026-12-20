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
 * Tests of signature help and hover (src/intellisense/signature.ts,
 * hover.ts), with doc comments (doxygen, parameter hints).
 */

import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { CURSOR, setup } from './harness';
import type { BitEdit } from '../../src/intellisense/protocol';

const MODEL = `
/**
 * Starts a transfer on a channel.
 * @param ch the channel
 * @param[out] done set when it ends
 * @param n how many words @default 4 @range 1..16
 */
import function void start(int ch, output bool done, int n = 4);
/** A channel. */
struct ch_s {
  /** Words per burst. */
  rand bit[8] words;
  static const int MAX = 64;
}
extend struct ch_s { int extra; }
enum speed_e { SLOW, FAST = 4 }
component top_c {
  ch_s ch;
  exec init_up {
    bool d;
    BODY
  }
}
`;

const at = (body: string) => MODEL.replace('BODY', body);

test('signature help: the call, its parameters, the active one, and the docs of each', async () => {
  const s = await setup(at('start(1, ‸'));
  const h = s.engine.signatureHelp(s.file, s.offset)!;
  const sig = h.signatures[0]!;
  assert.equal(sig.label, 'start(int ch, output bool done, int n = 4): void');
  assert.equal(h.activeParameter, 1);
  assert.deepEqual(sig.parameters.map((p) => sig.label.slice(p.label[0], p.label[1])), ['int ch', 'output bool done', 'int n = 4']);
  assert.equal(sig.documentation?.value, 'Starts a transfer on a channel.');
  assert.match(sig.parameters[1]!.documentation!.value, /set when it ends/);
  assert.match(sig.parameters[2]!.documentation!.value, /Default: `4`.*Range: `1\.\.16`/);
});

test('signature help: first and last arguments, nested calls, closed calls and built-in methods', async () => {
  const first = await setup(at('start(‸);'));
  assert.equal(first.engine.signatureHelp(first.file, first.offset)!.activeParameter, 0);
  const last = await setup(at('start(1, d, ‸);'));
  assert.equal(last.engine.signatureHelp(last.file, last.offset)!.activeParameter, 2);
  const nested = await setup(at('start(ch.words.size(‸), d);'));
  assert.equal(nested.engine.signatureHelp(nested.file, nested.offset), undefined); // bit[8] has no methods: nothing to show
  const str = await setup('struct s { string t; exec post_solve { int i = t.find("x", ‸); } }');
  const sh = str.engine.signatureHelp(str.file, str.offset)!;
  assert.equal(sh.signatures[0]!.label, 'find(string sub_str, int first_pos = 0): int');
  assert.equal(sh.activeParameter, 1);
  const outside = await setup(at('start(1, d, 2);‸'));
  assert.equal(outside.engine.signatureHelp(outside.file, outside.offset), undefined);
});

test('signature help: a varargs parameter shows its generic type and takes every further argument', async () => {
  const s = await setup('function string fmt_s(string f, type ... args);\nstruct u { exec post_solve { string t = fmt_s("%d %d", 1, 2, ‸); } }\n');
  const h = s.engine.signatureHelp(s.file, s.offset)!;
  assert.equal(h.signatures[0]!.label, 'fmt_s(string f, type... args): string');
  assert.equal(h.activeParameter, 1);
});

async function hover(src: string): Promise<string | undefined> {
  const s = await setup(src);
  return s.engine.hover(s.file, s.offset)?.contents.value;
}

test('hover: a reference shows the declaration, where it is declared and its documentation', async () => {
  assert.equal(await hover(at('ch.wo‸rds = 1;')), '```pss\nrand bit[8] words\n```\n\n*in struct ch_s*\n\nWords per burst.');
  assert.equal(await hover(at('st‸art(1, d);')), '```pss\nimport function void start(int ch, output bool done, int n = 4)\n```\n\nStarts a transfer on a channel.\n\n**Parameters**\n- `ch` — the channel\n- `done` *(out)* — set when it ends\n- `n` — how many words · Default: `4` · Range: `1..16`');
});

test('hover: types with their extensions, constants and enum items with values', async () => {
  assert.equal(await hover(at('ch_s‸ c;')), '```pss\nstruct ch_s\n```\n\n*extended in 1 place*\n\nA channel.');
  assert.equal(await hover(at('int m = ch_s::MA‸X;')), '```pss\nstatic const int MAX = 64\n```\n\n*in struct ch_s*');
  assert.equal(await hover(at('speed_e v = speed_e::FA‸ST;')), '```pss\nspeed_e::FAST = 4\n```\n\n*in enum speed_e*');
});

test('hover: a declaration name, a parameter in a doc comment, built-in attributes and methods', async () => {
  assert.match((await hover(at('bool d‸2;')))!, /^```pss\nbool d2\n```/);
  const src = MODEL.replace('@param n how many', `@param n${CURSOR} how many`).replace('BODY', '');
  assert.equal(await hover(src), '```pss\nint n = 4\n```\n\nhow many words\n\nDefault: `4` · Range: `1..16`');
  assert.match((await hover('component c { action a { exec post_solve { int u = ui‸d; } } }'))!, /bit\[32\] uid[\s\S]*unique identifier/);
  assert.match((await hover('struct s { string t; exec post_solve { int n = t.si‸ze(); } }'))!, /size\(\): int[\s\S]*LRM 7\.6\.3/);
});

test('hover: nothing on punctuation and unresolved names', async () => {
  assert.equal(await hover(at('d = (1 =‸= 1);')), undefined);
  assert.equal(await hover(at('nothing_he‸re = 1;')), undefined);
});

test('hover: a keyword shows its syntax, what it is, what it does, an example and the LRM clause', async () => {
  const action = (await hover('component c { act‸ion a { } }'))!;
  assert.match(action, /^```pss\naction name \[ : base \] \{ members \}\n[\s\S]*?```\n\n\*`action` · declaration\*\n\nA behavior that runs in a component/);
  assert.match(action, /\*\*Example\*\*\n```pss\naction xfer_a \{[\s\S]*```\n\n\*LRM 9\.2\*$/);
  const rep = (await hover('component c { action a { activity { rep‸eat (2) { } } } }'))!;
  assert.match(rep, /repeat \( i : count \) statement[\s\S]*activity and procedural statement[\s\S]*\*\*Example\*\*[\s\S]*while \(busy\);/);
  assert.match((await hover(at('d = tr‸ue;')))!, /^```pss\ntrue\n```/);
  assert.match((await hover('component c { action a { activity { par‸allel { } } } }'))!, /at the same time[\s\S]*LRM 11\.3\.4/);
  assert.equal(await hover('component c { action a { } } // act‸ion'), undefined);
});

test('hover: a number in decimal, hex and binary, in the smallest of 8, 16, 32, 64 bits (then steps of 16)', async () => {
  const num = (lit: string) => hover(at(`int v = ${lit.replace('|', CURSOR)};`));
  assert.equal(
    await num('1|6'),
    '### 8-bit representation\n\n| | |\n|---|---|\n| **Decimal** | `16` |\n| **Hex** | `0x10` |\n| **Binary** | `0001_0000` |',
  );
  assert.match((await num('30|0'))!, /^### 16-bit representation[\s\S]*`0x012C`/);
  assert.match((await num('0x1_0000|'))!, /^### 32-bit representation[\s\S]*`0x0001_0000`/);
  // a negative number is the unary minus with its literal, in two's complement
  const neg = (await num('-|5'))!;
  assert.match(neg, /^### 8-bit representation\n\*negative: two's complement\*[\s\S]*Decimal\*\* \| `-5`[\s\S]*`0xFB`[\s\S]*`1111_1011`/);
  // sized literals: their size is noted; 's' adds the signed value; too wide a value keeps its low bits
  assert.match((await num("12'h12|3"))!, /^### 16-bit representation\n\*12-bit literal\*[\s\S]*`0x0123`/);
  assert.match((await num("8'sh8|0"))!, /8-bit signed literal · signed value -128/);
  assert.match((await num("4'hF|F"))!, /Decimal\*\* \| `15`[\s\S]*`0x0F`[\s\S]*255 does not fit in 4 bits/);
  // past 32 bits: 64, then 80, 96, ...; binary in rows of 16
  const wide = (await num('0xDEAD_BEEF_CA|FE'))!;
  assert.match(wide, /^### 64-bit representation[\s\S]*`0x0000_DEAD_BEEF_CAFE`/);
  assert.match(wide, /\| `\[63:48\]` \| `0000_0000_0000_0000` \|\n\| `\[47:32\]` \| `1101_1110_1010_1101` \|\n\| `\[31:16\]` \| `1011_1110_1110_1111` \|\n\| `\[15: 0\]` \| `1100_1010_1111_1110` \|/);
  assert.match((await num('0x1_0000_0000_0000_000|0'))!, /^### 80-bit representation[\s\S]*\[79:64\]` \| `0000_0000_0000_0001/);
  assert.match((await num('-21474836|49'))!, /^### 64-bit representation[\s\S]*`0xFFFF_FFFF_7FFF_FFFF`/);
  assert.match((await num('0|17'))!, /Decimal\*\* \| `15`/); // a leading 0 is octal
});

test('hover: with a link maker, each bit that can change links to the literal, the bit and the width', async () => {
  const links = async (lit: string) => {
    const s = await setup(at(`int v = ${lit.replace('|', CURSOR)};`));
    const edits: BitEdit[] = [];
    const h = s.engine.hover(s.file, s.offset, (e) => (edits.push(e), `command:flip?${e.bit}`))!;
    const text = s.texts.get('test.pss')!;
    return { md: h.contents.value, links: h.links, edits, bit: (b: number) => edits.find((e) => e.bit === b), text };
  };
  const n = await links('1|6');
  assert.equal(n.links, true);
  assert.match(n.md, /\| \*\*Binary\*\* \| \[0\]\(command:flip\?7 "Bit 7: make it 1"\)\[0\]\(command:flip\?6 [^)]*\)\[0\]\(command:flip\?5 [^)]*\)\[1\]\(command:flip\?4 "Bit 4: make it 0"\) \[0\]/);
  assert.match(n.md, /\*Click a bit to flip it\.\*$/);
  assert.equal(n.edits.length, 8);
  const at16 = n.text.indexOf('int v = 16') + 8;
  assert.deepEqual(n.bit(4), { start: at16, end: at16 + 2, old: '16', bit: 4, width: 8 });
  // a sized literal: only its own bits
  const sized = await links("12'h12|3");
  assert.equal(sized.edits.length, 12);
  assert.deepEqual([sized.bit(11)!.old, sized.bit(11)!.width], ["12'h123", 16]);
  assert.equal(sized.bit(12), undefined);
  // a negative number: the minus is part of what changes
  const neg = await links('-|5');
  assert.equal(neg.bit(7)!.old, '-5');
  assert.equal(neg.bit(0)!.start, neg.text.indexOf('int v = -5') + 8);
  // a literal too wide for its size is not edited bit by bit
  const bad = await links("4'hF|F");
  assert.equal(bad.links, undefined);
  assert.doesNotMatch(bad.md, /command:/);
  // 64 bits: links in each row of the table
  const wide = await links('0xDEAD_BEEF_CA|FE');
  assert.equal(wide.edits.length, 64);
  assert.equal(wide.bit(63)!.width, 64);
});

test('hover: a minus belongs to the number only when it is a sign, whatever the operator before it', async () => {
  const old = async (stmt: string) => {
    const s = await setup(`component c { action a { int v; int a; exec post_solve { ${stmt.replace('^', CURSOR)} } } }`);
    const edits: BitEdit[] = [];
    const h = s.engine.hover(s.file, s.offset, (e) => (edits.push(e), 'command:flip'));
    return [edits[0]?.old, /negative/.test(h?.contents.value ?? '')];
  };
  // a sign: right after `=`, a compound assignment, another operator or a parenthesis
  for (const stmt of ['v = -^5;', 'v=-^5;', 'v = - ^5;', 'v += -^5;', 'v+=-^5;', 'v -= -^5;', 'v-=-^5;', 'v <<= -^5;', 'v |= -^5;', 'v &= -^5;', 'v = a - -^5;', 'v = a*-^5;', 'v = (-^5);', 'v = f(1, -^5);']) {
    assert.deepEqual(await old(stmt), [stmt.includes('- ^') ? '- 5' : '-5', true], stmt);
  }
  // a subtraction or `-=`: the number alone, positive
  for (const stmt of ['v = a-^5;', 'v = a - ^5;', 'v -= ^5;', 'v-=^5;', 'v >>= ^5;', 'v = (a)-^5;', 'v = a[1]-^5;']) {
    assert.deepEqual(await old(stmt), ['5', false], stmt);
  }
});


test('hover: a core library package says what it is for and what it holds; any package counts its members', async () => {
  const pkg = async (src: string) => {
    const s = await setup(src, { core: true });
    return s.engine.hover(s.file, s.offset)?.contents.value ?? '';
  };
  const std = await pkg(`import std_‸pkg::*;\ncomponent pss_top { }`);
  assert.match(std, /^```pss\npackage std_pkg\n```\n\n\*built-in: PSS core library · \d+ types · \d+ functions/);
  assert.match(std, /- \*\*Output and formatting\*\*: `message`/);
  assert.match(std, /`import std_pkg::\*;`[\s\S]*\*LRM 21\.1 to 21\.6, Annex C\.1\*$/);
  assert.match(await pkg(`import addr_reg_‸pkg::*;`), /Memory and registers[\s\S]*Annex C\.3/);
  const mine = await pkg(`package my_p { const int A = 1; struct s { } function void f(); }\nimport my_‸p::*;`);
  assert.equal(mine, '```pss\npackage my_p\n```\n\n*1 type · 1 function · 1 constant*');
});
