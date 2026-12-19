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
 * Project-wide questions answered from the index and the resolver: the
 * references to a declaration, the types derived from a type, and the
 * declarations matching a workspace-symbol query.
 *
 * Each narrows the search with the index's name-to-files map before
 * resolving anything, so a query reads only the files that mention the name.
 */

import { isDecl, sameSym, type DeclSym, type FileId, type Sym } from './projectIndex';
import { TYPE_KINDS, type Resolver } from './resolver';
import { Role, type Decl } from '../walker/summary';

export interface Location {
  file: FileId;
  start: number;
  end: number;
}

export interface Reference extends Location {
  /** How the name is used there. */
  role: Role;
}

/**
 * Where `sym` is referred to across the project, in file order then position.
 * With `includeDeclaration`, its own name comes first.
 */
export function referencesTo(r: Resolver, sym: Sym, opts: { includeDeclaration?: boolean } = {}): Reference[] {
  const name = symName(r, sym);
  if (!name) return [];
  const out: Reference[] = [];
  if (opts.includeDeclaration && isDecl(sym)) {
    const d = r.decl(sym);
    out.push({ file: sym.file, start: d.nameStart, end: d.nameEnd, role: Role.READ });
  }
  const files = r.index.filesMentioning(name)
    .map((id) => r.index.file(id)!)
    .sort((a, b) => a.order - b.order || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const f of files) {
    const s = f.summary;
    const id = s.strings.indexOf(name);
    if (id < 0) continue;
    for (let i = 0; i < s.refs.length; i++) {
      if (s.refs.name[i] !== id) continue;
      if (r.resolveRef(f.id, i).some((x) => sameSym(x, sym))) out.push({ file: f.id, start: s.refs.start[i]!, end: s.refs.end[i]!, role: s.refs.role[i]! as Role });
    }
  }
  return out;
}

/** The types that name `type` as their direct supertype, in file order. */
export function subtypesOf(r: Resolver, type: DeclSym): DeclSym[] {
  const name = r.decl(type).name;
  const out: DeclSym[] = [];
  for (const id of r.index.filesMentioning(name)) {
    const s = r.index.file(id)!.summary;
    s.decls.forEach((d, row) => {
      if (d.super?.k !== 'named' || d.super.path[d.super.path.length - 1]!.name !== name) return;
      const sub = { file: id, row };
      if (r.isActive(sub) && r.supertypes(sub).some((x) => sameSym(x, type))) out.push(sub);
    });
  }
  return out.sort((a, b) => r.index.file(a.file)!.order - r.index.file(b.file)!.order || a.file - b.file || a.row - b.row);
}

/** All types derived from `type`, directly or not, each once. */
export function allSubtypesOf(r: Resolver, type: DeclSym): DeclSym[] {
  const seen = new Set<string>();
  const out: DeclSym[] = [];
  const visit = (t: DeclSym) => {
    for (const s of subtypesOf(r, t)) {
      const k = `${s.file}:${s.row}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(s);
      visit(s);
    }
  };
  visit(type);
  return out;
}

export interface WorkspaceSymbol {
  sym: DeclSym;
  name: string;
  kind: Decl['kind'];
  /** The package and enclosing types, `pkg::comp_c`; empty in the global package. */
  container: string;
  score: number;
}

/** Declarations worth listing in a workspace-symbol search: what a reader looks a name up for. */
const SYMBOL_KINDS = new Set<Decl['kind']>([
  ...TYPE_KINDS, 'package', 'function', 'enumItem', 'constField', 'overrideAction', 'symbol',
]);

/**
 * Declarations whose names match `query` (design 16): by prefix, then by
 * word starts (`dxa` finds `dma_xfer_a`), then as a subsequence, case
 * ignored. Best first, at most `limit`. An empty query lists types and
 * packages by name.
 */
export function workspaceSymbols(r: Resolver, query: string, limit = 200): WorkspaceSymbol[] {
  const q = query.toLowerCase();
  const out: WorkspaceSymbol[] = [];
  for (const f of r.index.allFiles()) {
    const s = f.summary;
    s.decls.forEach((d, row) => {
      if (!d.name || !SYMBOL_KINDS.has(d.kind)) return;
      const score = q ? matchScore(d.name, q) : 1;
      if (score <= 0) return;
      const sym = { file: f.id, row };
      if (!r.isActive(sym)) return;
      out.push({ sym, name: d.name, kind: d.kind, container: containerOf(r, sym), score });
    });
  }
  out.sort((a, b) => b.score - a.score || a.name.length - b.name.length || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || a.container.localeCompare(b.container));
  return out.slice(0, limit);
}

/**
 * How well `name` matches a lower-case query: 0 for no match. Exact beats
 * prefix, prefix beats word starts (after `_`, or a capital), and those
 * beat a plain subsequence; an earlier, tighter subsequence scores higher.
 */
export function matchScore(name: string, q: string): number {
  const n = name.toLowerCase();
  if (n === q) return 1000;
  if (n.startsWith(q)) return 800 - Math.min(n.length - q.length, 100);
  const starts = wordStarts(name);
  if (subsequenceOf(starts.map((i) => n[i]).join(''), q)) return 600 - Math.min(starts.length, 100);
  const at = n.indexOf(q);
  if (at >= 0) return 500 - Math.min(at, 100);
  let gaps = 0;
  let last = -1;
  for (const ch of q) {
    const i = n.indexOf(ch, last + 1);
    if (i < 0) return 0;
    if (last >= 0) gaps += i - last - 1;
    last = i;
  }
  return Math.max(1, 300 - gaps);
}

function wordStarts(name: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < name.length; i++) {
    const c = name[i]!;
    if (c === '_') continue;
    const prev = i > 0 ? name[i - 1]! : '_';
    if (prev === '_' || (c >= 'A' && c <= 'Z' && !(prev >= 'A' && prev <= 'Z')) || (c >= '0' && c <= '9' && !(prev >= '0' && prev <= '9'))) out.push(i);
  }
  return out;
}

function subsequenceOf(text: string, q: string): boolean {
  let i = 0;
  for (const ch of text) if (ch === q[i]) i++;
  return i === q.length;
}

/** `pkg::outer_c` for a declaration: its package, then the types it is declared in. */
export function containerOf(r: Resolver, sym: DeclSym): string {
  const f = r.index.file(sym.file)!;
  const s = f.summary;
  const parts: string[] = [];
  let scope = s.decls[sym.row]!.scope;
  let pkg = '';
  while (scope >= 0) {
    const sc = s.scopes[scope]!;
    if (sc.kind === 'package' || sc.kind === 'file') {
      pkg = sc.pkg;
      break;
    }
    if (sc.decl >= 0 && TYPE_KINDS.has(s.decls[sc.decl]!.kind)) parts.unshift(s.decls[sc.decl]!.name);
    else if (sc.kind === 'extend') {
      const ext = s.extensions.find((e) => e.scope === scope);
      const target = ext ? r.extensionTarget(sym.file, ext) : undefined;
      if (target) {
        parts.unshift(r.decl(target).name);
        const outer = containerOf(r, target);
        return [outer, ...parts].filter(Boolean).join('::');
      }
    }
    scope = sc.parent;
  }
  return [pkg, ...parts].filter(Boolean).join('::');
}

function symName(r: Resolver, sym: Sym): string | undefined {
  if (isDecl(sym)) return r.decl(sym).name;
  if ('pkg' in sym) return sym.pkg.split('::').pop();
  return sym.builtin;
}
