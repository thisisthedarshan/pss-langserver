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

/* Projects in one folder: nearest declarations, conflicts, file lists. */

import * as assert from 'node:assert/strict';
import * as path from 'node:path';
import { test } from 'node:test';
import { ProjectScope, nearest } from '../../src/index/projectScope';
import { readFileList } from '../../src/server/fileList';
import { startClient } from './client';

type Loc = { uri: string; range: { start: { line: number } } };

test('file list: -pss, nesting, comments, quotes, variables; other paths and options are skipped', () => {
  const files: Record<string, string> = {
    '/w/top.f': '// project\n-pss base.pss  # the base\n"labs/one two.pss" -f sub/more.f\n+incdir+x  rtl.sv  $LAB/b.pss\n-f top.f\n',
    '/w/sub/more.f': 'c.pss ../base.pss\n',
  };
  const l = readFileList('/w/top.f', (p) => files[p], { LAB: 'labs' });
  assert.deepEqual(l.files, ['/w/base.pss', '/w/labs/one two.pss', '/w/sub/c.pss', '/w/labs/b.pss']);
  assert.deepEqual(l.lists, ['/w/top.f', '/w/sub/more.f']);
  assert.deepEqual(l.problems.map((p) => p.message.split(' ').slice(0, 2).join(' ')), ['Option +incdir+x', 'top.f includes']);
});

test('project scope: lists limit what a file sees; the nearest of duplicates wins; relatedness', () => {
  const s = new ProjectScope();
  const p = (x: string) => path.join('/w', x);
  assert.ok(s.visible(p('a/x.pss'), p('b/y.pss')));
  assert.equal(s.distance(p('labs/a/x.pss'), p('labs/a/y.pss')), 0);
  assert.equal(s.distance(p('labs/a/x.pss'), p('labs/b/y.pss')), 2);
  assert.deepEqual(nearest(s, p('labs/a/x.pss'), [p('labs/b/y.pss'), p('labs/a/z.pss'), p('platform/q.pss')], (x) => x), [p('labs/a/z.pss')]);
  assert.ok(s.related(p('labs/a/x.pss'), p('labs/a/deep/y.pss')));
  assert.ok(!s.related(p('labs/a/x.pss'), p('labs/b/y.pss')));
  s.setList(p('a.f'), [p('base.pss'), p('labs/a/x.pss')]);
  assert.ok(s.visible(p('labs/a/x.pss'), p('base.pss')));
  assert.ok(!s.visible(p('labs/a/x.pss'), p('labs/b/y.pss')));
  assert.ok(!s.visible(p('labs/b/y.pss'), p('labs/a/x.pss')), 'a file in no list does not see listed files');
  assert.ok(s.related(p('labs/a/x.pss'), p('base.pss')), 'a shared list makes files related across folders');
  assert.ok(s.visible(p('labs/a/x.pss'), 'pss-core:std_pkg.pss'));
});

const LABS = {
  'common/base.pss': 'component pss_top {\n  bit[8] id;\n}\n',
  'labs/a/a.pss': 'extend component pss_top {\n  bit[8] dma;\n  function bit[32] copy(bit[32] n) { return n; }\n  action xfer {\n    exec body { bit[32] v = comp.copy(1); }\n  }\n}\n',
  'labs/b/b.pss': 'extend component pss_top {\n  bit[8] dma;\n  action copy { }\n}\nstruct only_b_s { int x; }\n',
};

test('labs in one folder: each sees its own declarations; no conflicts across them', async () => {
  const c = await startClient({ ...LABS, 'labs/a/a2.pss': 'extend component pss_top {\n  bit[8] dma;\n}\n' });
  try {
    const uri = await c.open('labs/a/a.pss', LABS['labs/a/a.pss']);
    const def = (await c.rpc.sendRequest('textDocument/definition', { textDocument: { uri }, position: { line: 4, character: 34 } })) as Loc[];
    assert.deepEqual(def.map((l) => [path.relative(c.root, new URL(l.uri).pathname), l.range.start.line]), [['labs/a/a.pss', 2]]);
    const h = (await c.rpc.sendRequest('textDocument/hover', { textDocument: { uri }, position: { line: 4, character: 34 } })) as { contents: { value: string } };
    assert.match(h.contents.value, /function bit\[32\] copy/);
    // a2.pss is in the same folder as a.pss: its 'dma' conflicts; b.pss's does not
    const d2 = await c.waitDiagnostics(await c.open('labs/a/a2.pss', 'extend component pss_top {\n  bit[8] dma;\n}\n'));
    assert.deepEqual(d2.map((x) => x.code), ['extension-field']);
    assert.match(d2[0]!.message, /a\.pss/);
    const db = await c.waitDiagnostics(await c.open('labs/b/b.pss', LABS['labs/b/b.pss']));
    assert.deepEqual(db, []);
  } finally {
    await c.close();
  }
});

test('a file list makes a project: its files see only each other', async () => {
  const use = 'extend component pss_top {\n  only_b_s s;\n}\n';
  const c = await startClient({ ...LABS, 'labs/a/use.pss': use, 'a.f': 'common/base.pss labs/a/a.pss labs/a/use.pss\n' });
  try {
    const d = await c.waitDiagnostics(await c.open('labs/a/use.pss', use));
    assert.deepEqual(d.map((x) => x.code), ['unresolved-type']);
  } finally {
    await c.close();
  }
});
