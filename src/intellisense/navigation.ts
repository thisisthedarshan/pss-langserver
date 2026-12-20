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
 * Go to definition, type definition and implementation, and find references:
 * the symbol at a position (a reference, a declaration's name, or a name in a
 * doc comment), where it and its type are declared, what extends or derives
 * from a type, and where a symbol is used across the project.
 */

import { isBuiltin, isDecl, isPackage, type DeclSym, type FileId, type Sym } from '../index/projectIndex';
import { TYPE_KINDS } from '../index/resolver';
import { referencesTo, type Location } from '../index/queries';
import { docHitAt, docRefsTo } from '../walker/docTable';
import type { Engine } from './engine';

export interface SymbolAt {
  /** What the name resolves to: several when it is ambiguous, none when it does not resolve. */
  syms: Sym[];
  /** Offsets of the name. */
  range: { start: number; end: number };
  /** The reference row, when the name is a reference. */
  ref?: number;
}

/** The name at `offset` and what it resolves to. */
export function symbolAt(e: Engine, file: FileId, offset: number): SymbolAt | undefined {
  const f = e.index.file(file);
  if (!f) return undefined;
  const s = f.summary;
  const table = e.docTable(file);
  const hit = table ? docHitAt(table, s, offset) : undefined;
  if (hit) {
    const range = { start: hit.start, end: hit.end };
    if (hit.decl >= 0) return { syms: [{ file, row: hit.decl }], range };
    return { syms: e.resolver.lookup({ file, scope: hit.scope, offset: hit.start }, hit.name), range };
  }
  const refs = s.refs;
  for (let i = 0; i < refs.length; i++) {
    if (refs.start[i]! > offset) break;
    if (offset > refs.end[i]!) continue;
    return { syms: e.resolver.resolveRef(file, i), range: { start: refs.start[i]!, end: refs.end[i]! }, ref: i };
  }
  for (let row = 0; row < s.decls.length; row++) {
    const d = s.decls[row]!;
    if (d.nameStart <= offset && offset <= d.nameEnd && d.nameEnd > d.nameStart) return { syms: [{ file, row }], range: { start: d.nameStart, end: d.nameEnd } };
  }
  return undefined;
}

/** Where a symbol is declared: a declaration's name, or every `package` statement of a package. Built-in attributes have none. */
export function declarationsOf(e: Engine, sym: Sym): Location[] {
  if (isBuiltin(sym)) return [];
  if (isPackage(sym)) {
    return e.index.packageStatements(sym.pkg).flatMap((p) => {
      const s = e.index.file(p.file)!.summary;
      const row = s.scopes[p.scope]?.decl ?? -1;
      const d = s.decls[row];
      return d ? [{ file: p.file, start: d.nameStart, end: d.nameEnd }] : [];
    });
  }
  const d = e.resolver.decl(sym);
  return [{ file: sym.file, start: d.nameStart, end: d.nameEnd }];
}

/** The declarations of the name at `offset`. */
export function definitionAt(e: Engine, file: FileId, offset: number): Location[] {
  const at = symbolAt(e, file, offset);
  return at ? dedupe(at.syms.flatMap((s) => declarationsOf(e, s))) : [];
}

/** The declarations of the type of the name at `offset`: of a field, handle, parameter or function (its return type); a type is its own. */
export function typeDefinitionAt(e: Engine, file: FileId, offset: number): Location[] {
  const at = symbolAt(e, file, offset);
  if (!at) return [];
  const types = at.syms.flatMap((s) => (isDecl(s) && TYPE_KINDS.has(e.resolver.decl(s).kind) ? [s] : e.resolver.typeOf(s, { called: true })));
  return dedupe(types.flatMap((t) => declarationsOf(e, t)));
}

/**
 * For a type at `offset`: its `extend` statements and the types derived from
 * it, the places that add to it. For anything else: its declarations.
 */
export function implementationAt(e: Engine, file: FileId, offset: number): Location[] {
  const at = symbolAt(e, file, offset);
  if (!at) return [];
  const out: Location[] = [];
  for (const s of at.syms) {
    if (!isDecl(s) || !TYPE_KINDS.has(e.resolver.decl(s).kind)) {
      out.push(...declarationsOf(e, s));
      continue;
    }
    for (const { file: f, ext } of e.resolver.extensionsOf(s)) {
      const t = ext.target;
      out.push(t.k === 'named' ? { file: f, start: t.start, end: t.end } : { file: f, start: ext.start, end: ext.end });
    }
    out.push(...derivedFrom(e, s).flatMap((d) => declarationsOf(e, d)));
  }
  return dedupe(out);
}

/** The types whose supertype is `type`. */
function derivedFrom(e: Engine, type: DeclSym): DeclSym[] {
  const out: DeclSym[] = [];
  for (const f of e.index.allFiles()) {
    f.summary.decls.forEach((d, row) => {
      if (!d.super) return;
      const sub = { file: f.id, row };
      if (e.resolver.supertypes(sub).some((t) => t.file === type.file && t.row === type.row)) out.push(sub);
    });
  }
  return out;
}

/** Every use of the name at `offset` across the project, its declaration first when asked for. */
export function referencesAt(e: Engine, file: FileId, offset: number, includeDeclaration: boolean): Location[] {
  const at = symbolAt(e, file, offset);
  if (!at) return [];
  const out: Location[] = [];
  for (const s of at.syms) {
    if (includeDeclaration) out.push(...declarationsOf(e, s));
    if (isPackage(s)) out.push(...packageReferences(e, s.pkg));
    else out.push(...referencesTo(e.resolver, s).map(({ file, start, end }) => ({ file, start, end })));
    if (!isPackage(s) && !isBuiltin(s)) {
      // A parameter is also named in its function's doc comment (`@param`, `@p`).
      const t = e.docTable(s.file);
      if (t) out.push(...docRefsTo(t, e.index.file(s.file)!.summary, s.row).map((r) => ({ file: s.file, ...r })));
    }
  }
  return dedupe(out);
}

/** References that resolve to a package (`p::x`, `import p::*`). */
function packageReferences(e: Engine, pkg: string): Location[] {
  const name = pkg.slice(pkg.lastIndexOf(':') + 1);
  const out: Location[] = [];
  for (const id of e.index.filesMentioning(name)) {
    const s = e.index.file(id)!.summary;
    const n = s.strings.indexOf(name);
    if (n < 0) continue;
    for (let i = 0; i < s.refs.length; i++) {
      if (s.refs.name[i] !== n) continue;
      if (e.resolver.resolveRef(id, i).some((x) => isPackage(x) && x.pkg === pkg)) out.push({ file: id, start: s.refs.start[i]!, end: s.refs.end[i]! });
    }
  }
  return out;
}

function dedupe(locs: Location[]): Location[] {
  const seen = new Set<string>();
  return locs.filter((l) => {
    const k = `${l.file}:${l.start}:${l.end}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
