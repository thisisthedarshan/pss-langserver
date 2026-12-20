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
 * The resolver: what a name means where it is used, over the project index,
 * following LRM 18.3 (name resolution), 18.2 (declaration order), 18.1.3 and
 * 18.1.4 (imports and aliases), 17.2 (extension visibility) and 19 (compile
 * if). Answers are computed on demand and memoized per index revision.
 *
 * Unqualified names, in order:
 * 0. Locals: procedural variables and activity action handles after their
 *    declaration (18.2 a, b), parameters, iterators and indexes, labels.
 * a. Enum items of the expected type when it is an enum (18.3 a), with its
 *    visible extensions.
 * b. Members of the enclosing type: initial definition, visible extensions,
 *    supertypes (18.3 b 1-3); for a component statement or extension, its
 *    explicit then wildcard imports (b 4); then outer types (b 5). Inside an
 *    `extend`, the type is the extension's target.
 * c. Packages, from the reference's package outward to the global package:
 *    members of all statements of the package, then, for a package statement
 *    enclosing the reference, its aliases (for a name used as a qualifier),
 *    explicit imports and wildcard imports (18.3 c). The global level uses
 *    the file's own imports (18.1.3: a file-level import is for that file).
 *    A name wildcard-imported from two packages resolves to nothing.
 *
 * An extension is visible from a reference when its package is the
 * reference's package, a package enclosing it, the global package, or a
 * package wildcard-imported into a scope enclosing the reference (17.2).
 * Declarations under a `compile if` branch that folds to the other value are
 * skipped; a condition that does not fold leaves both branches active.
 */

import { isBuiltin, isDecl, isPackage, symKey, type BuiltinName, type BuiltinSym, type DeclSym, type FileId, type IndexedFile, type PackageSym, type ProjectIndex, type Sym } from './projectIndex';
import { nearest } from './projectScope';
import { RefFlag, Role, type CExpr, type Decl, type Extension, type Import, type TypeRef } from '../walker/summary';

/** Scopes whose declarations are locals. */
const LOCAL_SCOPES = new Set(['function', 'exec', 'activity', 'block', 'foreach', 'repeat', 'replicate', 'constraint', 'symbol', 'importClass']);
/** Scopes that are (the body of) a type. */
const TYPE_SCOPES = new Set(['component', 'action', 'struct', 'monitor', 'enum', 'covergroup', 'annotation', 'extend']);
/** Activity scopes, through which labels and handles become members of their label or action. */
const ACTIVITY_SCOPES = new Set(['activity', 'block', 'replicate', 'foreach', 'repeat']);
/** Locals visible only after their declaration (18.2 a, b). */
const POSITIONAL = new Set<Decl['kind']>(['variable', 'actionHandle']);
/** Declarations that are types. */
/** The built-in attributes of each kind of type (9.3.3, 9.5, 10.x, 12.4, 7.x uid). */
const BUILTINS: Partial<Record<Decl['kind'], BuiltinName[]>> = {
  action: ['comp', 'uid'],
  monitor: ['comp', 'uid'],
  component: ['uid'],
  buffer: ['uid'],
  stream: ['uid'],
  state: ['initial', 'prev', 'uid'],
  resource: ['instance_id', 'uid'],
};
export const TYPE_KINDS = new Set<Decl['kind']>([
  'component', 'action', 'actionForward', 'struct', 'buffer', 'stream', 'state', 'resource', 'monitor', 'enum', 'typedef',
  'annotation', 'covergroup', 'importClass',
]);

export interface LookupContext {
  /** The name is followed by `::`: package aliases apply (18.3 c 2 i). */
  qualifier?: boolean;
  /** The expected type of the expression, when it is an enum (18.3 a). */
  expectedEnum?: DeclSym;
}

/** Where a reference is: what extension visibility and positional rules depend on. */
export interface From {
  file: FileId;
  scope: number;
  offset: number;
}

export class Resolver {
  private memoRev = -1;
  private importMemo = new Map<string, Sym[]>();
  private readonly templateArgs = new Map<FileId, Map<number, { template: TypeRef; index: number }>>();
  private readonly memo = new Map<FileId, { summary: unknown; rows: Map<number, Sym[]> }>();
  private extTargets = new Map<string, DeclSym | null>();
  private extsByType = new Map<string, { file: FileId; ext: Extension }[]>();
  private readonly labelMembers = new Map<FileId, { summary: unknown; byOwner: Map<string, number[]> }>();
  private condMemo = new Map<string, boolean | undefined>();
  private readonly busy = new Set<string>();

  /**
   * The expected type of the expression a reference row is in, when it is an
   * enumeration type (8.4.3), for rule 18.3 a. Supplied by the expression
   * typer; without it, unqualified enum items resolve only by the other rules.
   */
  expectedEnum?: (file: FileId, row: number) => DeclSym | undefined;

  constructor(readonly index: ProjectIndex) {}

  /**
   * A bare name given as a template argument (`reg_c<R, READWRITE, 32>`)
   * may be a type or a value: the walker records it as a type. When the
   * template's parameter at that position is a value parameter of an enum
   * type, the name is an item of that enum: parameter values comply with
   * the parameter's type (10.4.1 c), which is their expected type, as for a
   * function's formal parameter (8.4.3, 7.5 i).
   */
  private templateValueArg(file: FileId, row: number): Sym[] {
    const refs = this.f(file).summary.refs;
    const from = { file, scope: refs.scope[row]!, offset: refs.start[row]! };
    const name = this.f(file).summary.strings[refs.name[row]!]!;
    const out: Sym[] = [];
    for (const p of this.templateParamsAt(file, row)) {
      const pd = this.decl(p);
      if (!pd.type || pd.type.k !== 'named') continue;
      for (const e of this.resolveType({ file: p.file, scope: pd.scope, offset: pd.start }, pd.type)) {
        if (isDecl(e) && this.decl(e).kind === 'enum') out.push(...this.typeMember(e, name, from).filter((x) => isDecl(x) && this.decl(x).kind === 'enumItem'));
      }
    }
    return out;
  }

  /** The template parameters a bare-name template argument (a type reference row) is given for; empty when the row is no such argument. */
  templateParamsAt(file: FileId, row: number): DeclSym[] {
    this.fresh();
    const refs = this.f(file).summary.refs;
    if (refs.head[row] !== row) return [];
    const at = this.templateArgsOf(file).get(refs.start[row]!);
    if (!at) return [];
    const from = { file, scope: refs.scope[row]!, offset: refs.start[row]! };
    const out: DeclSym[] = [];
    for (const t of this.resolveTypeRef(from, at.template)) {
      const p = isDecl(t) ? this.decl(t).tparams?.[at.index] : undefined;
      if (p !== undefined) out.push({ file: (t as DeclSym).file, row: p });
    }
    return out;
  }

  /** Template arguments of a file that are single bare names, by start offset: the template written up to them, and their position. */
  private templateArgsOf(file: FileId): Map<number, { template: TypeRef; index: number }> {
    let m = this.templateArgs.get(file);
    if (m) return m;
    m = new Map();
    const found = m;
    const visit = (t: TypeRef | undefined): void => {
      if (!t) return;
      if (t.k === 'collection') {
        visit(t.element);
        visit(t.key);
      } else if (t.k === 'ref') visit(t.target);
      else if (t.k === 'named') {
        t.path.forEach((el, j) => el.args?.forEach((a, index) => {
          if (!('type' in a)) return;
          const at = a.type;
          if (at.k === 'named' && !at.global && at.path.length === 1 && !at.path[0]!.args) {
            found.set(at.start, { template: { ...t, path: t.path.slice(0, j + 1), end: el.end }, index });
          }
          visit(at);
        }));
      }
    };
    const s = this.f(file).summary;
    for (const d of s.decls) {
      visit(d.type);
      visit(d.super);
      visit(d.defaultType);
    }
    for (const e of s.extensions) visit(e.target);
    this.templateArgs.set(file, m);
    return m;
  }

  /** Drops every cached answer: for a change the index does not see, such as a new expected-enum source. */
  invalidate(): void {
    this.memoRev = -1;
  }

  /** Drops every cached answer when any file changed (rows and scopes may have moved). */
  private fresh(): void {
    if (this.memoRev === this.index.revision) return;
    this.memoRev = this.index.revision;
    this.memo.clear();
    this.importMemo = new Map();
    this.labelMembers.clear();
    this.templateArgs.clear();
    this.extTargets = new Map();
    this.extsByType = new Map();
    this.condMemo = new Map();
  }

  /**
   * Of declarations of one name, the active ones the referring file can see
   * and, when they are in several files, those nearest it (projectScope.ts).
   */
  seen(from: FileId, syms: readonly DeclSym[] | undefined): DeclSym[] {
    if (!syms?.length) return [];
    return this.nearest(from, syms.filter((x) => this.isActive(x)));
  }

  /** Of declarations of one name in several files, those visible from `from` and nearest it. */
  nearest<T extends Sym>(from: FileId, syms: T[]): T[] {
    if (!syms.length) return syms;
    const files = new Set<FileId>();
    for (const x of syms) if (isDecl(x)) files.add(x.file);
    const here = this.f(from).path;
    if (files.size < 2 && (!files.size || files.has(from) || !this.index.scope.allLists().size)) return syms;
    return nearest(this.index.scope, here, syms, (x) => (isDecl(x) ? this.f(x.file).path : undefined));
  }

  private f(file: FileId): IndexedFile {
    const f = this.index.file(file);
    if (!f) throw new Error(`unknown file ${file}`);
    return f;
  }

  decl(s: DeclSym): Decl {
    return this.f(s.file).summary.decls[s.row]!;
  }

  // ------------------------------------------------------------ scopes

  /** The innermost scope containing `offset`. */
  scopeAt(file: FileId, offset: number): number {
    const scopes = this.f(file).summary.scopes;
    let best = 0;
    for (let i = 1; i < scopes.length; i++) {
      const s = scopes[i]!;
      if (s.start <= offset && offset <= s.end) best = i;
    }
    return best;
  }

  private parent(file: FileId, scope: number): number {
    return this.f(file).summary.scopes[scope]?.parent ?? -1;
  }

  private kind(file: FileId, scope: number): string {
    return this.f(file).summary.scopes[scope]?.kind ?? 'file';
  }

  /** The type a type scope is the body of: its declaration, or the target of an extension. */
  typeOfScope(file: FileId, scope: number): DeclSym | undefined {
    const f = this.f(file);
    const sc = f.summary.scopes[scope];
    if (!sc) return undefined;
    if (sc.kind === 'extend') {
      const ext = f.extensionByScope.get(scope);
      return ext ? this.extensionTarget(file, ext) : undefined;
    }
    if (sc.decl >= 0 && TYPE_KINDS.has(f.summary.decls[sc.decl]!.kind)) return { file, row: sc.decl };
    return undefined;
  }

  /** The type enclosing a scope (through local scopes), if any. */
  enclosingType(file: FileId, scope: number): { type: DeclSym; scope: number } | undefined {
    for (let s = scope; s >= 0; s = this.parent(file, s)) {
      if (TYPE_SCOPES.has(this.kind(file, s))) {
        const type = this.typeOfScope(file, s);
        return type ? { type, scope: s } : undefined;
      }
      if (!LOCAL_SCOPES.has(this.kind(file, s))) return undefined;
    }
    return undefined;
  }

  // ------------------------------------------------------------ compile if

  /** False when a declaration sits under a `compile if` branch that folds to the other value. */
  isActive(s: DeclSym): boolean {
    const d = this.decl(s);
    return this.condActive(s.file, d.cond, d.branch);
  }

  /** False under a `compile if` branch (`cond`, `branch`) that folds to the other value. */
  condActiveOf(file: FileId, cond: number, branch: boolean): boolean {
    return this.condActive(file, cond, branch);
  }

  private condActive(file: FileId, cond: number, branch: boolean): boolean {
    for (let c = cond, b = branch; c >= 0; ) {
      const v = this.condValue(file, c);
      if (v !== undefined && v !== b) return false;
      const cd = this.f(file).summary.conditions[c]!;
      c = cd.parent;
      b = cd.parentBranch;
    }
    return true;
  }

  /** The value of a `compile if` condition when it folds, else undefined. */
  condValue(file: FileId, c: number): boolean | undefined {
    this.fresh();
    const key = `${file}:${c}`;
    if (this.condMemo.has(key)) return this.condMemo.get(key);
    if (this.busy.has(key)) return undefined;
    this.busy.add(key);
    try {
      const cd = this.f(file).summary.conditions[c]!;
      const scope = this.scopeAt(file, cd.start);
      const v = this.evalCond(cd.expr, { file, scope, offset: cd.start });
      const r = v === undefined ? undefined : truthy(v);
      this.condMemo.set(key, r);
      return r;
    } finally {
      this.busy.delete(key);
    }
  }

  private evalCond(e: CExpr, from: From): bigint | number | string | boolean | undefined {
    switch (e.op) {
      case 'lit':
        return (e as { v: bigint | number | string | boolean }).v;
      case 'unknown':
        return undefined;
      case 'has':
        return this.resolvePath(from, (e as { path: string }).path).length > 0;
      case 'ref': {
        const syms = this.resolvePath(from, (e as { path: string }).path);
        const d = syms.length === 1 && isDecl(syms[0]!) ? this.decl(syms[0]) : undefined;
        return d?.value?.const;
      }
    }
    const args = (e as { args: CExpr[] }).args.map((a) => this.evalCond(a, from));
    return applyOp(e.op, args);
  }

  /** Resolves a `::` path written as text (`a::b::C`, `::x`) from a position. */
  resolvePath(from: From, path: string): Sym[] {
    const global = path.startsWith('::');
    const parts = (global ? path.slice(2) : path).split('::').filter(Boolean);
    if (!parts.length) return [];
    let syms: Sym[] = global ? this.nsMember({ pkg: '' }, parts[0]!, from) : this.lookup(from, parts[0]!, { qualifier: parts.length > 1 });
    for (const p of parts.slice(1)) syms = syms.flatMap((s) => this.nsMember(s, p, from));
    return dedupe(syms);
  }

  // ------------------------------------------------------------ imports

  /** The package an import, alias or wildcard path names; for an explicit import, what it imports. */
  importTarget(file: FileId, imp: Import): Sym[] {
    this.fresh();
    const key = `${file}:${imp.start}`;
    const hit = this.importMemo.get(key);
    if (hit) return hit;
    this.importMemo.set(key, []); // an import that names itself resolves to nothing
    const r = this.importTargetUncached(file, imp);
    this.importMemo.set(key, r);
    return r;
  }

  private importTargetUncached(file: FileId, imp: Import): Sym[] {
    const names = imp.path.map((p) => p.name);
    if (!names.length) return [];
    const from: From = { file, scope: imp.scope, offset: imp.start };
    let syms: Sym[] = imp.global ? this.nsMember({ pkg: '' }, names[0]!, from) : this.importHead(file, imp.scope, names[0]!, imp.start);
    for (const n of names.slice(1)) syms = syms.flatMap((s) => this.nsMember(s, n, from));
    return dedupe(syms);
  }

  /** The first element of an import path: a package (or type) found outward through the package hierarchy, or an alias. */
  private importHead(file: FileId, scope: number, name: string, offset: number): Sym[] {
    const pkg = this.f(file).summary.scopes[scope]?.pkg ?? '';
    for (const p of outward(pkg)) {
      const child = this.index.childPackages(p).get(name);
      if (child !== undefined) return [{ pkg: child }];
      const members = this.seen(file, this.index.packageMembers(p).get(name));
      if (members.length) return members;
    }
    const alias = this.aliasesIn(file, scope, name, offset);
    return alias;
  }

  /** Package aliases named `name` declared in the scopes enclosing `scope`, resolved. */
  private aliasesIn(file: FileId, scope: number, name: string, offset: number): Sym[] {
    const f = this.f(file);
    for (let s = scope; s >= 0; s = this.parent(file, s)) {
      for (const imp of f.importsByScope.get(s) ?? []) {
        if (imp.kind === 'alias' && imp.alias === name && imp.start < offset && this.importActive(file, imp)) return this.importTarget(file, imp).filter(isPackage);
      }
    }
    return [];
  }

  /** False for an import under a `compile if` branch that folds to the other value. */
  importActive(file: FileId, imp: Import): boolean {
    return this.condActive(file, imp.cond, imp.branch);
  }

  /** Explicit imports of `name` in one scope. */
  private explicitImports(file: FileId, scope: number, name: string): Sym[] {
    const out: Sym[] = [];
    for (const imp of this.f(file).importsByScope.get(scope) ?? []) {
      if (imp.kind !== 'explicit' || imp.path[imp.path.length - 1]?.name !== name || !this.importActive(file, imp)) continue;
      out.push(...this.importTarget(file, imp));
    }
    return dedupe(out);
  }

  /** The packages wildcard-imported in one scope. */
  wildcardPackages(file: FileId, scope: number): string[] {
    const out: string[] = [];
    for (const imp of this.f(file).importsByScope.get(scope) ?? []) {
      if (imp.kind !== 'wildcard' || !this.importActive(file, imp)) continue;
      for (const t of this.importTarget(file, imp)) if (isPackage(t)) out.push(t.pkg);
    }
    return out;
  }

  /** `name` through the wildcard imports of one scope; nothing when two packages declare it (18.1.3). */
  private wildcardImports(file: FileId, scope: number, name: string): Sym[] {
    let found: Sym[] = [];
    let from = '';
    for (const pkg of this.wildcardPackages(file, scope)) {
      const here: Sym[] = this.seen(file, this.index.packageMembers(pkg).get(name));
      const child = this.index.childPackages(pkg).get(name);
      if (child !== undefined) here.push({ pkg: child });
      if (!here.length) continue;
      if (found.length && from !== pkg) return [];
      found = here;
      from = pkg;
    }
    return found;
  }

  // ------------------------------------------------------------ extensions

  /** The type an extension extends, resolved in the extension's own lexical context (17.2). */
  extensionTarget(file: FileId, ext: Extension): DeclSym | undefined {
    this.fresh();
    const key = `${file}:${ext.scope}`;
    if (this.extTargets.has(key)) return this.extTargets.get(key) ?? undefined;
    this.extTargets.set(key, null);
    const parent = this.parent(file, ext.scope);
    const t = this.resolveTypeRef({ file, scope: parent < 0 ? 0 : parent, offset: ext.start }, ext.target).find(isDecl);
    this.extTargets.set(key, t ?? null);
    return t;
  }

  /** Every extension of a type, in index order. */
  extensionsOf(type: DeclSym): { file: FileId; ext: Extension }[] {
    this.fresh();
    if (!this.extsByType.size) {
      for (const e of this.index.allExtensions()) {
        const t = this.extensionTarget(e.file, e.ext);
        if (!t) continue;
        const k = symKey(t);
        const list = this.extsByType.get(k);
        if (list) list.push(e);
        else this.extsByType.set(k, [e]);
      }
      if (!this.extsByType.size) this.extsByType.set('', []);
    }
    return this.extsByType.get(symKey(type)) ?? [];
  }

  /** The packages whose extensions are visible from a reference (17.2): its own, those enclosing it, wildcard imports. */
  private visibility(from: From): { pkg: string; wild: Set<string> } {
    const f = this.f(from.file);
    const pkg = f.summary.scopes[from.scope]?.pkg ?? '';
    const wild = new Set<string>();
    for (let s = from.scope; s >= 0; s = this.parent(from.file, s)) for (const p of this.wildcardPackages(from.file, s)) wild.add(p);
    return { pkg, wild };
  }

  /** The extensions of a type visible from a reference. */
  visibleExtensions(type: DeclSym, from: From): { file: FileId; ext: Extension }[] {
    const all = this.extensionsOf(type);
    if (!all.length) return all;
    const v = this.visibility(from);
    const scope = this.index.scope;
    const here = this.f(from.file).path;
    return all.filter(({ file, ext }) => {
      if (!this.condActive(file, ext.cond, ext.branch)) return false;
      if (!scope.visible(here, this.f(file).path)) return false;
      const e = ext.pkg;
      return e === '' || e === v.pkg || v.pkg.startsWith(e + '::') || v.wild.has(e);
    });
  }

  // ------------------------------------------------------------ types and members

  /** The declarations a written type names (a named type is resolved; built-in types give nothing). */
  resolveTypeRef(from: From, t: TypeRef | undefined): Sym[] {
    return this.resolveType(from, t);
  }

  /**
   * The declarations a written type names, within the template instance
   * `ctx` (design 10, templates): a template parameter is replaced by the
   * instance's argument or the parameter's default; a template named with
   * arguments carries them, as written at `argsFrom`, to bind its own
   * parameters later. Outside an instance a parameter stays itself, and its
   * constraint type (`struct T : base_s`) gives its members.
   */
  resolveType(from: From, t: TypeRef | undefined, ctx?: DeclSym, argsFrom: From = from, depth = 0): Sym[] {
    if (!t || depth > 16) return [];
    if (t.k === 'ref') return this.resolveType(from, t.target, ctx, argsFrom, depth);
    if (t.k !== 'named' || !t.path.length) return [];
    let syms: Sym[] = t.global ? this.nsMember({ pkg: '' }, t.path[0]!.name, from) : this.lookup(from, t.path[0]!.name, { qualifier: t.path.length > 1 });
    for (const p of t.path.slice(1)) syms = syms.flatMap((s) => this.nsMember(s, p.name, from));
    const args = t.path[t.path.length - 1]!.args;
    const out: Sym[] = [];
    for (const s of dedupe(syms)) {
      if (!isDecl(s)) out.push(s);
      else if (this.decl(s).kind === 'templateParam') out.push(...(this.bindParam(s, ctx, depth + 1) ?? [{ file: s.file, row: s.row }]));
      else out.push(args ? { file: s.file, row: s.row, args, argsFrom, ...(ctx ? { argsCtx: ctx } : {}) } : { file: s.file, row: s.row });
    }
    return dedupe(out);
  }

  /**
   * What a template parameter stands for in `ctx`, an instance of its
   * template: the argument at its position, else its default type. Undefined
   * when `ctx` is not such an instance and there is no default.
   */
  private bindParam(p: DeclSym, ctx: DeclSym | undefined, depth: number): Sym[] | undefined {
    const pd = this.decl(p);
    const template = this.f(p.file).summary.scopes[pd.scope]?.decl ?? -1;
    if (ctx && ctx.file === p.file && ctx.row === template) {
      const i = (this.decl(ctx).tparams ?? []).indexOf(p.row);
      const arg = i >= 0 ? ctx.args?.[i] : undefined;
      if (arg && 'type' in arg && ctx.argsFrom) return this.resolveType(ctx.argsFrom, arg.type, ctx.argsCtx, ctx.argsFrom, depth);
    }
    if (pd.defaultType) return this.resolveType({ file: p.file, scope: pd.scope, offset: pd.start }, pd.defaultType, ctx, undefined, depth);
    return undefined;
  }

  /**
   * The direct supertypes of a type. The supertype is named outside the
   * type's body; its arguments may name the type's own template parameters,
   * so they are read in the body and bound through the type's instance.
   */
  supertypes(type: DeclSym): DeclSym[] {
    const d = this.decl(type);
    if (!d.super) return [];
    const outer: From = { file: type.file, scope: d.scope, offset: d.start };
    const inner: From = d.body >= 0 ? { file: type.file, scope: d.body, offset: d.start } : outer;
    // The supertype may be one of the type's own template parameters (`struct c_s<struct T> : T`, 10.3).
    const head = d.super.k === 'named' && !d.super.global && d.super.path.length === 1 ? d.super.path[0]!.name : undefined;
    const own = head !== undefined && (d.tparams ?? []).some((p) => this.f(type.file).summary.decls[p]!.name === head);
    return this.resolveType(own ? inner : outer, d.super, type, inner).filter(isDecl);
  }

  /** Follows typedefs to the type they name, keeping template arguments. */
  private underlying(type: DeclSym, depth = 0): DeclSym[] {
    const d = this.decl(type);
    if (d.kind !== 'typedef' || depth > 16) return [type];
    return this.resolveType({ file: type.file, scope: d.scope, offset: d.start }, d.type, type.owner)
      .filter(isDecl)
      .flatMap((s) => this.underlying(s, depth + 1));
  }

  /** Where a declaration is, as a position to resolve its type from. */
  fromDecl(s: DeclSym): From {
    const d = this.decl(s);
    return { file: s.file, scope: d.scope, offset: d.start };
  }

  /**
   * The label naming an activity scope as a statement, or -1 (11.8): the
   * scope's own label; for the unlabeled body block of a labeled `repeat`,
   * `foreach` or `replicate`, that statement's label; for a branch block of a
   * labeled `if` or `match` (which open no scope), the label covering it.
   * The child statements of a labeled `sequence`, `parallel`, `schedule` or
   * `select` are statements of their own, so not named by it.
   */
  statementLabel(file: FileId, s: number): number {
    const { scopes, decls } = this.f(file).summary;
    const sc = scopes[s]!;
    if (sc.decl >= 0) return decls[sc.decl]!.kind === 'label' ? sc.decl : -1;
    if (sc.kind !== 'block' || sc.parent < 0) return -1;
    const p = scopes[sc.parent]!;
    if (p.kind === 'repeat' || p.kind === 'foreach' || p.kind === 'replicate') {
      return p.decl >= 0 && decls[p.decl]!.kind === 'label' ? p.decl : -1;
    }
    if (!ACTIVITY_SCOPES.has(p.kind)) return -1;
    for (const row of this.f(file).byScope[sc.parent] ?? []) {
      const d = decls[row]!;
      if (d.kind === 'label' && d.body < 0 && !d.type && d.start <= sc.start && sc.end <= d.end) return row;
    }
    return -1;
  }

  /**
   * The scope an activity label or handle is declared in, for ownership: a
   * replicate label array (`replicate (n) RL[]: ...`) is inside its
   * `replicate` statement, though recorded in the enclosing scope.
   */
  ownerStart(file: FileId, row: number): number {
    const f = this.f(file);
    const d = f.summary.decls[row]!;
    if (d.detail !== 'replicate') return d.scope;
    const s = f.summary.scopes.findIndex((sc) => sc.kind === 'replicate' && sc.parent === d.scope && sc.start <= d.nameStart && d.nameEnd <= sc.end);
    return s < 0 ? d.scope : s;
  }

  /**
   * Labels and handles reachable as members (11.8.3), by owner: a type body
   * (`S:scope`) or a label (`L:row`), per file.
   * - A statement label, of a compound statement or of a traversal, is a
   *   member of the nearest labeled statement containing it, else of the
   *   action (the top activity scope is unnamed); unlabeled statements are
   *   no level (11.8.2). Example 82 constrains a labeled traversal nested in
   *   an unlabeled `repeat` and `select` from outside the action.
   * - A declared action handle is a member only of a labeled statement it is
   *   directly under (11.8.3); elsewhere it is local to its activity scope.
   */
  private owned(file: FileId, key: string): number[] {
    const f = this.f(file);
    let m = this.labelMembers.get(file);
    if (!m || m.summary !== f.summary) {
      const byOwner = new Map<string, number[]>();
      f.summary.decls.forEach((d, row) => {
        if (d.kind !== 'label' && d.kind !== 'actionHandle') return;
        const start = this.ownerStart(file, row);
        if (!ACTIVITY_SCOPES.has(this.kind(file, start))) return;
        let owner: string | undefined;
        if (d.kind === 'actionHandle') {
          const l = this.statementLabel(file, start);
          if (l >= 0 && l !== row) owner = 'L:' + l;
        } else {
          for (let s = start; s >= 0; s = this.parent(file, s)) {
            const sc = f.summary.scopes[s]!;
            if (TYPE_SCOPES.has(sc.kind)) {
              owner = 'S:' + s;
              break;
            }
            if (!ACTIVITY_SCOPES.has(sc.kind)) break;
            const l = this.statementLabel(file, s);
            if (l >= 0 && l !== row) {
              owner = 'L:' + l;
              break;
            }
          }
        }
        if (!owner) return;
        const list = byOwner.get(owner);
        if (list) list.push(row);
        else byOwner.set(owner, [row]);
      });
      this.labelMembers.set(file, (m = { summary: f.summary, byOwner }));
    }
    return m.byOwner.get(key) ?? [];
  }

  /**
   * The named sub-activity a label, handle or variable of an activity is
   * named in (11.8.2): `L:row` of the nearest labeled statement around it,
   * or `S:scope` of the type body for the unnamed top activity scope.
   */
  subActivity(file: FileId, row: number): string | undefined {
    const f = this.f(file);
    for (let s = this.ownerStart(file, row); s >= 0; s = this.parent(file, s)) {
      const sc = f.summary.scopes[s]!;
      if (TYPE_SCOPES.has(sc.kind)) return 'S:' + s;
      if (!ACTIVITY_SCOPES.has(sc.kind)) return undefined;
      const l = this.statementLabel(file, s);
      if (l >= 0 && l !== row) return 'L:' + l;
    }
    return undefined;
  }

  /** Declarations named `name` directly in a type's body scope, plus its top-level activity labels. */
  private bodyMembers(file: FileId, scope: number, name: string): DeclSym[] {
    const f = this.f(file);
    const out: DeclSym[] = [];
    for (const row of f.byScope[scope] ?? []) if (f.summary.decls[row]!.name === name) out.push({ file, row });
    for (const row of this.owned(file, 'S:' + scope)) if (f.summary.decls[row]!.name === name) out.push({ file, row });
    return out.filter((s) => this.isActive(s));
  }

  /**
   * Members of a type named `name` (18.3 b 1-3): initial definition, visible
   * extensions, then supertypes; then the type's built-in attributes.
   */
  typeMember(type: DeclSym, name: string, from: From, seen = new Set<string>()): Sym[] {
    const top = seen.size === 0;
    const out: Sym[] = [];
    for (const t of this.underlying(type)) {
      const k = symKey(t);
      if (seen.has(k)) continue;
      seen.add(k);
      const d = this.decl(t);
      let found: Sym[] = d.body >= 0 ? this.bodyMembers(t.file, d.body, name) : [];
      // A forward declaration (`action a;`) is completed in an extension: look there too.
      if (!found.length || found.every((s) => this.decl(s as DeclSym).kind === 'actionForward')) {
        for (const e of this.visibleExtensions(t, from)) found.push(...this.bodyMembers(e.file, e.ext.scope, name));
      }
      found = this.nearest(from.file, preferDefinitions(this, found)).map((m) => (t.args ? { ...(m as DeclSym), owner: t } : m));
      if (!found.length) {
        for (const sup of this.supertypes(t)) {
          found = this.typeMember(sup, name, from, seen);
          if (found.length) break;
        }
      }
      out.push(...found);
    }
    if (!out.length && top) {
      const b = this.builtinOf(type, name);
      if (b) return [b];
    }
    return dedupe(out);
  }

  /** The built-in attribute `name` of a type, if it has one. */
  builtinOf(type: DeclSym, name: string): BuiltinSym | undefined {
    for (const t of this.underlying(type)) {
      if (BUILTINS[this.decl(t).kind]?.includes(name as BuiltinName)) return { builtin: name as BuiltinName, owner: t };
    }
    return undefined;
  }

  /** Every member of a type visible from a reference, by name (initial definition first, then extensions, then supertypes). */
  typeMembers(type: DeclSym, from: From, seen = new Set<string>()): Map<string, Sym[]> {
    // Built the way `typeMember` looks a name up, so each name maps to what it returns.
    const top = seen.size === 0;
    const out = new Map<string, Sym[]>();
    const collect = (file: FileId, scope: number, into: Map<string, Sym[]>) => {
      const f = this.f(file);
      for (const row of [...(f.byScope[scope] ?? []), ...this.owned(file, 'S:' + scope)]) {
        const d = f.summary.decls[row]!;
        if (!d.name || !this.isActive({ file, row })) continue;
        if (!into.has(d.name)) into.set(d.name, []);
        into.get(d.name)!.push({ file, row });
      }
    };
    for (const t of this.underlying(type)) {
      const k = symKey(t);
      if (seen.has(k)) continue;
      seen.add(k);
      const d = this.decl(t);
      const own = new Map<string, Sym[]>();
      if (d.body >= 0) collect(t.file, d.body, own);
      const ext = new Map<string, Sym[]>();
      for (const e of this.visibleExtensions(t, from)) collect(e.file, e.ext.scope, ext);
      for (const [n, syms] of ext) {
        const o = own.get(n);
        if (!o || o.every((x) => this.decl(x as DeclSym).kind === 'actionForward')) own.set(n, [...(o ?? []), ...syms]);
      }
      const here = new Map<string, Sym[]>();
      for (const [n, syms] of own) {
        const found = this.nearest(from.file, preferDefinitions(this, syms)).map((m) => (t.args ? { ...(m as DeclSym), owner: t } : m));
        if (found.length) here.set(n, found);
      }
      for (const sup of this.supertypes(t)) for (const [n, syms] of this.typeMembers(sup, from, seen)) if (!here.has(n)) here.set(n, syms);
      for (const [n, syms] of here) out.set(n, dedupe([...(out.get(n) ?? []), ...syms]));
    }
    if (top) {
      for (const t of this.underlying(type)) for (const b of BUILTINS[this.decl(t).kind] ?? []) if (!out.has(b)) out.set(b, [{ builtin: b, owner: t }]);
    }
    return out;
  }

  /** The members of a label: the labels and action handles of the statement it names. */
  labelMember(label: DeclSym, name: string): DeclSym[] {
    const f = this.f(label.file);
    return this.owned(label.file, 'L:' + label.row)
      .filter((row) => f.summary.decls[row]!.name === name)
      .map((row) => ({ file: label.file, row }))
      .filter((s) => this.isActive(s));
  }

  /** `sym::name`: a member of a package, or a static member of a type (types, constants, functions, enum items). */
  nsMember(sym: Sym, name: string, from: From): Sym[] {
    if (isPackage(sym)) {
      const out: Sym[] = this.seen(from.file, this.index.packageMembers(sym.pkg).get(name));
      const child = this.index.childPackages(sym.pkg).get(name);
      if (child !== undefined) out.push({ pkg: child });
      return out;
    }
    if (!isDecl(sym)) return [];
    const d = this.decl(sym);
    if (d.kind === 'packageAlias') {
      const f = this.f(sym.file);
      const imp = f.summary.imports.find((i) => i.kind === 'alias' && i.alias === d.name && i.scope === d.scope);
      return imp ? this.importTarget(sym.file, imp).flatMap((s) => this.nsMember(s, name, from)) : [];
    }
    if (!TYPE_KINDS.has(d.kind)) return [];
    return this.typeMember(sym, name, from);
  }

  /** The types a declaration's value has (fields, handles, parameters, labels...), for `.` member access. */
  typeOf(sym: Sym, opts: { indexed?: boolean; called?: boolean } = {}): Sym[] {
    if (isPackage(sym)) return [];
    if (isBuiltin(sym)) {
      // comp: a ref to the context component (the component enclosing the action); prev: the same state type.
      if (sym.builtin === 'comp') return this.outerTypes(sym.owner).filter((t) => this.decl(t).kind === 'component').slice(0, 1);
      return sym.builtin === 'prev' ? [sym.owner] : [];
    }
    const d = this.decl(sym);
    if (TYPE_KINDS.has(d.kind)) return [sym];
    if (d.kind === 'label') {
      if (d.type) return this.resolveType(this.fromDecl(sym), d.type, sym.owner);
      return [sym]; // a label of a compound statement: its members are its labels and handles
    }
    const t = this.declaredType(sym);
    if (!t) return [];
    const from = this.fromDecl(sym);
    if (opts.indexed) {
      if (d.dims?.length) return this.resolveType(from, t, sym.owner);
      return t.k === 'collection' ? this.resolveType(from, t.element, sym.owner) : [];
    }
    if (d.dims?.length) return []; // an array of handles or fields has no members
    return this.resolveType(from, t, sym.owner);
  }

  /**
   * The type a declaration's value has, as written: its declared type; for a
   * `foreach` iterator, the collection's element type; for a `foreach` index,
   * a map's key type (other indexes are `int`).
   */
  declaredType(sym: DeclSym): TypeRef | undefined {
    const d = this.decl(sym);
    if (d.type || (d.kind !== 'iterator' && d.kind !== 'index') || !d.value) return d.type;
    const coll = this.collectionOf(sym.file, d.value.start, d.value.end);
    if (!coll) return d.kind === 'index' ? { k: 'int' } : undefined;
    if (coll.array) return d.kind === 'index' ? { k: 'int' } : coll.type;
    const c = coll.type;
    if (c.k !== 'collection') return undefined;
    if (d.kind === 'iterator') return c.element;
    return c.kind === 'map' ? c.key : { k: 'int' };
  }

  /** The declaration a `foreach` collection expression names: its type, and whether it is a fixed-size array (`T a[4]`). */
  private collectionOf(file: FileId, start: number, end: number): { type: TypeRef; array: boolean } | undefined {
    const refs = this.f(file).summary.refs;
    let last = -1;
    for (let i = 0; i < refs.length; i++) if (refs.start[i]! >= start && refs.end[i]! <= end) last = i;
    if (last < 0 || refs.flags[last]! & RefFlag.INDEXED) return undefined;
    for (const s of this.resolveRef(file, last)) {
      if (!isDecl(s)) continue;
      const t = this.declaredType(s);
      if (!t) continue;
      const d = this.decl(s);
      return { type: t, array: !!d.dims?.length };
    }
    return undefined;
  }

  /**
   * `sym.name`: a member of the type of `sym`, or of a label. `prev` is only
   * for a state object itself (9.3.3 g): through `this`, not another object.
   */
  dotMember(sym: Sym, name: string, from: From, opts: { indexed?: boolean; called?: boolean; self?: boolean } = {}): Sym[] {
    if (isPackage(sym)) return [];
    if (isDecl(sym)) {
      const d = this.decl(sym);
      if (d.kind === 'label' && !d.type) return this.labelMember(sym, name);
      if (d.kind === 'function' && opts.called) {
        return this.resolveType(this.fromDecl(sym), d.type, sym.owner)
          .filter(isDecl)
          .flatMap((t) => this.typeMember(t, name, from));
      }
    }
    const out = this.typeOf(sym, opts).flatMap((t) => (!isDecl(t) ? [] : this.decl(t).kind === 'label' ? this.labelMember(t, name) : this.typeMember(t, name, from)));
    return dedupe(opts.self ? out : out.filter((x) => !(isBuiltin(x) && x.builtin === 'prev')));
  }

  // ------------------------------------------------------------ unqualified lookup

  /** What an unqualified name means at a position (18.3). */
  lookup(from: From, name: string, ctx: LookupContext = {}): Sym[] {
    const f = this.f(from.file);
    // 0. locals
    let s = from.scope;
    while (s >= 0 && LOCAL_SCOPES.has(this.kind(from.file, s))) {
      const found: Sym[] = [];
      for (const row of f.byScope[s] ?? []) {
        const d = f.summary.decls[row]!;
        if (d.name !== name || !this.isActive({ file: from.file, row })) continue;
        if (POSITIONAL.has(d.kind) && d.nameStart >= from.offset) continue;
        found.push({ file: from.file, row });
      }
      if (found.length) return found;
      s = this.parent(from.file, s);
    }
    // a. enum items of the expected type
    if (ctx.expectedEnum) {
      const items = this.typeMember(ctx.expectedEnum, name, from).filter((x) => isDecl(x) && this.decl(x).kind === 'enumItem');
      if (items.length) return items;
    }
    // b. enclosing types, their component imports, outer types
    while (s >= 0 && TYPE_SCOPES.has(this.kind(from.file, s))) {
      const type = this.typeOfScope(from.file, s);
      if (!type) {
        // An anonymous type (an inline `covergroup { ... }`): its own declarations.
        const own = this.bodyMembers(from.file, s, name);
        if (own.length) return own;
      }
      if (type) {
        const found = this.typeMember(type, name, from);
        if (found.length) return found;
        if (this.decl(type).kind === 'component') {
          const exp = this.explicitImports(from.file, s, name);
          if (exp.length) return exp;
          const wild = this.wildcardImports(from.file, s, name);
          if (wild.length) return wild;
        }
        if (this.kind(from.file, s) === 'extend') {
          for (const outer of this.outerTypes(type)) {
            const o = this.typeMember(outer, name, from);
            if (o.length) return o;
          }
        }
      }
      s = this.parent(from.file, s);
      while (s >= 0 && LOCAL_SCOPES.has(this.kind(from.file, s))) s = this.parent(from.file, s);
    }
    // c. packages outward
    const pkg = f.summary.scopes[from.scope]?.pkg ?? '';
    for (const p of outward(pkg)) {
      const found: Sym[] = this.seen(from.file, this.index.packageMembers(p).get(name));
      const child = this.index.childPackages(p).get(name);
      if (child !== undefined) found.push({ pkg: child });
      if (found.length) return found;
      for (const st of this.enclosingPackageScopes(from.file, from.scope, p)) {
        if (ctx.qualifier) {
          const alias = this.aliasesIn(from.file, st, name, from.offset);
          if (alias.length) return alias;
        }
        const exp = this.explicitImports(from.file, st, name);
        if (exp.length) return exp;
        const wild = this.wildcardImports(from.file, st, name);
        if (wild.length) return wild;
      }
    }
    return [];
  }

  /**
   * Every name visible at a position, with what it resolves to there: the
   * same order as `lookup` (18.3), so a name maps to exactly what `lookup`
   * returns for it. Enum items of an expected type are not included (the
   * caller knows the expected type).
   */
  visibleNames(from: From): Map<string, Sym[]> {
    this.fresh();
    const f = this.f(from.file);
    const out = new Map<string, Sym[]>();
    const take = (name: string, syms: Sym[]) => {
      if (name && syms.length && !out.has(name)) out.set(name, syms);
    };
    // 0. locals
    let s = from.scope;
    while (s >= 0 && LOCAL_SCOPES.has(this.kind(from.file, s))) {
      const here = new Map<string, Sym[]>();
      for (const row of f.byScope[s] ?? []) {
        const d = f.summary.decls[row]!;
        if (!this.isActive({ file: from.file, row })) continue;
        if (POSITIONAL.has(d.kind) && d.nameStart >= from.offset) continue;
        if (!here.has(d.name)) here.set(d.name, []);
        here.get(d.name)!.push({ file: from.file, row });
      }
      for (const [n, syms] of here) take(n, syms);
      s = this.parent(from.file, s);
    }
    // b. enclosing types, their component imports, outer types
    while (s >= 0 && TYPE_SCOPES.has(this.kind(from.file, s))) {
      const type = this.typeOfScope(from.file, s);
      if (!type) {
        const own = new Map<string, DeclSym[]>();
        for (const row of [...(f.byScope[s] ?? []), ...this.owned(from.file, 'S:' + s)]) {
          const d = f.summary.decls[row]!;
          if (!this.isActive({ file: from.file, row })) continue;
          if (!own.has(d.name)) own.set(d.name, []);
          own.get(d.name)!.push({ file: from.file, row });
        }
        for (const [n, syms] of own) take(n, syms);
      } else {
        for (const [n, syms] of this.typeMembers(type, from)) take(n, syms);
        if (this.decl(type).kind === 'component') this.importedNames(from.file, s, take);
        if (this.kind(from.file, s) === 'extend') for (const outer of this.outerTypes(type)) for (const [n, syms] of this.typeMembers(outer, from)) take(n, syms);
      }
      s = this.parent(from.file, s);
      while (s >= 0 && LOCAL_SCOPES.has(this.kind(from.file, s))) s = this.parent(from.file, s);
    }
    // c. packages outward
    const pkg = f.summary.scopes[from.scope]?.pkg ?? '';
    for (const p of outward(pkg)) {
      const level = new Map<string, Sym[]>();
      for (const [n, syms] of this.index.packageMembers(p)) {
        const active = this.seen(from.file, syms);
        if (active.length) level.set(n, active);
      }
      for (const [n, child] of this.index.childPackages(p)) {
        if (!level.has(n)) level.set(n, []);
        level.get(n)!.push({ pkg: child });
      }
      for (const [n, syms] of level) take(n, syms);
      for (const st of this.enclosingPackageScopes(from.file, from.scope, p)) this.importedNames(from.file, st, take);
    }
    return out;
  }

  /** The names explicit and wildcard imports of one scope bring in (a name two wildcard imports give is left out, 18.1.3). */
  private importedNames(file: FileId, scope: number, take: (name: string, syms: Sym[]) => void): void {
    const imports = (this.f(file).importsByScope.get(scope) ?? []).filter((i) => this.importActive(file, i));
    const explicit = new Set<string>();
    for (const imp of imports) {
      const name = imp.kind === 'explicit' ? imp.path[imp.path.length - 1]?.name : undefined;
      if (name && !explicit.has(name)) {
        explicit.add(name);
        take(name, this.explicitImports(file, scope, name));
      }
    }
    const names = new Set<string>();
    for (const p of this.wildcardPackages(file, scope)) {
      for (const n of this.index.packageMembers(p).keys()) names.add(n);
      for (const n of this.index.childPackages(p).keys()) names.add(n);
    }
    for (const n of names) if (!explicit.has(n)) take(n, this.wildcardImports(file, scope, n));
  }

  /** The package statements (scopes) of package `pkg` lexically enclosing a scope; the file scope for the global package. */
  private enclosingPackageScopes(file: FileId, scope: number, pkg: string): number[] {
    const out: number[] = [];
    const scopes = this.f(file).summary.scopes;
    for (let s = scope; s >= 0; s = scopes[s]!.parent) {
      const sc = scopes[s]!;
      if ((sc.kind === 'package' && sc.pkg === pkg) || (sc.kind === 'file' && pkg === '')) out.push(s);
    }
    return out;
  }

  /** The types lexically enclosing a type's declaration, innermost first. */
  outerTypes(type: DeclSym): DeclSym[] {
    const out: DeclSym[] = [];
    for (let s = this.decl(type).scope; s >= 0; s = this.parent(type.file, s)) {
      const t = TYPE_SCOPES.has(this.kind(type.file, s)) ? this.typeOfScope(type.file, s) : undefined;
      if (t) out.push(t);
    }
    return out;
  }

  // ------------------------------------------------------------ references

  /** What the reference at a row of a file's reference table means. */
  resolveRef(file: FileId, row: number): Sym[] {
    this.fresh();
    const f = this.f(file);
    let m = this.memo.get(file);
    if (!m || m.summary !== f.summary) this.memo.set(file, (m = { summary: f.summary, rows: new Map() }));
    const hit = m.rows.get(row);
    if (hit) return hit;
    m.rows.set(row, []); // a cycle resolves to nothing
    const r = dedupe(this.resolveRow(file, row));
    m.rows.set(row, r);
    return r;
  }

  private resolveRow(file: FileId, row: number): Sym[] {
    const refs = this.f(file).summary.refs;
    const strings = this.f(file).summary.strings;
    const name = strings[refs.name[row]!]!;
    const flags = refs.flags[row]!;
    const role = refs.role[row]!;
    const from: From = { file, scope: refs.scope[row]!, offset: refs.start[row]! };
    if (refs.head[row] !== row && refs.head[row]! >= 0) {
      const prev = row - 1;
      const pf = refs.flags[prev]!;
      const before = this.resolveRef(file, prev);
      if (pf & RefFlag.NS) return before.flatMap((s) => this.nsMember(s, name, from));
      const opts = { indexed: !!(pf & RefFlag.INDEXED), called: !!(pf & RefFlag.CALLED), self: !!(pf & RefFlag.THIS) && refs.head[prev] === prev };
      return before.flatMap((s) => this.dotMember(s, name, from, opts));
    }
    // the first element of a chain
    if (role === Role.IMPORT) {
      const imp = this.f(file).summary.imports.find((i) => i.path[0] && i.path[0].start === refs.start[row]);
      if (imp?.global) return this.nsMember({ pkg: '' }, name, from);
      return this.importHead(file, from.scope, name, from.offset);
    }
    if (flags & RefFlag.THIS) {
      const t = this.enclosingType(file, from.scope);
      return t ? [t.type] : [];
    }
    if (flags & RefFlag.GLOBAL) return this.nsMember({ pkg: '' }, name, from);
    if (flags & RefFlag.SUPER) {
      const t = this.enclosingType(file, from.scope);
      return t ? this.supertypes(t.type).flatMap((sup) => this.typeMember(sup, name, from)) : [];
    }
    const traversed = (flags & RefFlag.CONSTRAINT) || role === Role.INIT_FIELD ? this.traversed(file, row) : undefined;
    if (traversed) {
      const r = traversed.flatMap((t) => (isDecl(t) ? this.typeMember(t, name, from) : []));
      if (r.length || role === Role.INIT_FIELD) return r;
    }
    if (role === Role.INIT_FIELD) {
      const owner = this.initFieldOwner(file, row);
      if (owner) return owner.flatMap((t) => this.typeMember(t, name, from));
    }
    const expectedEnum = role === Role.READ && !(flags & RefFlag.NS) ? this.expectedEnum?.(file, row) : undefined;
    let found = this.lookup(from, name, { qualifier: !!(flags & RefFlag.NS), ...(expectedEnum ? { expectedEnum } : {}) });
    // A call names a function: when a name gives functions and other things (an action of the same name), take the functions.
    if (flags & RefFlag.CALLED && found.length > 1) {
      const fns = found.filter((x) => isDecl(x) && this.decl(x).kind === 'function');
      if (fns.length) found = fns;
    }
    if (!found.length && flags & RefFlag.CONSTRAINT && !(flags & RefFlag.NS)) {
      const targets = this.randomized(file, row);
      if (targets) return targets.flatMap((t) => this.typeOf(t)).flatMap((t) => (isDecl(t) ? this.typeMember(t, name, from) : []));
    }
    if (found.length || role !== Role.TYPE || flags & RefFlag.NS) return found;
    return this.templateValueArg(file, row);
  }

  /**
   * Whether a reference in a traversal's inline constraints or initializer
   * belongs to a traversal whose action type does not resolve: what such a
   * name means is then unknown (it may name a field of that action).
   */
  /** For a reference in a traversal's inline constraints or initializer: the traversed action type (undefined elsewhere). */
  traversalOf(file: FileId, row: number): Sym[] | undefined {
    return this.traversed(file, row);
  }

  inUnresolvedTraversal(file: FileId, row: number): boolean {
    const refs = this.f(file).summary.refs;
    if (!(refs.flags[row]! & RefFlag.CONSTRAINT) && refs.role[row] !== Role.INIT_FIELD) return false;
    const t = this.traversed(file, row);
    return t !== undefined && t.length === 0;
  }

  /**
   * For a name in the inline constraints or initializer of a traversal
   * (`do T with { ... }`, `do T {.f = 1}`, `h with { ... }`): the traversed
   * action type, which the name resolves in first.
   */
  /**
   * For a name in the `with` constraints of a procedural `randomize` (13.4.6):
   * the randomized variables. A name not found otherwise is looked up in
   * their types, as LRM Example 161 does (`randomize f2 with { soft x ...}`).
   */
  private randomized(file: FileId, row: number): Sym[] | undefined {
    const s = this.f(file).summary;
    const refs = s.refs;
    const scope = refs.scope[row]!;
    const targets: Sym[] = [];
    for (let i = refs.head[row]! - 1; i >= 0; i--) {
      if (refs.scope[i] !== scope) continue;
      if (refs.flags[i]! & RefFlag.CONSTRAINT) {
        if (targets.length) break;
        continue;
      }
      if (refs.role[i] === Role.STEP) continue;
      if (refs.role[i] === Role.WRITE && s.assignments.some((a) => a.ref === i && a.op === 'randomize')) {
        targets.push(...this.resolveRef(file, i));
        continue;
      }
      break;
    }
    return targets.length ? targets : undefined;
  }

  /**
   * For `.name` in an annotation's parameters (`@note_a {.text = "x"}`, 7.13)
   * or a covergroup instance's port map (`cg_c inst (.v(x))`, 15.2): the
   * annotation or covergroup type. Between that type and the field there are
   * only earlier parameters and their values.
   */
  private initFieldOwner(file: FileId, row: number): DeclSym[] | undefined {
    const refs = this.f(file).summary.refs;
    const scope = refs.scope[row]!;
    for (let i = row - 1; i >= 0; i--) {
      if (refs.scope[i] !== scope) continue;
      const role = refs.role[i]!;
      if (role === Role.INIT_FIELD || role === Role.READ || role === Role.CALL || role === Role.STEP) continue;
      const kind = role === Role.ANNOTATION ? 'annotation' : role === Role.TYPE ? 'covergroup' : undefined;
      if (!kind) return undefined;
      const owners = this.resolveRef(file, i).filter((t): t is DeclSym => isDecl(t) && this.decl(t).kind === kind);
      return owners.length ? owners : undefined;
    }
    return undefined;
  }

  private traversed(file: FileId, row: number): Sym[] | undefined {
    const refs = this.f(file).summary.refs;
    const scope = refs.scope[row]!;
    const k = this.kind(file, scope);
    if (!ACTIVITY_SCOPES.has(k)) return undefined;
    // Between a traversal and its `with` constraints there are only its index
    // expressions, initializer fields and values, and earlier constraints.
    for (let i = refs.head[row]! - 1; i >= 0; i--) {
      if (refs.scope[i] !== scope) continue;
      const role = refs.role[i]!;
      if (role === Role.TRAVERSE) return this.resolveRef(file, i);
      if (role === Role.TRAVERSE_HANDLE) return this.resolveRef(file, i).flatMap((s) => this.typeOf(s, { indexed: !!(refs.flags[i]! & RefFlag.INDEXED) }));
      const inside = refs.flags[i]! & RefFlag.CONSTRAINT || role === Role.INIT_FIELD || role === Role.READ || role === Role.CALL || role === Role.STEP;
      if (!inside) return undefined;
    }
    return undefined;
  }
}

/** Of several declarations of a name, the definitions: not forward declarations or `override action` statements, when there are others. */
function preferDefinitions(r: Resolver, syms: Sym[]): Sym[] {
  if (syms.length < 2) return syms;
  const real = syms.filter((s) => !isDecl(s) || (r.decl(s).kind !== 'actionForward' && r.decl(s).kind !== 'overrideAction'));
  return real.length ? real : syms;
}

/** `a::b::c`, `a::b`, `a`, `` (the global package last). */
export function outward(pkg: string): string[] {
  const out: string[] = [];
  let p = pkg;
  while (p) {
    out.push(p);
    const i = p.lastIndexOf('::');
    p = i < 0 ? '' : p.slice(0, i);
  }
  out.push('');
  return out;
}

function dedupe(syms: Sym[]): Sym[] {
  if (syms.length < 2) return syms;
  const seen = new Set<string>();
  return syms.filter((s) => {
    const k = symKey(s);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function truthy(v: bigint | number | string | boolean): boolean {
  return typeof v === 'bigint' ? v !== 0n : typeof v === 'number' ? v !== 0 : typeof v === 'string' ? v.length > 0 : v;
}

type V = bigint | number | string | boolean;

/** A `compile if` operator over folded values; undefined when an argument is unknown (but `&&`/`||` short-circuit). */
function applyOp(op: string, args: (V | undefined)[]): V | undefined {
  const [a, b, c] = args;
  if (op === '&&') {
    if ((a !== undefined && !truthy(a)) || (b !== undefined && !truthy(b))) return false;
    return a === undefined || b === undefined ? undefined : true;
  }
  if (op === '||') {
    if ((a !== undefined && truthy(a)) || (b !== undefined && truthy(b))) return true;
    return a === undefined || b === undefined ? undefined : false;
  }
  if (op === '?:') return a === undefined ? undefined : truthy(a) ? b : c;
  if (args.some((x) => x === undefined)) return undefined;
  if (args.length === 1) {
    if (op === '!') return !truthy(a!);
    if (op === '-' && typeof a === 'bigint') return -a;
    if (op === '~' && typeof a === 'bigint') return ~a;
    return undefined;
  }
  const num = (x: V) => (typeof x === 'boolean' ? (x ? 1n : 0n) : x);
  const x = num(a!);
  const y = num(b!);
  switch (op) {
    case '==': return x === y;
    case '!=': return x !== y;
    case '<': return x < y;
    case '<=': return x <= y;
    case '>': return x > y;
    case '>=': return x >= y;
  }
  if (typeof x === 'bigint' && typeof y === 'bigint') {
    switch (op) {
      case '+': return x + y;
      case '-': return x - y;
      case '*': return x * y;
      case '/': return y === 0n ? undefined : x / y;
      case '%': return y === 0n ? undefined : x % y;
      case '&': return x & y;
      case '|': return x | y;
      case '^': return x ^ y;
      case '<<': return x << y;
      case '>>': return x >> y;
    }
  }
  return undefined;
}

export type { DeclSym, PackageSym, Sym };
