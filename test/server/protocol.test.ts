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
 * The server over LSP: the workspace is indexed on initialize, open documents
 * get diagnostics from every check, which follow edits and changes in other
 * files.
 */

import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { startClient } from './client';

test('diagnostics: syntax, names, types and semantic checks, with their causes', async () => {
  const c = await startClient({
    'lib/types.pss': 'package lib_p {\n  struct cfg_s { static const int MAX = 4; int n; }\n}\n',
  });
  try {
    const uri = await c.open('top.pss', 'import lib_p::*;\ncomponent pss_top {\n  rand int x;\n  action a {\n    cfg_s c;\n    exec post_solve { cfg_s::MAX = 1; c.missing_f = 2; }\n  }\n}\n');
    const d = await c.waitDiagnostics(uri, (x) => x.length >= 3);
    const got = d.map((x) => `${x.range.start.line}:${x.code}`).sort();
    assert.deepEqual(got, ['2:misplaced', '5:const-write', '5:unknown-member']);
    assert.match(d.find((x) => x.code === 'misplaced')!.message, /LRM 9\.1\.4\.1 a/);
  } finally {
    c.close();
  }
});

test('diagnostics follow edits of the document and of the files it depends on', async () => {
  const c = await startClient({});
  try {
    const lib = await c.open('lib.pss', 'struct base_s { int n; }\n');
    const uri = await c.open('use.pss', 'struct use_s { base_s b; exec post_solve { b.n = 1; } }\n');
    await c.waitDiagnostics(uri, (x) => x.length === 0);
    // Rename the field in the other file: the use is now unknown.
    c.change('lib.pss', 'struct base_s { int m; }\n', 2);
    const d = await c.waitDiagnostics(uri, (x) => x.length === 1);
    assert.equal(d[0]!.code, 'unknown-member');
    c.change('use.pss', 'struct use_s { base_s b; exec post_solve { b.m = 1; } }\n', 2);
    await c.waitDiagnostics(uri, (x) => x.length === 0);
    void lib;
  } finally {
    c.close();
  }
});

test('files of the workspace folder are indexed without being opened', async () => {
  const c = await startClient({ 'a/b/deep.pss': 'package deep_p { function int depth_f(); }\n' });
  try {
    const uri = await c.open('top.pss', 'struct s { int v; exec post_solve { v = deep_p::depth_f(); } }\n');
    assert.deepEqual(await c.waitDiagnostics(uri), []);
  } finally {
    c.close();
  }
});

test('watched files: a closed file changed on disk is indexed again; closing a document restores its disk text', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const c = await startClient({ 'lib.pss': 'struct base_s { int n; }\n' });
  try {
    const uri = await c.open('use.pss', 'struct use_s { base_s b; exec post_solve { b.n = 1; } }\n');
    await c.waitDiagnostics(uri, (x) => x.length === 0);
    fs.writeFileSync(path.join(c.root, 'lib.pss'), 'struct base_s { int other; }\n');
    await c.rpc.sendNotification('workspace/didChangeWatchedFiles', { changes: [{ uri: c.uri('lib.pss'), type: 2 }] });
    await c.waitDiagnostics(uri, (x) => x.length === 1 && x[0]!.code === 'unknown-member');
    // Open lib.pss, give it the field back without saving, then close it: the disk text counts again.
    await c.open('lib.pss', 'struct base_s { int other; }\n');
    c.change('lib.pss', 'struct base_s { int n; }\n', 2);
    await c.waitDiagnostics(uri, (x) => x.length === 0);
    await c.rpc.sendNotification('textDocument/didClose', { textDocument: { uri: c.uri('lib.pss') } });
    await c.waitDiagnostics(uri, (x) => x.length === 1);
  } finally {
    c.close();
  }
});

test('a file outside the workspace: its directory is the project, and missing names are only hints', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { pathToFileURL } = await import('node:url');
  const c = await startClient({});
  const other = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pss-out-')));
  try {
    fs.writeFileSync(path.join(other, 'near.pss'), 'struct near_s { int n; }\n');
    const uri = pathToFileURL(path.join(other, 'far.pss')).href;
    await c.rpc.sendNotification('textDocument/didOpen', { textDocument: { uri, languageId: 'pss', version: 1, text: 'struct far_s { near_s a; elsewhere_s b; }\n' } });
    const d = await c.waitDiagnostics(uri, (x) => x.length === 1);
    assert.equal(d[0]!.severity, 4); // a hint: the type may be declared where the server cannot see
    assert.match(d[0]!.message, /elsewhere_s/);
  } finally {
    c.close();
    fs.rmSync(other, { recursive: true, force: true });
  }
});

test('hover: the declaration, where it lives and its doc comment, at UTF-16 positions', async () => {
  const c = await startClient({ 'lib.pss': '/** The burst size. @range 1..16 */\nconst int BURST = 4;\n' });
  try {
    const uri = await c.open('use.pss', 'struct s {\n  string t = "é😀"; int v = BURST;\n}\n');
    await c.waitDiagnostics(uri);
    // "😀" is two UTF-16 units: BURST starts at character 28 (27 code points in).
    const h = (await c.rpc.sendRequest('textDocument/hover', { textDocument: { uri }, position: { line: 1, character: 31 } })) as { contents: { value: string }; range: unknown };
    assert.match(h.contents.value, /const int BURST = 4/);
    assert.match(h.contents.value, /The burst size\./);
    assert.deepEqual(h.range, { start: { line: 1, character: 28 }, end: { line: 1, character: 33 } });
    assert.equal(await c.rpc.sendRequest('textDocument/hover', { textDocument: { uri }, position: { line: 0, character: 3 } }), null);
  } finally {
    c.close();
  }
});
