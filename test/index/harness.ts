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
 * A self-checking harness for the resolver. Test sources carry markers in
 * comments, which do not change what is parsed:
 *
 *   struct s /*#p1s*\/ { }      tags the declaration whose name ends just before
 *   s /*=p1s*\/ f;              the reference ending just before must resolve to p1s
 *   x /*=a,b*\/                 ...to exactly these (any order)
 *   p2 /*=pkg:p1::p2*\/          ...to a package
 *   S1 /*=none*\/                ...to nothing
 *   message /*=core*\/           ...to one declaration of the core library
 *
 * `check` resolves every `=` marker and returns the mismatches, so a test
 * shows them all at once.
 */

import { getParser } from '../walker/helpers';
import { summarize } from '../../src/walker/pssWalker';
import { ProjectIndex, isBuiltin, isPackage, symKey, type FileId, type Sym } from '../../src/index/projectIndex';
import { Resolver } from '../../src/index/resolver';
import { addCoreLibrary, isCorePath } from '../../src/index/coreLibrary';
import { lineCol, type FileSummary } from '../../src/walker/summary';
import { Typer } from '../../src/index/typer';
import type { Tree } from '../../src/walker/parser';

export interface Project {
  index: ProjectIndex;
  resolver: Resolver;
  ids: Map<string, FileId>;
  texts: Map<string, string>;
  /** Tag → declaration. */
  tags: Map<string, Sym>;
  /** Symbol key → tag. */
  names: Map<string, string>;
}

const MARK = /\/\*([#=])([^*]*)\*\//g;

export async function project(files: Record<string, string>, opts: { core?: boolean } = {}): Promise<Project> {
  const parser = await getParser();
  const index = new ProjectIndex();
  if (opts.core) addCoreLibrary(index, parser);
  const ids = new Map<string, FileId>();
  const texts = new Map<string, string>();
  for (const [path, text] of Object.entries(files)) {
    const s = summarize(parser.parse(text), text);
    const errors = s.diagnostics.filter((d) => d.severity === 1);
    if (errors.length) {
      throw new Error(`${path} does not parse cleanly:\n` + errors.map((d) => { const lc = lineCol(s, d.start); return `  ${lc.line + 1}:${lc.character + 1} ${d.message}`; }).join('\n'));
    }
    ids.set(path, index.setFile(path, s));
    texts.set(path, text);
  }
  const p: Project = { index, resolver: new Resolver(index), ids, texts, tags: new Map(), names: new Map() };
  for (const [path, text] of texts) {
    const file = ids.get(path)!;
    const s = index.file(file)!.summary;
    for (const m of text.matchAll(MARK)) {
      if (m[1] !== '#') continue;
      const row = declBefore(s, m.index);
      if (row < 0) throw new Error(`${path}: no declaration before tag ${m[2]}`);
      if (p.tags.has(m[2]!)) throw new Error(`duplicate tag ${m[2]}`);
      const sym = { file, row };
      p.tags.set(m[2]!, sym);
      p.names.set(symKey(sym), m[2]!);
    }
  }
  return p;
}

/** The declaration whose name ends last at or before `offset`. */
function declBefore(s: FileSummary, offset: number): number {
  let best = -1;
  s.decls.forEach((d, row) => {
    if (d.nameEnd <= offset && (best < 0 || d.nameEnd > s.decls[best]!.nameEnd)) best = row;
  });
  return best;
}

/** The reference row ending last at or before `offset`. */
export function refBefore(s: FileSummary, offset: number): number {
  let best = -1;
  for (let i = 0; i < s.refs.length; i++) {
    if (s.refs.end[i]! <= offset && (best < 0 || s.refs.end[i]! > s.refs.end[best]!)) best = i;
  }
  return best;
}

/** A readable name for a resolved symbol: its tag, `pkg:path`, or its kind, name and place. */
export function nameOf(p: Project, sym: Sym): string {
  if (isPackage(sym)) return 'pkg:' + sym.pkg;
  if (isBuiltin(sym)) return 'builtin:' + sym.builtin;
  const tag = p.names.get(symKey(sym));
  if (tag) return tag;
  const f = p.index.file(sym.file)!;
  if (isCorePath(f.path)) return 'core';
  const d = f.summary.decls[sym.row]!;
  const lc = lineCol(f.summary, d.nameStart);
  return `${d.kind} ${d.name}@${f.path}:${lc.line + 1}:${lc.character + 1}`;
}

/** Every `=` marker that does not resolve as stated, as readable lines. */
export function check(p: Project): string[] {
  const bad: string[] = [];
  let count = 0;
  for (const [path, text] of p.texts) {
    const file = p.ids.get(path)!;
    const s = p.index.file(file)!.summary;
    for (const m of text.matchAll(MARK)) {
      if (m[1] !== '=') continue;
      count++;
      const row = refBefore(s, m.index);
      const lc = lineCol(s, m.index);
      const where = `${path}:${lc.line + 1}:${lc.character + 1}`;
      if (row < 0) {
        bad.push(`${where}: no reference before the marker`);
        continue;
      }
      const want = m[2] === 'none' ? [] : m[2]!.split(',').map((x) => x.trim()).sort();
      const got = p.resolver.resolveRef(file, row).map((x) => nameOf(p, x)).sort();
      if (want.join(' ') !== got.join(' ')) {
        bad.push(`${where}: '${s.strings[s.refs.name[row]!]}' resolved to [${got.join(', ')}], expected [${want.join(', ')}]`);
      }
    }
  }
  if (!count) bad.push('no markers checked');
  return bad;
}

/** Resolves every reference of every file; returns the count and the unresolved ones. */
export function resolveAll(p: Project): { total: number; unresolved: string[] } {
  let total = 0;
  const unresolved: string[] = [];
  for (const [path, file] of p.ids) {
    const s = p.index.file(file)!.summary;
    for (let i = 0; i < s.refs.length; i++) {
      total++;
      if (!p.resolver.resolveRef(file, i).length) {
        const lc = lineCol(s, s.refs.start[i]!);
        unresolved.push(`${path}:${lc.line + 1}:${lc.character + 1} ${s.strings[s.refs.name[i]!]}`);
      }
    }
  }
  return { total, unresolved };
}

const PROBLEM = /\/\*!([a-z-]+)\*\//g;

/**
 * Compares the problems `run` reports for each file with `/*!code*\/`
 * markers: a marker needs a problem with that code ending right before it
 * (only spaces between), and every problem needs a marker. Returns the
 * mismatches, as readable lines.
 */
export function checkProblems(p: Project, run: (file: FileId) => { start: number; end: number; code: string; message: string }[]): string[] {
  const bad: string[] = [];
  for (const [path, text] of p.texts) {
    const file = p.ids.get(path)!;
    const s = p.index.file(file)!.summary;
    const problems = run(file);
    const used = new Set<number>();
    for (const m of text.matchAll(PROBLEM)) {
      const i = problems.findIndex((x, k) => !used.has(k) && x.code === m[1] && x.end <= m.index && text.slice(x.end, m.index).trim() === '');
      const lc = lineCol(s, m.index);
      if (i < 0) bad.push(`${path}:${lc.line + 1}:${lc.character + 1}: expected ${m[1]}, got ${problems.filter((x) => Math.abs(x.end - m.index) < 60).map((x) => `${x.code}@${lineCol(s, x.end).line + 1}`).join(', ') || 'nothing near'}`);
      else used.add(i);
    }
    problems.forEach((x, k) => {
      if (used.has(k)) return;
      const lc = lineCol(s, x.start);
      bad.push(`${path}:${lc.line + 1}:${lc.character + 1}: unexpected ${x.code}: ${x.message}`);
    });
  }
  return bad;
}

/** A project with an expression typer over the parsed trees of its files. */
export async function typed(files: Record<string, string>, opts: { core?: boolean } = {}): Promise<{ p: Project; typer: Typer; trees: Map<string, Tree> }> {
  const p = await project(files, opts);
  const parser = await getParser();
  const typer = new Typer(p.resolver);
  const trees = new Map<string, Tree>();
  for (const [path, text] of p.texts) {
    const tree = parser.parse(text);
    trees.set(path, tree);
    typer.setTree(p.ids.get(path)!, tree);
  }
  return { p, typer, trees };
}
