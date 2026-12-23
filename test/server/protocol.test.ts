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
    await c.close();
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
    await c.close();
  }
});

test('files of the workspace folder are indexed without being opened', async () => {
  const c = await startClient({ 'a/b/deep.pss': 'package deep_p { function int depth_f(); }\n' });
  try {
    const uri = await c.open('top.pss', 'struct s { int v; exec post_solve { v = deep_p::depth_f(); } }\n');
    assert.deepEqual(await c.waitDiagnostics(uri), []);
  } finally {
    await c.close();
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
    await c.close();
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
    await c.close();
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
    // the keyword `struct` has its description; the brace after the name has nothing
    const k = (await c.rpc.sendRequest('textDocument/hover', { textDocument: { uri }, position: { line: 0, character: 3 } })) as { contents: { value: string } };
    assert.match(k.contents.value, /^```pss\nstruct name/);
    assert.equal(await c.rpc.sendRequest('textDocument/hover', { textDocument: { uri }, position: { line: 0, character: 9 } }), null);
  } finally {
    await c.close();
  }
});

test('number hover: bit links only for a client that asks, with its token; command links in doc comments are made inert', async () => {
  const token = 'abcdef0123456789abcdef';
  const src = '/** Bad [link](command:pss.number.flipBit?%5B%5D) and <command:x> */\nconst int N = 0x0F;\n';
  const hover = async (c: Awaited<ReturnType<typeof startClient>>, uri: string, character: number) =>
    ((await c.rpc.sendRequest('textDocument/hover', { textDocument: { uri }, position: { line: 1, character } })) as { contents: { value: string } }).contents.value;
  const plain = await startClient({});
  try {
    const uri = await plain.open('a.pss', src);
    await plain.waitDiagnostics(uri);
    assert.doesNotMatch(await hover(plain, uri, 16), /command:/);
  } finally {
    await plain.close();
  }
  const c = await startClient({}, {}, { numberBitEdits: { command: 'pss.number.flipBit', token } });
  try {
    const uri = await c.open('a.pss', src);
    await c.waitDiagnostics(uri);
    const md = await hover(c, uri, 16);
    const m = /\[1\]\(command:pss\.number\.flipBit\?([^ )]+) "Bit 0: make it 0"\)/.exec(md);
    assert.ok(m, md);
    assert.deepEqual(JSON.parse(decodeURIComponent(m[1]!)), [
      { uri, range: { start: { line: 1, character: 14 }, end: { line: 1, character: 18 } }, old: '0x0F', bit: 0, width: 8, token },
    ]);
    // the doc comment's links no longer name a command
    const doc = await hover(c, uri, 11);
    assert.match(doc, /\]\(command\u200b:pss\.number\.flipBit/);
    assert.match(doc, /<command\u200b:x>/);
    assert.doesNotMatch(doc, /command:/);
  } finally {
    await c.close();
  }
});

test('completion: typed candidates with a text edit over the word, snippets only for clients that take them', async () => {
  const files = { 'lib.pss': 'enum color_e { RED, GREEN }\nfunction int add_f(int a, int b);\n' };
  const text = 'struct s {\n  rand color_e c;\n  constraint { c == GR; }\n  exec post_solve { int n = add }\n}\n';
  for (const snippetSupport of [true, false]) {
    const c = await startClient(files, { textDocument: { completion: { completionItem: { snippetSupport } } } });
    try {
      const uri = await c.open('use.pss', text);
      await c.waitDiagnostics(uri);
      type Item = { label: string; textEdit: { range: { start: { line: number; character: number }; end: unknown }; newText: string }; insertTextFormat: number };
      const enumList = (await c.rpc.sendRequest('textDocument/completion', { textDocument: { uri }, position: { line: 2, character: 22 } })) as { items: Item[] };
      const green = enumList.items.find((i) => i.label === 'GREEN')!;
      assert.ok(green, 'GREEN is offered where a color_e is expected');
      assert.deepEqual(green.textEdit.range, { start: { line: 2, character: 20 }, end: { line: 2, character: 22 } });
      const fnList = (await c.rpc.sendRequest('textDocument/completion', { textDocument: { uri }, position: { line: 3, character: 31 } })) as { items: Item[] };
      const add = fnList.items.find((i) => i.label === 'add_f')!;
      if (snippetSupport) {
        assert.equal(add.insertTextFormat, 2);
        assert.match(add.textEdit.newText, /^add_f\(\$\{1:a\}, \$\{2:b\}\)/);
      } else {
        assert.equal(add.insertTextFormat, 1);
        assert.equal(add.textEdit.newText, 'add_f(a, b)');
      }
    } finally {
      await c.close();
    }
  }
});

test('plainSnippet keeps placeholder text and drops tab stops', async () => {
  const { plainSnippet } = await import('../../src/server/server');
  assert.equal(plainSnippet('f(${1:a}, ${2:b})$0'), 'f(a, b)');
  assert.equal(plainSnippet('x ${1|in,out|} \\$y $'), 'x in $y $');
});

test('signature help: the function from another file, the active parameter and its doc', async () => {
  const c = await startClient({ 'lib.pss': '/** Adds.\n * @param a the first\n * @param b the second */\nfunction int add_f(int a, int b);\n' });
  try {
    const uri = await c.open('use.pss', 'struct s { exec post_solve { int n = add_f(1, ); } }\n');
    await c.waitDiagnostics(uri);
    type Help = { signatures: { label: string; parameters: { label: [number, number]; documentation?: { value: string } }[] }[]; activeParameter: number };
    const h = (await c.rpc.sendRequest('textDocument/signatureHelp', { textDocument: { uri }, position: { line: 0, character: 46 } })) as Help;
    const sig = h.signatures[0]!;
    assert.equal(h.activeParameter, 1);
    const [a, b] = sig.parameters[1]!.label;
    assert.equal(sig.label.slice(a, b), 'int b');
    assert.match(sig.parameters[1]!.documentation!.value, /the second/);
    assert.equal(await c.rpc.sendRequest('textDocument/signatureHelp', { textDocument: { uri }, position: { line: 0, character: 12 } }), null);
  } finally {
    await c.close();
  }
});

test('semantic tokens: PSS types by default, standard types for clients that list only those; full, delta and range', async () => {
  const text = 'component pss_top {\n  action a_a { }\n}\n';
  type Init = { capabilities: { semanticTokensProvider: { legend: { tokenTypes: string[] } } } };
  {
    const c = await startClient({});
    try {
      const uri = await c.open('t.pss', text);
      await c.waitDiagnostics(uri);
      const full = (await c.rpc.sendRequest('textDocument/semanticTokens/full', { textDocument: { uri } })) as { resultId: string; data: number[] };
      // pss_top is a component (type 1 in the PSS legend), a_a an action (2).
      assert.deepEqual(full.data, [0, 10, 7, 1, 1, 1, 9, 3, 2, 1]);
      c.change('t.pss', text.replace('a_a', 'a_b'), 2);
      const delta = (await c.rpc.sendRequest('textDocument/semanticTokens/full/delta', { textDocument: { uri }, previousResultId: full.resultId })) as { edits: unknown[] };
      assert.deepEqual(delta.edits, []); // same kinds at the same places
      const range = (await c.rpc.sendRequest('textDocument/semanticTokens/range', { textDocument: { uri }, range: { start: { line: 1, character: 0 }, end: { line: 2, character: 0 } } })) as { data: number[] };
      assert.deepEqual(range.data, [1, 9, 3, 2, 1]);
    } finally {
      await c.close();
    }
  }
  const standard = ['namespace', 'type', 'class', 'enum', 'struct', 'typeParameter', 'parameter', 'variable', 'property', 'enumMember', 'function', 'method', 'label', 'decorator', 'comment'];
  for (const [caps, opts, expectStandard] of [[standard, undefined, true], [standard, { semanticTokenTypes: 'pss' }, false], [undefined, undefined, false]] as const) {
    const { PassThrough } = await import('node:stream');
    const { createConnection } = await import('vscode-languageserver/node');
    const { createMessageConnection, StreamMessageReader, StreamMessageWriter } = await import('vscode-jsonrpc/node');
    const { startServer } = await import('../../src/server/server');
    const { findGrammarWasm } = await import('../../src/walker/parser');
    const a = new PassThrough();
    const b = new PassThrough();
    const conn = createConnection(new StreamMessageReader(a), new StreamMessageWriter(b));
    const server = startServer(conn, { wasmPath: findGrammarWasm()! });
    conn.listen();
    const rpc = createMessageConnection(new StreamMessageReader(b), new StreamMessageWriter(a));
    rpc.listen();
    const init = (await rpc.sendRequest('initialize', { processId: null, rootUri: null, capabilities: caps ? { textDocument: { semanticTokens: { tokenTypes: caps } } } : {}, initializationOptions: opts })) as Init;
    const types = init.capabilities.semanticTokensProvider.legend.tokenTypes;
    assert.equal(types.includes('component'), !expectStandard, JSON.stringify({ caps: !!caps, opts }));
    await server.workspace.ready;
    rpc.dispose();
    conn.dispose();
  }
});

test('edits reparse incrementally: the old tree is reused, and the result matches a fresh open', async () => {
  const c = await startClient({});
  try {
    const text = 'struct s {\n  int a;\n}\n';
    const uri = await c.open('t.pss', text);
    await c.waitDiagnostics(uri);
    const before = c.server.workspace.reparses;
    c.change('t.pss', 'struct s {\n  int a;\n  int b;\n}\n', 2);
    c.change('t.pss', 'struct s {\n  int a;\n  int b = a;\n}\n', 3);
    const d = await c.waitDiagnostics(uri, () => c.server.workspace.reparses >= before + 2);
    assert.deepEqual(d, []);
    const ws = c.server.workspace;
    const file = ws.fileOf(uri)!;
    const tree = ws.typer.treeOf(file)!;
    assert.equal(tree.rootNode.toString(), ws.parser.parse('struct s {\n  int a;\n  int b = a;\n}\n').rootNode.toString());
  } finally {
    await c.close();
  }
});

test('definition and references: locations in other files, including ones never opened', async () => {
  const c = await startClient({ 'lib.pss': 'struct cfg_s { rand int n; }\n' });
  try {
    const uri = await c.open('use.pss', 'struct u_s { cfg_s c; constraint { c.n < 4; } }\n');
    await c.waitDiagnostics(uri);
    type Loc = { uri: string; range: { start: { line: number; character: number }; end: { line: number; character: number } } };
    const def = (await c.rpc.sendRequest('textDocument/definition', { textDocument: { uri }, position: { line: 0, character: 37 } })) as Loc[];
    assert.deepEqual(def, [{ uri: c.uri('lib.pss'), range: { start: { line: 0, character: 24 }, end: { line: 0, character: 25 } } }]);
    const refs = (await c.rpc.sendRequest('textDocument/references', { textDocument: { uri }, position: { line: 0, character: 14 }, context: { includeDeclaration: true } })) as Loc[];
    assert.deepEqual(refs.map((r) => [r.uri === c.uri('lib.pss') ? 'lib' : 'use', r.range.start.character]), [['lib', 7], ['use', 13]]);
    // A name of the built-in core library has nowhere to go in the editor.
    const core = await c.open('core.pss', 'import std_pkg::*;\n');
    await c.waitDiagnostics(core);
    assert.deepEqual(await c.rpc.sendRequest('textDocument/definition', { textDocument: { uri: core }, position: { line: 0, character: 9 } }), []);
  } finally {
    await c.close();
  }
});

test('doxygen request: a template for the declaration on the one-based line the client sends', async () => {
  const c = await startClient({});
  try {
    const uri = await c.open('t.pss', 'component top_c {\n  function int f(int x);\n}\n');
    await c.waitDiagnostics(uri);
    const r = (await c.rpc.sendRequest('dsp/RequestDoxygenGeneration', { line: '  function int f(int x);', lineNumber: 2, fileURI: uri })) as { keyword: string; content: string };
    assert.deepEqual(r, { keyword: 'f', content: '/**\n * @brief f\n * @param x\n * @return\n */' });
  } finally {
    await c.close();
  }
});

test('doc hints: a constant outside a parameter hint in another file is a warning in the editor', async () => {
  const c = await startClient({ 'lib.pss': '/** Sets.\n * @param n count @range 1..4 */\nfunction void set_f(int n);\n' });
  try {
    const uri = await c.open('use.pss', 'struct s { exec post_solve { set_f(9); } }\n');
    const d = await c.waitDiagnostics(uri, (x) => x.length === 1);
    assert.equal(d[0]!.code, 'hint-range');
    assert.equal(d[0]!.severity, 2);
    assert.match(d[0]!.message, /@range 1\.\.4 \(lib\.pss:2\)/);
  } finally {
    await c.close();
  }
});

test('formatting: one edit with the formatted text; settings pushed by the client apply; error lines stay', async () => {
  const c = await startClient({});
  try {
    const text = 'component c\n{\nint a=1;\nint long_b=2;\n  rand  int  = ;\n}\n';
    const uri = await c.open('f.pss', text);
    const apply = (edits: { range: { start: { line: number; character: number }; end: { line: number; character: number } }; newText: string }[]): string => {
      const at = (p: { line: number; character: number }): number => text.split('\n').slice(0, p.line).join('\n').length + (p.line ? 1 : 0) + p.character;
      assert.equal(edits.length, 1);
      return text.slice(0, at(edits[0].range.start)) + edits[0].newText + text.slice(at(edits[0].range.end));
    };
    const edits = await c.rpc.sendRequest('textDocument/formatting', { textDocument: { uri }, options: { tabSize: 4, insertSpaces: true } });
    assert.equal(apply(edits as never), 'component c {\n    int a      = 1;\n    int long_b = 2;\n  rand  int  = ;\n}\n');
    await c.rpc.sendNotification('workspace/didChangeConfiguration', { settings: { PSS: { tabspaces: 2, formatPatterns: [] } } });
    const edits2 = await c.rpc.sendRequest('textDocument/formatting', { textDocument: { uri }, options: { tabSize: 4, insertSpaces: true } });
    assert.equal(apply(edits2 as never), 'component c {\n  int a = 1;\n  int long_b = 2;\n  rand  int  = ;\n}\n');
  } finally {
    await c.close();
  }
});
