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
 * Input no one writes by hand, but a generated, damaged or careless file can
 * hold: lists that include each other many times, special files, enormous
 * numbers, very long lines. None of it may stop the server.
 */

import * as assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { formatFileHeader } from '../../src/format/header';
import { formatText } from '../../src/format/formatter';
import { DEFAULT_OPTIONS, loadConfigFile } from '../../src/format/options';
import { fits, type Ty } from '../../src/index/types';
import { docCompletion } from '../../src/intellisense/docCompletion';
import { readText } from '../../src/readText';
import { otherHost, readFileList } from '../../src/server/fileList';
import { inertMarkdown, plainSnippet } from '../../src/server/server';
import { parseDocComment } from '../../src/walker/doxygen';
import { setup } from '../intellisense/harness';
import { decl, getParser, summarizeRecovered, summarizeText } from '../walker/helpers';
import { startClient } from './client';

/** Fails when `run` on `n` characters takes over a second: the slow versions took many. */
function quick(what: string, run: () => unknown): void {
  const t = performance.now();
  run();
  const ms = Math.round(performance.now() - t);
  assert.ok(ms < 1000, `${what} took ${ms} ms`);
}

// ------------------------------------------------------------ file lists

test('file list: a list included many times is read once, and its files keep their order', () => {
  let reads = 0;
  const l = readFileList('/w/0.f', (p) => {
    reads++;
    const i = parseInt(path.basename(p), 10);
    return i < 16 ? `${i}.pss ${i + 1}.f ${i + 1}.f` : 'last.pss';
  });
  assert.equal(reads, 17);
  assert.equal(l.lists.length, 17);
  assert.deepEqual([l.files[0], l.files[15], l.files[16]], ['/w/0.pss', '/w/15.pss', '/w/last.pss']);
  assert.deepEqual(l.problems, []);
});

test('file list: lists nested too deep are reported, not followed', () => {
  const l = readFileList('/w/0.f', (p) => `${parseInt(path.basename(p), 10) + 1}.f`);
  assert.equal(l.problems.length, 1);
  assert.match(l.problems[0]!.message, /nested more than 100 deep/);
});

test('file list on Windows: a path on another computer is reported and not opened, unless the list or a variable is there', () => {
  const read = (list: string, text: string, env = {}) => {
    const opened: string[] = [];
    const l = readFileList(list, (p) => (opened.push(p), p === list ? text : ''), env, path.win32);
    return { opened: opened.slice(1), files: l.files, problems: l.problems.length };
  };
  const nothing = { opened: [], files: [], problems: 1 };
  const local = 'C:\\w\\top.f';
  assert.deepEqual(read(local, '-f "\\\\host\\s\\x.f"'), nothing);
  assert.deepEqual(read(local, '//host/s/x.f'.replace(/^/, '-f "') + '"'), nothing);
  assert.deepEqual(read(local, '"\\\\host\\s\\x.pss"'), nothing);
  assert.deepEqual(read(local, '-pss "\\\\?\\UNC\\host\\s\\x.pss"'), nothing);
  // the value of a variable is not part of a host name
  assert.deepEqual(read(local, '"\\\\$V.host\\s\\x.pss"', { V: 'value' }), nothing);
  assert.deepEqual(read(local, '"$V.host\\s\\x.pss"', { V: '\\\\value' }), nothing);
  // the share the list is on, and one the user's own variable names
  assert.deepEqual(read('\\\\Host\\s\\top.f', '-f \\\\host\\other\\x.f y.pss').opened, ['\\\\host\\other\\x.f']);
  assert.deepEqual(read(local, '$LIBS/x.pss', { LIBS: '\\\\host\\libs' }).files, ['\\\\host\\libs\\x.pss']);
  assert.deepEqual(read(local, 'x.pss D:\\y.pss').files, ['C:\\w\\x.pss', 'D:\\y.pss']);
});

test('other host: only on Windows, and compared without case', () => {
  assert.equal(otherHost('\\\\host\\s\\a.f', ['C:\\w'], path.win32), true);
  assert.equal(otherHost('\\\\host\\s\\a.f', ['C:\\w', '\\\\HOST\\p'], path.win32), false);
  assert.equal(otherHost('C:\\a.f', ['D:\\w'], path.win32), false);
  assert.equal(otherHost('//host/s/a.f', ['/w'], path.posix), false);
});

// ------------------------------------------------------------ files

test('readText: the text of a regular file; nothing for devices, pipes, folders and files over 2 MB', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pss-read-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const at = (n: string) => path.join(dir, n);
  fs.writeFileSync(at('a'), 'text é');
  fs.writeFileSync(at('empty'), '');
  fs.writeFileSync(at('big'), Buffer.alloc(2 * 1024 * 1024 + 1, 32));
  assert.equal(readText(at('a')), 'text é');
  assert.equal(readText(at('empty')), '');
  assert.equal(readText(at('big')), undefined);
  assert.equal(readText(dir), undefined);
  assert.throws(() => readText(at('missing')));
  if (process.platform === 'win32') return;
  execFileSync('mkfifo', [at('pipe')]);
  fs.symlinkSync('/dev/zero', at('zero'));
  assert.equal(readText(at('pipe')), undefined);
  assert.equal(readText(at('zero')), undefined);
  fs.symlinkSync('/dev/zero', at('.pss-format.json'));
  assert.throws(() => loadConfigFile(dir), /not a regular file/);
});

test('a list naming special files: the other files are indexed and the server answers', { skip: process.platform === 'win32' }, async (t) => {
  const special = fs.mkdtempSync(path.join(os.tmpdir(), 'pss-special-'));
  t.after(() => fs.rmSync(special, { recursive: true, force: true }));
  execFileSync('mkfifo', [path.join(special, 'pipe.pss')]);
  fs.symlinkSync('/dev/zero', path.join(special, 'zero.pss'));
  const c = await startClient({ 'a.f': `-f /dev/zero\n${special}/pipe.pss ${special}/zero.pss lib.pss use.pss\n`, 'lib.pss': 'struct lib_s { }\n', 'use.pss': 'struct use_s : lib_s { }\n' });
  try {
    assert.deepEqual(await c.waitDiagnostics(await c.open('use.pss', 'struct use_s : lib_s { }\n')), []);
  } finally {
    await c.close();
  }
});

// ------------------------------------------------------------ numbers

test('constants: a power, product or shift too large to be a width or an address is not computed', async () => {
  const value = async (e: string) => decl((await summarizeText(`component c { static const int A = ${e}; }`)).s, 'A').value?.const;
  assert.equal(await value('2 ** 4096'), 2n ** 4096n);
  assert.equal(await value('(1 << 4000) * 3'), (1n << 4000n) * 3n);
  assert.equal(await value('0 ** 5 + 7 ** 1'), 7n);
  assert.equal(await value('(3 ** 4096) ** 4096'), undefined);
  assert.equal(await value('((3 ** 4096) ** 4096) ** 4096'), undefined);
  assert.equal(await value(`${'('.repeat(40)}2${' << 4096) * (2 << 4096)'.repeat(40)}`), undefined);
});

test('fits: the same answers as the ranges of 8.7.2, for any width', () => {
  for (const signed of [true, false]) for (let bits = 1; bits <= 6; bits++) {
    const [min, max] = signed ? [-(1n << BigInt(bits - 1)), (1n << BigInt(bits - 1)) - 1n] : [0n, (1n << BigInt(bits)) - 1n];
    for (let v = -70n; v <= 70n; v++) assert.equal(fits(v, { k: 'int', bits, signed } as Ty), v >= min && v <= max, `${v} in ${signed ? 'int' : 'bit'}[${bits}]`);
  }
  quick('a 900-million-bit type', () => assert.ok(fits(1n, { k: 'int', bits: 9e8, signed: false } as Ty)));
  assert.ok(fits(-1n, { k: 'int', bits: 99999999999, signed: true } as Ty));
});

test('hover: a number too wide to show bit by bit says so', async () => {
  const hover = async (n: string) => {
    const s = await setup(`component c { int q = ${n.slice(0, 2)}‸${n.slice(2)}; }`);
    return s.engine.hover(s.file, s.offset)?.contents.value ?? '';
  };
  assert.match(await hover("4096'h1"), /^### 4096-bit representation/);
  for (const n of ["4097'h1", "100000000'h1", "99999999999999999999'sh1", '9'.repeat(20000)]) {
    const h = await hover(n);
    assert.match(h, /too wide to show/, n.slice(0, 30));
    assert.ok(h.length < 200);
  }
});

// ------------------------------------------------------------ text

test('file header: `$` in it, or in the author, is text', () => {
  const src = "/**\n * @file a.pss\n * costs $' or $& or $` or $1\n */\ncomponent c {}\n";
  const out = formatFileHeader(src, 'a.pss', 'D', 'D', "$'me$&");
  assert.equal(out, "/**\n * @file a.pss\n * costs $' or $& or $` or $1\n * @date D\n * @author $'me$&\n * Last Modified on: D\n */\ncomponent c {}\n");
  assert.equal(formatFileHeader(out, 'a.pss', 'D', 'D', 'x'), out);
});

test('Markdown from the files: no spelling of a command link, and no image, stays live', () => {
  const live = /command:/i;
  for (const md of [
    '[x](command:evil)', '[x](<command:evil>)', '<command:evil>', '[r]: command:evil', '<a href="command:evil">', '> [x](\n> command:evil)', '[x](COMMAND:evil)', '[x](< command: evil>)',
    '[x](command\\:evil)', '[x](command&#58;evil)', '[x](command&#x3a;evil)', '[x](command&#0058;evil)', '[x](command&colon;evil)', '[x](&#99;ommand:evil)', '[x](&#x43;ommand&#58;evil)',
    '<a href="com\tmand:evil">', '<a href="com&Tab;mand&#58evil">',
  ]) {
    // what a Markdown renderer makes of it: entities and escapes decoded, tabs dropped
    const read = inertMarkdown(md).replace(/&#x([0-9a-f]+);?/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))).replace(/&#(\d+);?/g, (_, d: string) => String.fromCharCode(Number(d)))
      .replace(/&colon;/g, ':').replace(/&Tab;/g, '\t').replace(/\\:/g, ':').replace(/\t/g, '');
    assert.doesNotMatch(read, live, md);
  }
  assert.doesNotMatch(inertMarkdown('![a](https://host/i.png) ![b][r] <img src="x"> <IMG src=x>'), /!\[|<img/i);
  // the words stay readable, and everything else is untouched
  assert.equal(inertMarkdown('The command: run').replace(/\u200b/g, ''), 'The command: run');
  for (const same of ['[x](https://host/a) **b** `c` <b>d</b>', 'commands: a', 'x != y[1] && a < b', 'recommand']) assert.equal(inertMarkdown(same), same);
});

test('completion: `$` in an escaped name is text in the snippet', async () => {
  const s = await setup('component c {\n  function void \\f$1 (int \\a${2} );\n  exec init_up { ‸ }\n}\n');
  const item = s.engine.complete(s.file, s.offset).items.find((i) => i.label.includes('f$1'));
  assert.ok(item?.insertText, 'the function is offered');
  assert.match(plainSnippet(item.insertText), /^\\f\$1 ?\(\\a\$\{2\} ?\);$/);
});

test('formatting: a very long expression is wrapped in reasonable time', async () => {
  const p = await getParser();
  const t = performance.now();
  const r = formatText(`component c {\n    int x = a${' + a'.repeat(2000)};\n}\n`, (s) => p.parse(s), { ...DEFAULT_OPTIONS, wrapAt: 80 });
  const ms = Math.round(performance.now() - t);
  assert.equal(r.refused, undefined);
  assert.equal(r.text.split('\n').length, 2004);
  assert.ok(ms < 5000, `took ${ms} ms`);
});

test('formatting: code nested deeper than calls can be', async () => {
  const p = await getParser();
  const src = `component c {\n    int x = ${'('.repeat(20000)}1${')'.repeat(20000)};\n}\n`;
  assert.deepEqual(formatText(src, (s) => p.parse(s), DEFAULT_OPTIONS), { text: src, changed: false });
  // each level is indented further: the text would be gigabytes long
  const blocks = `component c { exec init_up { ${'{'.repeat(20000)}${'}'.repeat(20000)} } }\n`;
  assert.deepEqual(formatText(blocks, (s) => p.parse(s), DEFAULT_OPTIONS), { text: blocks, changed: false, refused: 'blocks nested more than 1000 deep' });
});

test('syntax errors nested deeper than calls can be are reported', async () => {
  const { s } = await summarizeRecovered(`component c { int x = ${'-'.repeat(40000)}; }`);
  assert.ok(s.diagnostics.length > 0);
});

test('a file with an expression too deep to check still gets its other problems', async () => {
  const src = `struct a_s : missing_s { }\ncomponent c { int x = ${'('.repeat(20000)}1${')'.repeat(20000)}; }\n`;
  const c = await startClient({ 'a.pss': src });
  try {
    const d = await c.waitDiagnostics(await c.open('a.pss', src));
    assert.ok(d.some((p) => p.message.includes('missing_s')), JSON.stringify(d));
  } finally {
    await c.close();
  }
});

test('very long lines are read in linear time', async () => {
  const n = 60000;
  const run = (s: string) => s.repeat(Math.ceil(n / s.length));
  for (const s of [' ', '\t', '](   ', '.', ')', '`', 'a', 'a::', '@b ', '@param[', '@p )', '1 ', '"', '{', 'command', '&#', 'a&tab;']) {
    const text = run(s);
    const name = JSON.stringify(s);
    for (const pre of ['', '@b a', '@range ', '@param[in] a ', '```', '@brief a', '@see ']) for (const end of ['', 'x', '\nx']) quick(`doc comment ${pre}${name}`, () => parseDocComment(`/** ${pre}${text}${end} */`));
    quick(`markdown ${name}`, () => inertMarkdown(`](${text}x`));
    quick(`header ${name}`, () => formatFileHeader(`/** a${text}b */\n`, 'a', 'd', 'd', 'x'));
  }
  for (const code of [`x${run(' ')}1`, `${run('a::')}1 `, `x = ${run('a::')}b; } }`, `x${run('.x')} = 1; } }`, `f(${run('a,')}a); } }`]) {
    const text = `component c { exec init { ${code}`;
    const t = performance.now();
    await summarizeRecovered(text);
    const ms = Math.round(performance.now() - t);
    assert.ok(ms < 3000, `${code.slice(0, 12)}… took ${ms} ms`);
  }
  const opens = run('component c { ');
  const t = performance.now();
  await summarizeRecovered(opens);
  assert.ok(performance.now() - t < 1000, 'unclosed components');
  for (const line of [`/** ${run('a')}-`, `/** ${run('@param[')}`, `/** @param${run(' ')}-`]) {
    const { s, tree, text } = await summarizeText(`${line}\n*/\ncomponent c { }\n`);
    const comment = tree.rootNode.descendantForIndex(1, 1)!;
    quick(`doc completion ${line.slice(0, 14)}`, () => docCompletion(0, s, text, comment, line.length));
  }
});
