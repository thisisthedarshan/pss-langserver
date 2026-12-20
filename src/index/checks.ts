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
 * Problems with names in one file, found through the index and the resolver:
 * what the LRM makes illegal about imports, aliases, extensions, duplicate
 * names, activity labels and replicate statements, and type names that do not
 * resolve. Each message says what is wrong, why (with the LRM clause), and
 * how to fix it.
 *
 * Unresolved names in expressions are not reported here: whether such a name
 * is an enum item of the expected type (18.3 a) or a built-in method needs the
 * expression typer.
 */

import { isDecl, isPackage, symKey, type DeclSym, type FileId, type IndexedFile, type Sym } from './projectIndex';
import { TYPE_KINDS, type Resolver } from './resolver';
import { lineCol, RefFlag, Role, type Decl, type Import } from '../walker/summary';
import type { TypeProblemCode } from './typeChecks';
import type { SemanticProblemCode } from './semanticChecks';
import type { HintProblemCode } from './hintChecks';

export type IndexProblemCode =
  | 'import-order' | 'import-conflict' | 'import-duplicate' | 'import-unresolved'
  | 'alias-conflict' | 'alias-duplicate'
  | 'ambiguous' | 'unresolved-type' | 'unresolved-value'
  | 'extension-unresolved' | 'extension-kind' | 'extension-field'
  | 'forward-without-body' | 'duplicate'
  | 'label-conflict' | 'replicate-label' | 'replicate-handle';

export interface IndexProblem {
  start: number;
  end: number;
  /** LSP severities: 1 error, 2 warning, 3 information, 4 hint. */
  severity: 1 | 2 | 3 | 4;
  code: IndexProblemCode | TypeProblemCode | SemanticProblemCode | HintProblemCode;
  message: string;
}

export interface CheckOptions {
  /**
   * A partial project (a directory, no file list): names that do not resolve
   * may be declared in files the server does not see, so they are hints
   * (design 17).
   */
  partial?: boolean;
}

/** Field-like members, whose names an extension must not repeat (17.2.3). */
const FIELD_KINDS = new Set<Decl['kind']>(['field', 'componentField', 'constField', 'actionHandle', 'flowRef', 'resourceRef', 'pool', 'covergroupInstance']);
/** Declarations that may share a name with another of the same scope. */
const SHARED_NAME = new Set<Decl['kind']>(['actionForward', 'overrideAction', 'packageAlias', 'package', 'label', 'constraint', 'coverStmt']);
/** Activity scopes. */
const ACTIVITY = new Set(['activity', 'block', 'replicate', 'foreach', 'repeat']);

export function checkFile(r: Resolver, file: FileId, opts: CheckOptions = {}): IndexProblem[] {
  return new Checker(r, file, opts).run();
}

class Checker {
  private readonly out: IndexProblem[] = [];
  private readonly f: IndexedFile;
  private readonly unresolvedSeverity: 1 | 4;

  constructor(private readonly r: Resolver, private readonly file: FileId, opts: CheckOptions) {
    const f = r.index.file(file);
    if (!f) throw new Error(`unknown file ${file}`);
    this.f = f;
    this.unresolvedSeverity = opts.partial ? 4 : 1;
  }

  run(): IndexProblem[] {
    this.imports();
    this.references();
    this.extensions();
    this.declarations();
    this.activities();
    return this.out.sort((a, b) => a.start - b.start || a.end - b.end);
  }

  private add(start: number, end: number, severity: IndexProblem['severity'], code: IndexProblemCode, message: string): void {
    this.out.push({ start, end, severity, code, message });
  }

  private get s() {
    return this.f.summary;
  }

  /** `line N`, or `line N of other.pss` for another file. */
  private where(sym: DeclSym): string {
    const f = this.r.index.file(sym.file)!;
    const d = f.summary.decls[sym.row]!;
    const line = lineCol(f.summary, d.nameStart).line + 1;
    return sym.file === this.file ? `line ${line}` : `line ${line} of ${baseName(f.path)}`;
  }

  private declName(sym: Sym): string {
    if (isPackage(sym)) return `package ${sym.pkg}`;
    if (!isDecl(sym)) return sym.builtin;
    const d = this.r.decl(sym);
    return `${kindName(d.kind)} ${d.name}`;
  }

  /** Packages declaring a type or package member named `name`, for a suggestion. */
  private declaredIn(name: string): string[] {
    const out: string[] = [];
    const visit = (pkg: string) => {
      if ((this.r.index.packageMembers(pkg).get(name) ?? []).some((s) => this.r.isActive(s))) out.push(pkg);
      for (const child of this.r.index.childPackages(pkg).values()) visit(child);
    };
    visit('');
    return out;
  }

  // ---------------------------------------------------------- imports (18.1.3, 18.1.4)

  private imports(): void {
    const s = this.s;
    for (const [scope, imps] of this.f.importsByScope) {
      for (const imp of imps) this.importOrder(scope, imp);
      const explicit = new Map<string, { imp: Import; target: string }>();
      const aliases = new Map<string, Import>();
      for (const imp of imps) {
        if (!this.r.importActive(this.file, imp)) continue;
        const targets = this.r.importTarget(this.file, imp);
        const path = (imp.global ? '::' : '') + imp.path.map((p) => p.name).join('::');
        if (!targets.length) {
          this.add(imp.start, imp.end, this.unresolvedSeverity, 'import-unresolved', this.unresolvedImport(imp, path));
          continue;
        }
        if (imp.kind === 'explicit') {
          const name = imp.path[imp.path.length - 1]!.name;
          const local = this.localDeclaration(scope, name);
          if (local) {
            this.add(imp.start, imp.end, 1, 'import-conflict',
              `'${name}' is already declared in this ${this.namespaceName(scope)} (${this.where(local)}), so it cannot also be imported by name (LRM 18.1.3). Remove the import, or refer to the imported one as ${path}.`);
          }
          const target = symKey(targets[0]!);
          const prev = explicit.get(name);
          if (prev && prev.target !== target) {
            this.add(imp.start, imp.end, 1, 'import-duplicate',
              `'${name}' is already imported by name from ${pathOf(prev.imp)} (line ${lineCol(s, prev.imp.start).line + 1}); importing the same name from another package is illegal (LRM 18.1.3). Keep one, and qualify the other where it is used.`);
          } else if (!prev) explicit.set(name, { imp, target });
        }
        if (imp.kind === 'alias' && imp.alias) {
          const pkg = s.scopes[scope]!.pkg;
          if (s.scopes[scope]!.kind === 'package' && this.r.index.childPackages(pkg).has(imp.alias)) {
            this.add(imp.start, imp.end, 1, 'alias-conflict',
              `Package ${pkg} already has a package named '${imp.alias}', so an alias may not take that name (LRM 18.1.4). Choose another alias.`);
          }
          const prev = aliases.get(imp.alias);
          if (prev) {
            this.add(imp.start, imp.end, 1, 'alias-duplicate',
              `The alias '${imp.alias}' is already defined in this scope (line ${lineCol(s, prev.start).line + 1}) for ${pathOf(prev)}; two aliases in one scope may not share a name (LRM 18.1.4).`);
          } else aliases.set(imp.alias, imp);
        }
      }
    }
  }

  private unresolvedImport(imp: Import, path: string): string {
    const names = imp.path.map((p) => p.name);
    if (imp.kind === 'explicit' && names.length > 1) {
      const pkg = (imp.global ? '::' : '') + names.slice(0, -1).join('::');
      const head = this.r.resolvePath({ file: this.file, scope: imp.scope, offset: imp.start }, pkg);
      if (head.length) return `'${names[names.length - 1]}' is not declared in ${pkg}, so it cannot be imported.`;
    }
    const where = this.declaredIn(names[names.length - 1]!);
    return `No package ${path} is declared in the project${where.length && imp.kind === 'explicit' ? `; '${names[names.length - 1]}' is declared in ${where.join(', ')}` : ''}.`;
  }

  /**
   * An import must come first in its scope (18.1.3): only imports and whole
   * `compile if` statements may precede it.
   */
  private importOrder(scope: number, imp: Import): void {
    const s = this.s;
    const precedes = (start: number, cond: number) => {
      if (start >= imp.start) return false;
      for (let c = cond; c >= 0; c = s.conditions[c]!.parent) if (s.conditions[c]!.end <= imp.start) return false;
      return true;
    };
    let first: { start: number; what: string } | undefined;
    const consider = (start: number, cond: number, what: string) => {
      if (precedes(start, cond) && (!first || start < first.start)) first = { start, what };
    };
    s.decls.forEach((d) => {
      if (d.scope === scope && d.kind !== 'packageAlias') consider(d.start, d.cond, `${kindName(d.kind)} '${d.name}'`);
    });
    s.scopes.forEach((sc) => {
      if (sc.parent === scope && sc.decl < 0) consider(sc.start, sc.cond, sc.kind === 'exec' ? `exec block` : `${sc.kind} block`);
    });
    const imports = this.f.importsByScope.get(scope) ?? [];
    for (let i = 0; i < s.refs.length; i++) {
      if (s.refs.scope[i] !== scope || s.refs.head[i] !== i) continue;
      const start = s.refs.start[i]!;
      if (imports.some((x) => x.start <= start && start < x.end)) continue; // a path of an import
      const cond = s.conditions.findIndex((c) => c.start <= start && start < c.end);
      consider(start, innermost(s.conditions, cond, start), 'statement');
    }
    if (first) {
      this.add(imp.start, imp.end, 1, 'import-order',
        `Imports must come before every other statement in their scope (LRM 18.1.3), but this one follows the ${first.what} at line ${lineCol(s, first.start).line + 1}. Move it up.`);
    }
  }

  /** A declaration of `name` in the namespace an import is in: the package (all its statements), the global package, or the component. */
  private localDeclaration(scope: number, name: string): DeclSym | undefined {
    const sc = this.s.scopes[scope]!;
    if (sc.kind === 'package' || sc.kind === 'file') {
      return (this.r.index.packageMembers(sc.kind === 'file' ? '' : sc.pkg).get(name) ?? []).find((x) => this.r.isActive(x));
    }
    const type = this.r.typeOfScope(this.file, scope);
    if (!type) return undefined;
    const from = { file: this.file, scope, offset: sc.start };
    return (this.r.typeMembers(type, from).get(name) ?? []).find(isDecl);
  }

  private namespaceName(scope: number): string {
    const sc = this.s.scopes[scope]!;
    if (sc.kind === 'file') return 'file (the global package)';
    if (sc.kind === 'package') return `package ${sc.pkg}`;
    return 'component';
  }

  // ---------------------------------------------------------- references

  /** Type names that do not resolve, and names made ambiguous by two wildcard imports. */
  private references(): void {
    const s = this.s;
    const refs = s.refs;
    for (let i = 0; i < refs.length; i++) {
      const role = refs.role[i]!;
      if (role === Role.IMPORT || role === Role.EXTEND) continue; // checked with imports and extensions
      if (this.r.resolveRef(this.file, i).length) continue;
      const head = refs.head[i] === i;
      if (!head && !this.r.resolveRef(this.file, i - 1).length) continue; // reported at the element before
      const name = s.strings[refs.name[i]!]!;
      if (head && !(refs.flags[i]! & (RefFlag.GLOBAL | RefFlag.SUPER | RefFlag.THIS))) {
        const amb = this.ambiguity(i, name);
        if (amb) {
          this.add(refs.start[i]!, refs.end[i]!, 1, 'ambiguous',
            `'${name}' is declared in both ${amb[0]} and ${amb[1]}, which are both wildcard-imported here, so it is ambiguous and may not be used unqualified (LRM 18.1.3). Write ${amb[0]}::${name} or ${amb[1]}::${name}.`);
          continue;
        }
      }
      const typeRole = role === Role.TYPE || role === Role.SUPER || role === Role.TRAVERSE || (role === Role.STEP && this.chainRole(i) !== undefined);
      if (!typeRole) continue;
      if (!head && refs.flags[i - 1]! & RefFlag.NS) {
        const before = this.r.resolveRef(this.file, i - 1)[0]!;
        this.add(refs.start[i]!, refs.end[i]!, this.unresolvedSeverity, 'unresolved-type', `'${name}' is not declared in ${this.declName(before)}.`);
        continue;
      }
      if (!head) continue;
      const param = this.r.templateParamsAt(this.file, i).find((p) => this.r.decl(p).type?.k !== 'category');
      if (param) {
        const pd = this.r.decl(param);
        const tmpl = this.r.index.file(param.file)!.summary.decls[this.r.index.file(param.file)!.summary.scopes[pd.scope]!.decl];
        const pt = pd.type?.k === 'named' ? pd.type.path.map((x) => x.name).join('::') : pd.type?.k ?? '?';
        this.add(refs.start[i]!, refs.end[i]!, this.unresolvedSeverity, 'unresolved-value',
          `'${name}' is not a value of type ${pt}, the type of parameter ${pd.name} of ${tmpl?.name ?? 'the template'}, nor a constant visible here; a template parameter value must comply with the parameter's type (LRM 10.4.1 c).`);
        continue;
      }
      this.add(refs.start[i]!, refs.end[i]!, this.unresolvedSeverity, 'unresolved-type', this.unknownType(name));
    }
  }

  /** The role of the chain a `::` step belongs to, when it names a type. */
  private chainRole(i: number): Role | undefined {
    const refs = this.s.refs;
    let j = i;
    while (j + 1 < refs.length && refs.head[j + 1] === refs.head[i]) j++;
    const role = refs.role[j]!;
    return role === Role.TYPE || role === Role.SUPER || role === Role.TRAVERSE ? role : undefined;
  }

  private unknownType(name: string): string {
    const where = this.declaredIn(name);
    if (!where.length) return `Unknown type '${name}': nothing of that name is declared in the project.`;
    const pkg = where[0] || '(the global package)';
    return `'${name}' is not visible here. It is declared in ${where.map((p) => p || 'the global package').join(', ')}, which this scope does not import (imports are not transitive, LRM 18.1.3). Write ${where[0] ? `${pkg}::${name}` : `::${name}`}${where[0] ? ` or add import ${pkg}::*;` : ''}.`;
  }

  /** Two packages wildcard-imported into scopes around a reference that both declare `name`. */
  private ambiguity(row: number, name: string): [string, string] | undefined {
    const scopes = this.s.scopes;
    for (let sc = this.s.refs.scope[row]!; sc >= 0; sc = scopes[sc]!.parent) {
      const from = this.r.wildcardPackages(this.file, sc).filter((p) => {
        const members = (this.r.index.packageMembers(p).get(name) ?? []).some((x) => this.r.isActive(x));
        return members || this.r.index.childPackages(p).has(name);
      });
      const distinct = [...new Set(from)];
      if (distinct.length >= 2) return [distinct[0]!, distinct[1]!];
    }
    return undefined;
  }

  // ---------------------------------------------------------- extensions (17.2)

  private extensions(): void {
    const s = this.s;
    for (const ext of s.extensions) {
      if (!this.r.condActiveOf(this.file, ext.cond, ext.branch)) continue;
      const target = this.r.extensionTarget(this.file, ext);
      const t = ext.target;
      const range = t.k === 'named' ? { start: t.start, end: t.end } : { start: ext.start, end: ext.end };
      const written = t.k === 'named' ? (t.global ? '::' : '') + t.path.map((p) => p.name).join('::') : '?';
      if (!target) {
        const name = t.k === 'named' ? t.path[t.path.length - 1]!.name : '?';
        const where = this.declaredIn(name);
        this.add(range.start, range.end, this.unresolvedSeverity, 'extension-unresolved',
          `Cannot extend '${written}': no such type is visible here${where.length ? ` (a type of that name is declared in ${where.map((p) => p || 'the global package').join(', ')})` : ''}.`);
        continue;
      }
      const kind = this.r.decl(target).kind;
      const actual = kind === 'actionForward' || kind === 'overrideAction' ? 'action' : kind;
      if (actual !== ext.kind && TYPE_KINDS.has(kind) && kind !== 'typedef') {
        this.add(range.start, range.end, 1, 'extension-kind',
          `'${written}' is ${article(kindName(kind))}, but this is \`extend ${ext.kind}\`; the kind an extension names must agree with the type (LRM 17.2). Write \`extend ${actual} ${written}\`.`);
        continue;
      }
      this.extensionFields(ext.scope, ext.pkg, target);
    }
  }

  /**
   * Whether another file is surely in this file's project, so a conflict
   * with it is an error (with no file lists, a folder may hold several
   * projects: projectScope.ts).
   */
  private related(other: FileId): boolean {
    return this.r.index.scope.related(this.f.path, this.r.index.file(other)!.path);
  }

  /** Fields an extension adds must not repeat the initial definition's, nor another extension's in the same package (17.2.3). */
  private extensionFields(scope: number, pkg: string, target: DeclSym): void {
    const td = this.r.decl(target);
    const tf = this.r.index.file(target.file)!;
    const initial = new Map<string, number>();
    if (td.body >= 0) for (const row of tf.byScope[td.body] ?? []) if (FIELD_KINDS.has(tf.summary.decls[row]!.kind)) initial.set(tf.summary.decls[row]!.name, row);
    for (const row of this.f.byScope[scope] ?? []) {
      const d = this.s.decls[row]!;
      if (!FIELD_KINDS.has(d.kind) || !this.r.isActive({ file: this.file, row })) continue;
      const first = initial.get(d.name);
      if (first !== undefined && this.related(target.file)) {
        this.add(d.nameStart, d.nameEnd, 1, 'extension-field',
          `'${d.name}' is already a field of ${td.name} in its initial definition (${this.where({ file: target.file, row: first })}); fields added by an extension need new names (LRM 17.2.3).`);
        continue;
      }
      for (const e of this.r.extensionsOf(target)) {
        if (e.ext.pkg !== pkg || (e.file === this.file && e.ext.scope === scope) || !this.related(e.file)) continue;
        const ef = this.r.index.file(e.file)!;
        const other = (ef.byScope[e.ext.scope] ?? []).find((x) => ef.summary.decls[x]!.name === d.name && FIELD_KINDS.has(ef.summary.decls[x]!.kind));
        if (other === undefined) continue;
        const earlier = e.file !== this.file ? ef.order < this.f.order : e.ext.start < d.start;
        if (!earlier) continue;
        this.add(d.nameStart, d.nameEnd, 1, 'extension-field',
          `'${d.name}' is already added to ${td.name} by another extension in ${pkg ? `package ${pkg}` : 'the global package'} (${this.where({ file: e.file, row: other })}); within one package, fields added to a type must be unique (LRM 17.2.3).`);
        break;
      }
    }
  }

  // ---------------------------------------------------------- declarations (18.3, 7.5)

  private declarations(): void {
    const s = this.s;
    s.decls.forEach((d, row) => {
      const sym = { file: this.file, row };
      if (!d.name || !this.r.isActive(sym)) return;
      if (d.kind === 'actionForward') this.forward(sym, d);
      if (SHARED_NAME.has(d.kind)) return;
      const sc = s.scopes[d.scope]!;
      if (sc.kind === 'package' || sc.kind === 'file') {
        const others = this.r.index.packageMembers(sc.kind === 'file' ? '' : sc.pkg).get(d.name) ?? [];
        const first = others.find((o) => !SHARED_NAME.has(this.r.decl(o).kind) && this.r.isActive(o) && this.related(o.file) && this.before(o, sym) && !this.exclusive(o, sym) && !compatible(this.r.decl(o), d));
        if (first) {
          const ns = sc.kind === 'file' ? 'the global package' : `package ${sc.pkg}`;
          this.add(d.nameStart, d.nameEnd, 1, 'duplicate',
            `'${d.name}' is already declared in ${ns} (${this.where(first)}); names in a package must be unique across all its package statements (LRM 18.1.1, 18.3).`);
        }
        return;
      }
      if (sc.kind === 'enum' || (sc.kind === 'extend' && d.kind === 'enumItem')) {
        this.enumItem(sym, d);
        return;
      }
      if (sc.kind === 'extend' || !['component', 'action', 'struct', 'monitor', 'covergroup', 'annotation'].includes(sc.kind)) return;
      const first = (this.f.byScope[d.scope] ?? []).find((o) => {
        const od = s.decls[o]!;
        const other = { file: this.file, row: o };
        return o < row && od.name === d.name && !SHARED_NAME.has(od.kind) && this.r.isActive(other) && !this.exclusive(other, sym) && !compatible(od, d);
      });
      if (first !== undefined) {
        this.add(d.nameStart, d.nameEnd, 1, 'duplicate',
          `'${d.name}' is already declared in this ${sc.kind} (${this.where({ file: this.file, row: first })}); members of a type must have unique names (LRM 18.3).`);
      }
    });
  }

  /** Enum items are unique across the enum's initial definition and all its extensions (7.5 g). */
  private enumItem(sym: DeclSym, d: Decl): void {
    const sc = this.s.scopes[d.scope]!;
    const type = sc.kind === 'enum' ? (sc.decl >= 0 ? { file: this.file, row: sc.decl } : undefined) : this.r.typeOfScope(this.file, d.scope);
    if (!type) return;
    const td = this.r.decl(type);
    const bodies: { file: FileId; scope: number }[] = [];
    if (td.body >= 0) bodies.push({ file: type.file, scope: td.body });
    for (const e of this.r.extensionsOf(type)) bodies.push({ file: e.file, scope: e.ext.scope });
    for (const b of bodies) {
      const bf = this.r.index.file(b.file)!;
      for (const o of bf.byScope[b.scope] ?? []) {
        const other = { file: b.file, row: o };
        if (bf.summary.decls[o]!.name !== d.name || !this.related(b.file) || !this.before(other, sym) || !this.r.isActive(other) || this.exclusive(other, sym)) continue;
        this.add(d.nameStart, d.nameEnd, 1, 'duplicate',
          `'${d.name}' is already an item of ${td.name} (${this.where(other)}); enum items must be unique across the enum and its extensions (LRM 7.5 g).`);
        return;
      }
    }
  }

  /** `action a;` needs a body from an extension (design 11). */
  private forward(sym: DeclSym, d: Decl): void {
    const owner = this.r.typeOfScope(this.file, d.scope);
    if (!owner) return;
    const found = this.r.typeMember(owner, d.name, { file: this.file, scope: d.scope, offset: d.start });
    if (found.some((x) => isDecl(x) && this.r.decl(x).kind !== 'actionForward')) return;
    void sym;
    this.add(d.nameStart, d.nameEnd, 2, 'forward-without-body',
      `Action '${d.name}' is declared without a body, and no extension of ${this.r.decl(owner).name} visible here defines it. Define it with \`extend component ${this.r.decl(owner).name} { action ${d.name} { ... } }\`.`);
  }

  /** Whether `a` comes before `b` in processing order (file order, then position). */
  private before(a: DeclSym, b: DeclSym): boolean {
    if (a.file !== b.file) return this.r.index.file(a.file)!.order < this.r.index.file(b.file)!.order;
    return this.r.decl(a).nameStart < this.r.decl(b).nameStart;
  }

  /** Whether two declarations sit in different branches of one `compile if`, so never both exist. */
  private exclusive(a: DeclSym, b: DeclSym): boolean {
    if (a.file !== b.file) return false;
    const conds = this.r.index.file(a.file)!.summary.conditions;
    const chain = (d: Decl) => {
      const m = new Map<number, boolean>();
      for (let c = d.cond, br = d.branch; c >= 0; br = conds[c]!.parentBranch, c = conds[c]!.parent) m.set(c, br);
      return m;
    };
    const ca = chain(this.r.decl(a));
    for (const [c, br] of chain(this.r.decl(b))) if (ca.has(c) && ca.get(c) !== br) return true;
    return false;
  }

  // ---------------------------------------------------------- activities (11.8.2, 11.5.1.1)

  private activities(): void {
    const s = this.s;
    const byContext = new Map<string, number[]>();
    s.decls.forEach((d, row) => {
      if (d.kind !== 'label' && d.kind !== 'actionHandle' && d.kind !== 'variable') return;
      if (!ACTIVITY.has(s.scopes[this.r.ownerStart(this.file, row)]!.kind) || !this.r.isActive({ file: this.file, row })) return;
      if (d.kind === 'label' && d.detail !== 'replicate') this.replicateLabel(row, d);
      const ctx = this.r.subActivity(this.file, row);
      if (!ctx) return;
      const list = byContext.get(ctx);
      if (list) list.push(row);
      else byContext.set(ctx, [row]);
    });
    for (const rows of byContext.values()) {
      rows.forEach((row, i) => {
        const d = s.decls[row]!;
        const first = rows.slice(0, i).find((o) => {
          const od = s.decls[o]!;
          return od.name === d.name && (od.kind === 'label' || d.kind === 'label') && !this.exclusive({ file: this.file, row: o }, { file: this.file, row });
        });
        if (first === undefined) return;
        const fd = s.decls[first]!;
        const what = fd.kind === 'label' ? 'a label' : fd.kind === 'actionHandle' ? 'an action handle' : 'a variable';
        this.add(d.nameStart, d.nameEnd, 1, 'label-conflict',
          `'${d.name}' is already ${what} in the same named sub-activity (line ${lineCol(s, fd.nameStart).line + 1}); a label must differ from the other labels and the handles and variables there, or hierarchical paths through it would be ambiguous (LRM 11.8.2).`);
      });
    }
    this.replicateHandles();
  }

  /** A label inside a replicate statement needs the replicate's label array (11.5.1.1 f). */
  private replicateLabel(row: number, d: Decl): void {
    const s = this.s;
    for (let sc = this.r.ownerStart(this.file, row); sc >= 0; sc = s.scopes[sc]!.parent) {
      const scope = s.scopes[sc]!;
      if (!ACTIVITY.has(scope.kind)) return;
      const l = this.r.statementLabel(this.file, sc);
      if (l >= 0 && l !== row && s.decls[l]!.detail === 'replicate') return;
      if (scope.kind === 'replicate') {
        this.add(d.nameStart, d.nameEnd, 1, 'replicate-label',
          `Label '${d.name}' is inside a replicate statement that has no label array, so every expansion would contain a sub-activity named '${d.name}' (LRM 11.5.1.1 f). Name the expansions with a label array: replicate (n) R[]: { ... }.`);
        return;
      }
    }
  }

  /** A handle declared outside a replicate statement must not be traversed inside it (11.5.1.1 g). */
  private replicateHandles(): void {
    const s = this.s;
    const refs = s.refs;
    for (let i = 0; i < refs.length; i++) {
      if (refs.role[i] !== Role.TRAVERSE_HANDLE || refs.head[i] !== i || refs.flags[i]! & RefFlag.INDEXED) continue;
      let rep = -1;
      for (let sc = refs.scope[i]!; sc >= 0 && ACTIVITY.has(s.scopes[sc]!.kind); sc = s.scopes[sc]!.parent) if (s.scopes[sc]!.kind === 'replicate') { rep = sc; break; }
      if (rep < 0) continue;
      const range = s.scopes[rep]!;
      for (const h of this.r.resolveRef(this.file, i)) {
        if (!isDecl(h) || h.file !== this.file) continue;
        const hd = this.r.decl(h);
        if (hd.kind !== 'actionHandle' || (hd.nameStart >= range.start && hd.nameEnd <= range.end) || hd.dims?.length) continue;
        const name = s.strings[refs.name[i]!]!;
        this.add(refs.start[i]!, refs.end[i]!, 1, 'replicate-handle',
          `'${name}' is declared outside this replicate statement (line ${lineCol(s, hd.nameStart).line + 1}), so each expansion would traverse the same action again (LRM 11.5.1.1 g). Declare the handle inside the replicate body, traverse an element of a handle array, or use do ${typeText(hd)}.`);
      }
    }
  }
}

/**
 * Two declarations of one name that may coexist in a scope: a function
 * prototype and its definition (20.2.1, 20.3), and a covergroup parameter and
 * a coverpoint labeled after it (LRM Example 199).
 */
function compatible(a: Decl, b: Decl): boolean {
  if (a.kind === 'function' && b.kind === 'function') return a.detail === 'prototype' || b.detail === 'prototype';
  const pair = new Set([a.kind, b.kind]);
  return pair.has('covergroupPort') && (pair.has('coverpoint') || pair.has('cross'));
}

function typeText(d: Decl): string {
  return d.type?.k === 'named' ? d.type.path.map((p) => p.name).join('::') : 'the action type';
}

function innermost(conds: { parent: number; start: number; end: number }[], found: number, offset: number): number {
  if (found < 0) return -1;
  let best = found;
  conds.forEach((c, i) => {
    if (c.start <= offset && offset < c.end && c.start >= conds[best]!.start) best = i;
  });
  return best;
}

function pathOf(imp: Import): string {
  return (imp.global ? '::' : '') + imp.path.map((p) => p.name).join('::');
}

function baseName(path: string): string {
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf(':'));
  return path.slice(i + 1);
}

function article(word: string): string {
  return (/^[aeiou]/.test(word) ? 'an ' : 'a ') + word;
}

/** A readable kind: `componentField` → `component field`. */
export function kindName(kind: Decl['kind']): string {
  switch (kind) {
    case 'actionForward': return 'action';
    case 'overrideAction': return 'action override';
    case 'componentField': return 'field';
    case 'constField': return 'constant';
    case 'enumItem': return 'enum item';
    case 'actionHandle': return 'action handle';
    case 'flowRef': return 'flow object reference';
    case 'resourceRef': return 'resource reference';
    case 'templateParam': return 'template parameter';
    case 'packageAlias': return 'package alias';
    case 'covergroupInstance': return 'covergroup instance';
    case 'covergroupPort': return 'covergroup parameter';
    case 'symbolParam': return 'symbol parameter';
    case 'genericConstraint': return 'constraint';
    case 'annotationField': return 'annotation field';
    case 'importClass': return 'import class';
    default: return kind;
  }
}
