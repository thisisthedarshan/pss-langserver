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

test('hover: nothing on punctuation, keywords and unresolved names', async () => {
  assert.equal(await hover(at('d = tr‸ue;')), undefined);
  assert.equal(await hover(at('nothing_he‸re = 1;')), undefined);
});
