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
 * Tests of the project-wide queries (src/index/queries.ts) and of the index
 * staying right as files change.
 */

import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { project, type Project } from './harness';
import { getParser } from '../walker/helpers';
import { summarize } from '../../src/walker/pssWalker';
import { lineCol } from '../../src/walker/summary';
import { isDecl, type DeclSym, type Sym } from '../../src/index/projectIndex';
import { allSubtypesOf, matchScore, referencesTo, subtypesOf, workspaceSymbols } from '../../src/index/queries';

/** `path:line:col` of each location, for readable comparisons. */
function where(p: Project, locs: { file: number; start: number }[]): string[] {
  return locs.map((l) => {
    const f = p.index.file(l.file)!;
    const lc = lineCol(f.summary, l.start);
    return `${f.path}:${lc.line + 1}:${lc.character + 1}`;
  });
}

function tag(p: Project, name: string): DeclSym {
  const s = p.tags.get(name);
  assert.ok(s && isDecl(s), `no tag ${name}`);
  return s as DeclSym;
}

const LIB = `
package lib_p {
  struct cfg_s /*#cfg*/ { rand int n; }
  struct other_p_cfg { }
  component dev_c { cfg_s c; }
}
package shadow_p { struct cfg_s /*#shadow_cfg*/ { } }
`;

test('referencesTo: every use across files, through imports, qualified names and extensions, not same-named declarations elsewhere', async () => {
  const p = await project({
    'lib.pss': LIB,
    'use.pss': `
import lib_p::cfg_s;
package use_p {
  import shadow_p::*;
  struct own_s { cfg_s mine; lib_p::cfg_s theirs; }
}
component top_c { cfg_s a; lib_p::cfg_s b; }
extend struct lib_p::cfg_s { rand int m; }
struct derived_s : lib_p::cfg_s { }
`,
  });
  const cfg = tag(p, 'cfg');
  assert.deepEqual(where(p, referencesTo(p.resolver, cfg)), [
    'lib.pss:5:21', // dev_c { cfg_s c; }
    'use.pss:2:15', // import lib_p::cfg_s;
    'use.pss:5:37', // lib_p::cfg_s theirs (the unqualified cfg_s there is shadow_p's: 18.3 c)
    'use.pss:7:19', // top_c { cfg_s a; ...
    'use.pss:7:35', // ... lib_p::cfg_s b; }
    'use.pss:8:22', // extend struct lib_p::cfg_s
    'use.pss:9:27', // derived_s : lib_p::cfg_s
  ]);
  assert.deepEqual(where(p, referencesTo(p.resolver, cfg, { includeDeclaration: true })).slice(0, 1), ['lib.pss:3:10']);
  assert.deepEqual(where(p, referencesTo(p.resolver, tag(p, 'shadow_cfg'))), ['use.pss:5:18']);
});

test('referencesTo: fields through member chains, and packages', async () => {
  const p = await project({
    'a.pss': `
package net_p { struct pkt_s { rand int len /*#len*/; } }
component top_c {
  import net_p::*;
  pkt_s p;
  action send_a { rand net_p::pkt_s q; constraint { q.len < 10; comp.p.len > 0; } }
}
`,
  });
  assert.deepEqual(where(p, referencesTo(p.resolver, tag(p, 'len'))), ['a.pss:6:55', 'a.pss:6:72']);
  assert.deepEqual(where(p, referencesTo(p.resolver, { pkg: 'net_p' } as Sym)), ['a.pss:4:10', 'a.pss:6:24']);
});

test('subtypesOf: direct and indirect subtypes, across files and through templates', async () => {
  const p = await project({
    'base.pss': `
struct base_s /*#base*/ { }
struct mid_s /*#mid*/ : base_s { }
struct tmpl_s /*#tmpl*/ <type T = base_s> : base_s { }
`,
    'more.pss': `
package q_p { struct base_s { } struct fake_s : base_s { } }
struct leaf_s /*#leaf*/ : mid_s { }
struct inst_s /*#inst*/ : tmpl_s<mid_s> { }
compile if (0 > 1) { struct dead_s : base_s { } }
`,
  });
  const names = (syms: DeclSym[]) => syms.map((s) => p.resolver.decl(s).name);
  assert.deepEqual(names(subtypesOf(p.resolver, tag(p, 'base'))), ['mid_s', 'tmpl_s']);
  assert.deepEqual(names(subtypesOf(p.resolver, tag(p, 'tmpl'))), ['inst_s']);
  assert.deepEqual(names(allSubtypesOf(p.resolver, tag(p, 'base'))).sort(), ['inst_s', 'leaf_s', 'mid_s', 'tmpl_s']);
  assert.deepEqual(names(subtypesOf(p.resolver, tag(p, 'leaf'))), []);
});

test('workspaceSymbols: exact, prefix, word starts, substring, then subsequence; with containers', async () => {
  const p = await project({
    'ws.pss': `
package dma_p {
  component dma_c {
    action dma_xfer_a { }
    action xfer_a { }
  }
  struct dma_cfg_s { }
  enum dir_e { DMA_TO_DEV, DEV_TO_DMA }
}
struct xfer { }
extend component dma_p::dma_c { action extra_xfer_a { } }
compile if (0 > 1) { struct xfer_dead_s { } }
`,
  });
  const list = (q: string) => workspaceSymbols(p.resolver, q).map((s) => `${s.container ? s.container + '::' : ''}${s.name}`);
  assert.deepEqual(list('xfer'), ['xfer', 'dma_p::dma_c::xfer_a', 'dma_p::dma_c::dma_xfer_a', 'dma_p::dma_c::extra_xfer_a']);
  assert.deepEqual(list('dxa'), ['dma_p::dma_c::dma_xfer_a']);
  assert.deepEqual(list('DMA_C').slice(0, 2), ['dma_p::dma_c', 'dma_p::dma_cfg_s']);
  assert.ok(list('to_dev').includes('dma_p::dir_e::DMA_TO_DEV'));
  assert.deepEqual(list('zzz'), []);
  assert.ok(!list('').some((n) => n.includes('xfer_dead_s')), 'inactive compile-if branch is not listed');
  assert.equal(workspaceSymbols(p.resolver, '', 3).length, 3);
});

test('matchScore orders kinds of match', () => {
  const s = (n: string, q: string) => matchScore(n, q);
  assert.equal(s('abc', 'xyz'), 0);
  assert.ok(s('xfer', 'xfer') > s('xfer_a', 'xfer'));
  assert.ok(s('xfer_a', 'xfer') > s('dma_xfer_a', 'dxa'));
  assert.ok(s('dma_xfer_a', 'dxa') > s('dma_xfer_a', 'xfer'));
  assert.ok(s('dma_xfer_a', 'xfer') > s('dma_xfer_a', 'dmxr'));
  assert.ok(s('dmaXferAction', 'dxa') > s('dmaxferaction', 'dxa'), 'capitals start words');
});

test('incremental: replacing, editing and removing files keeps names, resolution and counters right', async () => {
  const parser = await getParser();
  const p = await project({
    'defs.pss': 'package lib_p { struct cfg_s { rand int n; } }',
    'use.pss': 'import lib_p::*;\ncomponent top_c { cfg_s c; }',
  });
  const { index, resolver } = p;
  const use = p.ids.get('use.pss')!;
  const set = (path: string, text: string) => index.setFile(path, summarize(parser.parse(text), text));
  const refRow = (name: string) => {
    const s = index.file(use)!.summary;
    return [...Array(s.refs.length).keys()].find((i) => s.strings[s.refs.name[i]!] === name)!;
  };
  const resolvedName = () => resolver.resolveRef(use, refRow('cfg_s')).map((x) => (isDecl(x) ? `${index.file(x.file)!.path}:${resolver.decl(x).name}` : '?'));
  assert.deepEqual(resolvedName(), ['defs.pss:cfg_s']);

  // A body-only edit keeps the interface: the generation stays, the revision moves, answers stay right.
  const gen = index.generation;
  const rev = index.revision;
  set('defs.pss', 'package lib_p {\n  // moved down\n  struct cfg_s { rand int n; rand int extra; } }');
  assert.ok(index.revision > rev);
  assert.deepEqual(resolvedName(), ['defs.pss:cfg_s']);
  const genAfterFieldAdd = index.generation;
  assert.ok(genAfterFieldAdd > gen, 'a new field changes the interface');
  set('defs.pss', 'package lib_p {\n  // moved down again\n\n  struct cfg_s { rand int n; rand int extra; } }');
  assert.equal(index.generation, genAfterFieldAdd, 'comments and layout do not change the interface');

  // Renaming the type: the cached answer is dropped.
  set('defs.pss', 'package lib_p { struct config_s { } }');
  assert.deepEqual(resolvedName(), []);
  assert.deepEqual(index.filesMentioning('cfg_s'), [use]);

  // Another file now provides it.
  set('other.pss', 'package lib_p { struct cfg_s { } }');
  assert.deepEqual(resolvedName(), ['other.pss:cfg_s']);
  assert.equal(index.packageStatements('lib_p').length, 2);

  // Removing that file takes its declarations, package statements and names away.
  index.removeFile('other.pss');
  assert.deepEqual(resolvedName(), []);
  assert.equal(index.packageStatements('lib_p').length, 1);
  assert.equal(index.fileId('other.pss'), undefined);

  // Editing the user: its own refs are reread.
  set('use.pss', 'import lib_p::*;\ncomponent top_c { config_s c; }');
  assert.deepEqual(index.filesMentioning('cfg_s'), []);
  assert.deepEqual(index.filesMentioning('config_s'), [use]);
  const s = index.file(use)!.summary;
  const row = [...Array(s.refs.length).keys()].find((i) => s.strings[s.refs.name[i]!] === 'config_s')!;
  assert.equal(resolver.resolveRef(use, row).length, 1);
  assert.equal(index.fileId('use.pss'), use, 'a file keeps its id across updates');
});
