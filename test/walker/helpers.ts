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

/* Test helpers: a shared parser and readable views of a summary. */

import { loadPssParser, PssParser, Tree } from '../../src/walker/parser';
import { summarize } from '../../src/walker/pssWalker';
import { RecoveryOptions, summarizeWithRecovery } from '../../src/walker/recovery';
import { Decl, FileSummary, RefFlag, Role } from '../../src/walker/summary';

let parser: Promise<PssParser> | undefined;

export function getParser(): Promise<PssParser> {
  parser ??= loadPssParser();
  return parser;
}

export interface Summarized {
  s: FileSummary;
  tree: Tree;
  text: string;
}

export async function summarizeText(text: string): Promise<Summarized> {
  const tree = (await getParser()).parse(text);
  return { s: summarize(tree, text), tree, text };
}

/** Like `summarizeText`, through the recovery (recovery.ts). */
export async function summarizeRecovered(text: string, opts: RecoveryOptions = {}): Promise<Summarized> {
  const p = await getParser();
  const tree = p.parse(text);
  return { s: summarizeWithRecovery(p, tree, text, opts), tree, text };
}

/** The declarations called `name` (all of them, in order). */
export function declsNamed(s: FileSummary, name: string): Decl[] {
  return s.decls.filter((d) => d.name === name);
}

/** The single declaration called `name`; fails if there is not exactly one. */
export function decl(s: FileSummary, name: string): Decl {
  const found = declsNamed(s, name);
  if (found.length !== 1) throw new Error(`expected one declaration '${name}', found ${found.length}`);
  return found[0]!;
}

export interface RefRow {
  row: number;
  name: string;
  start: number;
  end: number;
  scope: number;
  role: Role;
  roleName: string;
  flags: number;
  head: number;
}

export function refs(s: FileSummary): RefRow[] {
  const out: RefRow[] = [];
  for (let i = 0; i < s.refs.length; i++) {
    const role = s.refs.role[i]! as Role;
    out.push({
      row: i,
      name: s.strings[s.refs.name[i]!]!,
      start: s.refs.start[i]!,
      end: s.refs.end[i]!,
      scope: s.refs.scope[i]!,
      role,
      roleName: Role[role]!,
      flags: s.refs.flags[i]!,
      head: s.refs.head[i]!,
    });
  }
  return out;
}

/** The chains as `name.name:ROLE` strings, e.g. `a.b.c:WRITE`, `p::T:TYPE`. */
export function chains(s: FileSummary): string[] {
  const rows = refs(s);
  const byHead = new Map<number, RefRow[]>();
  for (const r of rows) byHead.set(r.head, [...(byHead.get(r.head) ?? []), r]);
  return [...byHead.values()].map((c) => c.map((r, i) => (i ? (c[i - 1]!.flags & RefFlag.NS ? '::' : '.') : '') + r.name).join('') + ':' + c[c.length - 1]!.roleName);
}

/** The kind of the scope a declaration sits in. */
export function scopeKind(s: FileSummary, d: Decl): string {
  return s.scopes[d.scope]!.kind;
}
