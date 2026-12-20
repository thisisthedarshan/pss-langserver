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
 * The project index: the summaries of a project's files, and what name
 * resolution needs across them.
 *
 * - Packages: a package path to every `package` statement that makes it up,
 *   in any file (LRM 18.1.1 a); nested and path declarations
 *   (`package a { package b {} }`, `package a::b {}`) are the same package
 *   (18.1.2), and every prefix of a path is a package. Declarations outside
 *   any package belong to the unnamed global package, `""` (18.1).
 * - Package members: the declarations directly in those statements, by name.
 * - Extensions: every `extend` statement, attached to its target type by the
 *   resolver.
 * - Name → files: the files whose references mention a name.
 *
 * Updating a file replaces what it contributed. Two counters say what moved:
 * - `revision` increments on every change to any file. Declaration rows and
 *   scope numbers are positions in a file's summary, and an edit inside a
 *   body shifts those after it, so every cache holding rows is keyed by it.
 * - `generation` increments only when what other files can see changes (an
 *   interface hash, or a file added or removed): the signal to recheck other
 *   files' diagnostics.
 */

import { ProjectScope } from './projectScope';
import type { Decl, Extension, FileSummary, Import, TemplateArg } from '../walker/summary';

export type FileId = number;

/** A declaration in a file of the project. */
export interface DeclSym {
  file: FileId;
  row: number;
  /**
   * For a template type named with arguments (`claim_s<my_trait_s>`): the
   * arguments, where they are written, and the instance whose template
   * parameters they may name (`base_s<T>` inside a template).
   */
  args?: TemplateArg[];
  argsFrom?: { file: FileId; scope: number; offset: number };
  argsCtx?: DeclSym;
  /** For a member: the type instance it was found in, which binds its template parameters. */
  owner?: DeclSym;
}

/** A package (by its qualified path, `""` for the global package). */
export interface PackageSym {
  pkg: string;
}

/**
 * A built-in attribute, which no declaration states: `comp` of an action or
 * monitor (a ref to its context component), `uid` of every modeling element
 * (bit[32]), `instance_id` of a resource object (int), `initial` (bool) and
 * `prev` (a ref to the same state type) of a state object.
 */
export interface BuiltinSym {
  builtin: BuiltinName;
  /** The type that has it. */
  owner: DeclSym;
}

export type BuiltinName = 'comp' | 'uid' | 'instance_id' | 'initial' | 'prev';

export type Sym = DeclSym | PackageSym | BuiltinSym;

export const isPackage = (s: Sym): s is PackageSym => (s as PackageSym).pkg !== undefined;
export const isBuiltin = (s: Sym): s is BuiltinSym => (s as BuiltinSym).builtin !== undefined;
export const isDecl = (s: Sym): s is DeclSym => (s as DeclSym).row !== undefined;

export function symKey(s: Sym): string {
  if (isPackage(s)) return 'P:' + s.pkg;
  if (isBuiltin(s)) return `B:${s.builtin}:${s.owner.file}:${s.owner.row}`;
  return `D:${s.file}:${s.row}`;
}

export function sameSym(a: Sym, b: Sym): boolean {
  return symKey(a) === symKey(b);
}

/** What the index keeps for one file. */
export interface IndexedFile {
  id: FileId;
  path: string;
  summary: FileSummary;
  /** Position in the project's file order (the file list order when known). */
  order: number;
  /** Declaration rows by scope. */
  byScope: number[][];
  /** Import statements by the scope they appear in. */
  importsByScope: Map<number, Import[]>;
  /** The extension whose body is a scope, by scope. */
  extensionByScope: Map<number, Extension>;
}

/** A package statement: the file and its package scope (the file scope for the global package). */
export interface PackageStmt {
  file: FileId;
  scope: number;
}

export class ProjectIndex {
  /** Which files see each other (file lists; nearest declarations win). */
  readonly scope = new ProjectScope();
  private readonly files = new Map<FileId, IndexedFile>();
  private readonly paths = new Map<string, FileId>();
  private nextId = 1;
  private nextOrder = 0;
  /** Incremented on every change to any file. */
  revision = 0;
  /** Incremented when what other files can see changes. */
  generation = 0;

  private derivedRev = -1;
  private packageStmts = new Map<string, PackageStmt[]>();
  private packageChildren = new Map<string, Map<string, string>>();
  private memberCache = new Map<string, Map<string, DeclSym[]>>();
  private nameFiles = new Map<string, Set<FileId>>();

  /** Adds or replaces a file. Returns its id. */
  setFile(path: string, summary: FileSummary, order?: number): FileId {
    let id = this.paths.get(path);
    const old = id !== undefined ? this.files.get(id) : undefined;
    if (id === undefined) {
      id = this.nextId++;
      this.paths.set(path, id);
    }
    const byScope: number[][] = summary.scopes.map(() => []);
    summary.decls.forEach((d, row) => byScope[d.scope]?.push(row));
    const importsByScope = new Map<number, Import[]>();
    for (const imp of summary.imports) {
      const list = importsByScope.get(imp.scope);
      if (list) list.push(imp);
      else importsByScope.set(imp.scope, [imp]);
    }
    const extensionByScope = new Map<number, Extension>();
    for (const e of summary.extensions) extensionByScope.set(e.scope, e);
    this.files.set(id, { id, path, summary, order: order ?? old?.order ?? this.nextOrder++, byScope, importsByScope, extensionByScope });
    this.revision++;
    if (!old || old.summary.interfaceHash !== summary.interfaceHash) this.generation++;
    this.fileChanged(id, old?.summary, summary);
    return id;
  }

  /**
   * Runs `fn` with a file's summary replaced (a completion's text with a
   * placeholder at the cursor), then puts the file's own summary back. The
   * interface generation is left as it was: other files saw no change.
   */
  withSummary<T>(id: FileId, summary: FileSummary, fn: () => T): T {
    const old = this.files.get(id);
    if (!old) return fn();
    const generation = this.generation;
    this.setFile(old.path, summary, old.order);
    try {
      return fn();
    } finally {
      this.setFile(old.path, old.summary, old.order);
      this.generation = generation;
    }
  }

  /** Call after the file lists change: what every file sees may have changed. */
  scopeChanged(): void {
    this.revision++;
    this.generation++;
  }

  removeFile(path: string): void {
    const id = this.paths.get(path);
    if (id === undefined) return;
    const old = this.files.get(id)!;
    this.files.delete(id);
    this.paths.delete(path);
    this.revision++;
    this.generation++;
    this.fileChanged(id, old.summary, undefined);
  }

  file(id: FileId): IndexedFile | undefined {
    return this.files.get(id);
  }

  fileId(path: string): FileId | undefined {
    return this.paths.get(path);
  }

  allFiles(): IndexedFile[] {
    return [...this.files.values()].sort((a, b) => a.order - b.order || a.path.localeCompare(b.path));
  }

  decl(s: DeclSym): Decl | undefined {
    return this.files.get(s.file)?.summary.decls[s.row];
  }

  /** The files whose references mention `name`. */
  filesMentioning(name: string): FileId[] {
    return [...(this.nameFiles.get(name) ?? [])];
  }

  private fileChanged(id: FileId, before: FileSummary | undefined, after: FileSummary | undefined): void {
    if (before) for (const n of new Set(before.refs.name)) this.nameFiles.get(before.strings[n]!)?.delete(id);
    if (after) {
      for (const n of new Set(after.refs.name)) {
        const name = after.strings[n]!;
        let set = this.nameFiles.get(name);
        if (!set) this.nameFiles.set(name, (set = new Set()));
        set.add(id);
      }
    }
  }

  // ------------------------------------------------------------ packages

  private derive(): void {
    if (this.derivedRev === this.revision) return;
    this.derivedRev = this.revision;
    this.packageStmts = new Map([['', []]]);
    this.packageChildren = new Map();
    this.memberCache = new Map();
    const addPath = (path: string) => {
      const parts = path.split('::');
      for (let i = 1; i <= parts.length; i++) {
        const parent = parts.slice(0, i - 1).join('::');
        const child = parts.slice(0, i).join('::');
        let kids = this.packageChildren.get(parent);
        if (!kids) this.packageChildren.set(parent, (kids = new Map()));
        kids.set(parts[i - 1]!, child);
        if (!this.packageStmts.has(child)) this.packageStmts.set(child, []);
      }
    };
    for (const f of this.allFiles()) {
      f.summary.scopes.forEach((sc, i) => {
        if (sc.kind === 'file') this.packageStmts.get('')!.push({ file: f.id, scope: i });
        else if (sc.kind === 'package' && sc.pkg) {
          addPath(sc.pkg);
          this.packageStmts.get(sc.pkg)!.push({ file: f.id, scope: i });
        }
      });
    }
  }

  /** Whether a package path exists. */
  hasPackage(path: string): boolean {
    this.derive();
    return this.packageStmts.has(path);
  }

  /** The statements making up a package. */
  packageStatements(path: string): PackageStmt[] {
    this.derive();
    return this.packageStmts.get(path) ?? [];
  }

  /** The child packages of a package (`""` for top-level packages): name → path. */
  childPackages(path: string): Map<string, string> {
    this.derive();
    return this.packageChildren.get(path) ?? new Map();
  }

  /** The members a package declares across all its statements, by name (packages and aliases not included). */
  packageMembers(path: string): Map<string, DeclSym[]> {
    this.derive();
    let m = this.memberCache.get(path);
    if (m) return m;
    m = new Map();
    for (const st of this.packageStmts.get(path) ?? []) {
      const f = this.files.get(st.file)!;
      for (const row of f.byScope[st.scope] ?? []) {
        const d = f.summary.decls[row]!;
        if (d.kind === 'package' || d.kind === 'packageAlias' || !d.name) continue;
        const list = m.get(d.name);
        if (list) list.push({ file: f.id, row });
        else m.set(d.name, [{ file: f.id, row }]);
      }
    }
    this.memberCache.set(path, m);
    return m;
  }

  /** Every extension in the project, in file order. */
  allExtensions(): { file: FileId; ext: Extension }[] {
    const out: { file: FileId; ext: Extension }[] = [];
    for (const f of this.allFiles()) for (const ext of f.summary.extensions) out.push({ file: f.id, ext });
    return out;
  }
}
