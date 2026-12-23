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
 * Completion (design 12, typed completion). At the cursor's placeholder the
 * engine works out what is being written: a member after `.` (members of user
 * types with their visible extensions, built-in string and collection
 * methods), a member after `::` (of a package or a type), a type, a field
 * named in an aggregate literal or a traversal initializer, a value, or the
 * start of a statement (keywords of that scope too). Values are ranked by the
 * type expected where the cursor stands: exact matches first, then values
 * that convert, nearest scope first; values that do not convert are left out.
 * Where an enum is expected its items come first, narrowed by the domain of
 * what they are compared with or assigned to; where a struct is expected an
 * aggregate literal with its field names is offered; fields reachable through
 * values in scope are offered as `a.b` paths, up to three steps, below those.
 */

import { hintNumber, hintsOf } from '../walker/docTable';
import { isBuiltin, isDecl, isPackage, symKey, type DeclSym, type FileId, type Sym } from '../index/projectIndex';
import type { From } from '../index/resolver';
import { TYPE_KINDS } from '../index/resolver';
import { SOLVE_EXECS, TARGET_EXECS } from '../index/semanticChecks';
import { builtinMethod, builtinMethods, conversion, deref, sameType, typeName, type Ty } from '../index/types';
import { indexType, type CallParam } from '../index/typer';
import type { Node } from '../walker/parser';
import { Mod, RefFlag, Role, type Decl, type ScopeKind } from '../walker/summary';
import type { Cursor } from './cursor';
import type { Engine } from './engine';
import { statementKeywords, TYPE_KEYWORDS } from './keywords';
import { CompletionItemKind, InsertTextFormat, type CompletionItem } from './protocol';
import { paramsText } from './signature';

/** Fields reachable through values in scope are offered up to this many steps (`a.b.c.d`). */
const PATH_DEPTH = 3;
/** At most this many path candidates. */
const MAX_PATHS = 200;

/** Ranks: lower sorts first. */
const RANK = { hint: -1, item: 0, exact: 1, converts: 2, narrows: 3, keywordFit: 4, neutral: 5, path: 6, unknown: 7, keyword: 8, type: 9 } as const;

const VALUE_KINDS = new Set<Decl['kind']>(['field', 'constField', 'componentField', 'variable', 'parameter', 'iterator', 'index', 'actionHandle', 'pool', 'flowRef', 'resourceRef', 'label', 'covergroupInstance', 'symbolParam']);
const ASSIGNABLE_KINDS = new Set<Decl['kind']>(['field', 'componentField', 'variable', 'parameter']);

const KIND_OF: Partial<Record<Decl['kind'], CompletionItemKind>> = {
  package: CompletionItemKind.Module,
  packageAlias: CompletionItemKind.Module,
  component: CompletionItemKind.Class,
  action: CompletionItemKind.Class,
  monitor: CompletionItemKind.Class,
  struct: CompletionItemKind.Struct,
  buffer: CompletionItemKind.Struct,
  stream: CompletionItemKind.Struct,
  state: CompletionItemKind.Struct,
  resource: CompletionItemKind.Struct,
  enum: CompletionItemKind.Enum,
  enumItem: CompletionItemKind.EnumMember,
  typedef: CompletionItemKind.TypeParameter,
  templateParam: CompletionItemKind.TypeParameter,
  function: CompletionItemKind.Function,
  constField: CompletionItemKind.Constant,
  field: CompletionItemKind.Field,
  componentField: CompletionItemKind.Field,
  pool: CompletionItemKind.Field,
  flowRef: CompletionItemKind.Field,
  resourceRef: CompletionItemKind.Field,
  actionHandle: CompletionItemKind.Reference,
  label: CompletionItemKind.Reference,
  covergroup: CompletionItemKind.Class,
  covergroupInstance: CompletionItemKind.Field,
  coverpoint: CompletionItemKind.Field,
  cross: CompletionItemKind.Field,
  annotation: CompletionItemKind.Interface,
  symbol: CompletionItemKind.Function,
};

/** The kinds of type a keyword before the cursor asks for (`do`, `input`, `lock`, `extend action` ...). */
const TYPES_AFTER: Record<string, readonly Decl['kind'][]> = {
  do: ['action'],
  input: ['buffer', 'stream', 'state'],
  output: ['buffer', 'stream', 'state'],
  lock: ['resource'],
  share: ['resource'],
  pool: ['buffer', 'stream', 'state', 'resource'],
  action: ['action'],
  component: ['component'],
  struct: ['struct'],
  buffer: ['buffer'],
  stream: ['stream'],
  state: ['state'],
  resource: ['resource'],
  enum: ['enum'],
  monitor: ['monitor'],
};

interface Candidate {
  label: string;
  rank: number;
  kind: CompletionItemKind;
  detail?: string;
  doc?: string;
  insert?: string;
  snippet?: boolean;
  filter?: string;
  /** The declaration named, for the documentation `completionItem/resolve` adds. */
  sym?: DeclSym;
}

export class Completer {
  private readonly out = new Map<string, Candidate>();
  private order = 0;
  private readonly from: From;
  /** The declaration a value is given for, when the context names it directly (a template parameter). */
  private target: DeclSym | undefined;

  constructor(private readonly e: Engine, private readonly c: Cursor) {
    this.from = { file: c.file, scope: e.resolver.scopeAt(c.file, c.start), offset: c.start };
  }

  private get r() {
    return this.e.resolver;
  }

  private get t() {
    return this.e.typer;
  }

  run(): CompletionItem[] {
    const c = this.c;
    const refs = c.summary.refs;
    if (this.bindContext()) return this.items();
    if (!c.designator && this.constraintItemStart()) {
      // `constraint _`: a name, or the one item of the constraint (`constraint x < 4;`)
      this.statement(true, 'constraint');
      return this.items();
    }
    if (c.designator) this.designators();
    else if (c.row >= 0) {
      const row = c.row;
      const role = refs.role[row]!;
      if (role === Role.INIT_FIELD) this.designators();
      else if (refs.head[row] !== row) {
        const prev = row - 1;
        // At the start of a procedural statement `p::` may begin a call or a value as well as a declaration's type.
        const valuesToo = this.proceduralStart(refs.start[refs.head[row]!]!);
        if (refs.flags[prev]! & RefFlag.NS) this.nsMembers(this.r.resolveRef(c.file, prev), role === Role.TYPE && !valuesToo, valuesToo);
        else this.members(this.receiverType(prev), role);
      } else {
        const object = this.t.objectTypeAt(c.file, c.start);
        if (object) this.members(object, role);
        else if (role === Role.TYPE && this.templateValue()) {
          // a template value argument: values of the parameter's type (10.4.1 c)
        } else if (role === Role.TYPE || role === Role.TRAVERSE) {
          this.types();
          if (role === Role.TYPE && this.statementStart()) this.statement(false);
        } else if (role === Role.IMPORT) {
          this.packages();
        } else if (role !== Role.LABEL) {
          this.traversedMembers();
          if (this.statementStart()) this.statement(true);
          else this.values();
        }
      }
    } else if (this.qualified()) {
      // `p::` with no reference recorded (an incomplete statement the parser could not place)
    } else if (!this.namingDeclaration() && this.statementStart()) {
      this.statement(true);
      this.types();
    } else if (!this.namingDeclaration() && this.typeKindsAsked()) {
      // `pool _;`, `input _` before the statement is complete: the parser has no reference here yet.
      this.types();
    }
    return this.items();
  }

  /** `a::b::_` read from the text: the members of what the qualifier names. */
  private qualified(): boolean {
    const before = this.c.text.slice(Math.max(0, this.c.start - 200), this.c.start);
    const m = /(?:^|[^\w:])((?:[A-Za-z_]\w*\s*::\s*)+)$/.exec(before);
    if (!m) return false;
    const path = m[1]!.replace(/\s+/g, '').replace(/::$/, '');
    const syms = this.r.resolvePath(this.from, path);
    if (!syms.length) return true;
    const head = this.c.start - m[1]!.length;
    const values = this.proceduralStart(head);
    this.nsMembers(syms, !values && !this.inExpression(head), values);
    return true;
  }

  /** Whether an offset is inside an expression (after `=`, `(`, `,`, an operator): not a declaration's type. */
  private inExpression(at: number): boolean {
    const before = this.c.text.slice(Math.max(0, at - 40), at).replace(/\s+$/, '');
    return /[=(,&|!<>+\-*/%?:[]$/.test(before) && !/::$/.test(before);
  }

  /** The platform the enclosing exec block runs on, or undefined outside an exec (in a function body, either may call). */
  private execPlatform(): 'solve' | 'target' | undefined {
    if (this.platform !== null) return this.platform;
    const scopes = this.c.summary.scopes;
    let found: 'solve' | 'target' | undefined;
    for (let i = this.from.scope; i >= 0; i = scopes[i]!.parent) {
      const sc = scopes[i]!;
      if (sc.kind === 'exec') {
        const kind = sc.detail ?? '';
        found = SOLVE_EXECS.has(kind) ? 'solve' : TARGET_EXECS.has(kind) ? 'target' : undefined;
        break;
      }
      if (sc.kind === 'function' || sc.decl >= 0) break;
    }
    this.platform = found;
    return found;
  }
  private platform: 'solve' | 'target' | undefined | null = null;

  /** Whether a procedural statement (exec, function, activity, constraint) starts at an offset. */
  private proceduralStart(at: number): boolean {
    const kind = this.scopeKind();
    if (kind !== 'exec' && kind !== 'function' && kind !== 'activity' && kind !== 'constraint') return false;
    return this.statementStart(at);
  }

  /** `import _`: the packages, top level and nested, visible here (18.1.3). */
  private packages(): void {
    const seen = new Set<string>();
    const add = (name: string, pkg: string) => {
      if (seen.has(pkg)) return;
      seen.add(pkg);
      this.add({ label: name, rank: RANK.neutral, kind: CompletionItemKind.Module, detail: `package ${pkg}` });
    };
    for (const [name, syms] of this.r.visibleNames(this.from)) for (const s of syms) if (isPackage(s)) add(name, s.pkg);
    for (const [name, pkg] of this.e.index.childPackages('')) add(name, pkg);
  }

  /**
   * `bind`: after the keyword, the pools and flow or resource references in
   * scope; after the pool, what it binds to (16.4, Syntax 102): `*` (every
   * matching reference in this component and below), a brace list, a
   * component instance path, or an action's input, output or resource field.
   */
  private bindContext(): boolean {
    const before = this.c.text.slice(Math.max(0, this.c.start - 200), this.c.start);
    const m = /(?:^|[;{}\s])bind\s+(?:([A-Za-z_][\w.]*)\s*(\{[^}]*)?)?$/.exec(before);
    if (!m) return false;
    const comp = this.r.enclosingType(this.c.file, this.from.scope);
    if (!m[1]) {
      // `bind _`: the pools of the component (and flow-object fields in an activity)
      for (const [name, syms] of this.r.visibleNames(this.from)) {
        const s = syms[0];
        if (!s || !isDecl(s)) continue;
        const d = this.r.decl(s);
        if (d.kind === 'pool' || d.kind === 'flowRef' || d.kind === 'resourceRef') this.add(this.declCandidate(name, s, d, RANK.exact));
      }
      return true;
    }
    if (m[1] && m[1].endsWith('.')) return false; // a path being written: member completion handles it
    if (!m[2]) {
      this.add({ label: '*', rank: RANK.item, kind: CompletionItemKind.Keyword, detail: 'every matching reference in this component and its sub-components' });
      this.add({ label: '{ }', rank: RANK.item, kind: CompletionItemKind.Snippet, detail: 'a list of bind targets', insert: '{ ${1} }', snippet: true, filter: '{' });
    }
    if (!comp) return true;
    // the pool's object type, to offer only the fields it can bind
    const pool = this.r.lookup(this.from, m[1].split('.')[0]!).find(isDecl);
    const poolType = pool ? deref(this.t.tyOfSym(pool)) : undefined;
    const poolDecl = poolType?.k === 'user' ? poolType.decl : undefined;
    for (const [name, syms] of this.r.typeMembers(comp.type, this.from)) {
      const s = syms[0];
      if (!s || !isDecl(s)) continue;
      const d = this.r.decl(s);
      if (d.kind === 'componentField') {
        const t = deref(this.t.tyOfSym(s));
        if (t.k === 'user' && this.r.decl(t.decl).kind === 'component') {
          this.add({ ...this.declCandidate(name, s, d, RANK.converts), insert: `${name}.`, detail: `${this.name(t)} instance: bind in it (${name}.* or ${name}.<action>.<field>)` });
        }
      } else if (d.kind === 'action') {
        for (const [fname, fs] of this.r.typeMembers(s, this.from)) {
          const f = fs[0];
          if (!f || !isDecl(f)) continue;
          const fd = this.r.decl(f);
          if (fd.kind !== 'flowRef' && fd.kind !== 'resourceRef') continue;
          const ft = deref(this.t.tyOfSym(f));
          if (poolDecl && !(ft.k === 'user' && (symKey(ft.decl) === symKey(poolDecl) || this.t.isSubtype(ft.decl, poolDecl)))) continue;
          this.add({ label: `${name}.${fname}`, rank: RANK.exact, kind: CompletionItemKind.Field, detail: this.name(ft), sym: f, filter: `${name}.${fname}` });
        }
      }
    }
    return true;
  }

  // ------------------------------------------------------------ contexts

  /** The word is the name of a declaration being written: nothing to offer. */
  private namingDeclaration(): boolean {
    return this.c.summary.decls.some((d) => d.nameStart === this.c.start);
  }

  /** Whether the word starts a statement or item: after `;`, `{`, `}`, `else` or a label's `:`. */
  private statementStart(at = this.c.start): boolean {
    const text = this.c.text;
    let i = at - 1;
    for (;;) {
      while (i >= 0 && /\s/.test(text[i]!)) i--;
      // Skip a comment ending here.
      if (text[i] === '/' && text[i - 1] === '*') {
        const open = text.lastIndexOf('/*', i - 2);
        if (open < 0) break;
        i = open - 1;
        continue;
      }
      const lineStart = text.lastIndexOf('\n', i) + 1;
      const lineComment = text.slice(lineStart, i + 1).indexOf('//');
      if (lineComment >= 0 && !text.slice(lineStart, lineStart + lineComment).includes('"')) {
        i = lineStart + lineComment - 1;
        continue;
      }
      break;
    }
    if (i < 0) return true;
    const ch = text[i]!;
    if (ch === ';' || ch === '{' || ch === '}') return true;
    if (ch === ':' && text[i - 1] !== ':') return true;
    return /(^|[^A-Za-z0-9_])else$/.test(text.slice(Math.max(0, i - 5), i + 1));
  }

  private randFirst = false;

  /**
   * Whether a constraint item starts at the word (17.1, constraint_set): just
   * after `constraint` (`constraint x < 4;`, or the constraint's name), or in
   * a constraint after `->` or the head of an `if (...)` or `foreach (...)`.
   */
  private constraintItemStart(at = this.c.start): boolean {
    const text = this.c.text;
    const before = text.slice(Math.max(0, at - 400), at).replace(/\s+$/, '');
    if (/(^|[^\w.$])constraint$/.test(before)) return !/(^|[^\w$])dynamic\s+constraint$/.test(before);
    let head: string | undefined;
    if (before.endsWith('->')) head = before;
    else if (before.endsWith(')')) {
      // the `(` that matches, and the keyword before it
      let depth = 0;
      let i = before.length - 1;
      for (; i >= 0; i--) {
        if (before[i] === ')') depth++;
        else if (before[i] === '(' && --depth === 0) break;
      }
      if (i < 0 || !/(^|[^\w$])(if|foreach)\s*$/.test(before.slice(0, i))) return false;
      head = before;
    }
    if (head === undefined) return false;
    if (this.scopeKind() === 'constraint') return true;
    // the one-item form: the statement began with `constraint`
    const start = Math.max(head.lastIndexOf(';'), head.lastIndexOf('{'), head.lastIndexOf('}')) + 1;
    return /^\s*constraint\b/.test(head.slice(start));
  }

  /** The kind of scope that decides which statements can start here (blocks and loops take their context's kind). */
  private scopeKind(): ScopeKind {
    const scopes = this.c.summary.scopes;
    for (let s = this.from.scope; s >= 0; s = scopes[s]!.parent) {
      const sc = scopes[s]!;
      if (sc.kind === 'block' || sc.kind === 'foreach' || sc.kind === 'repeat' || sc.kind === 'replicate') continue;
      if (sc.kind === 'extend') {
        const k = sc.detail as ScopeKind | undefined;
        return k === 'component' || k === 'action' || k === 'struct' || k === 'enum' ? k : ['buffer', 'stream', 'state', 'resource'].includes(sc.detail ?? '') ? 'struct' : 'struct';
      }
      return sc.kind;
    }
    return 'file';
  }

  // ------------------------------------------------------------ statements and keywords

  private statement(withValues: boolean, kind = this.scopeKind()): void {
    // in a constraint, random fields come first: they are what constraints are about
    this.randFirst = kind === 'constraint';
    for (const k of statementKeywords(kind)) this.add({ label: k, rank: RANK.keyword, kind: CompletionItemKind.Keyword });
    const procedural = kind === 'exec' || kind === 'function' || kind === 'activity' || kind === 'constraint';
    if (withValues && procedural) this.values(true);
    if (kind === 'exec' || kind === 'function') for (const k of TYPE_KEYWORDS) this.add({ label: k, rank: RANK.keyword, kind: CompletionItemKind.Keyword });
  }

  // ------------------------------------------------------------ types

  private types(): void {
    const kinds = this.typeKindsAsked();
    const builtins = kinds === undefined;
    const typeRank = !kinds && this.proceduralStart(this.c.start) ? RANK.type : RANK.neutral;
    for (const [name, syms] of this.r.visibleNames(this.from)) {
      const s = syms[0]!;
      if (isPackage(s)) {
        // After `input`, `lock`, `pool` ...: only a package that has such a type is a way to one.
        if (!kinds || this.packageHas(s.pkg, kinds)) this.add({ label: name, rank: RANK.type, kind: CompletionItemKind.Module, detail: `package ${s.pkg}` });
        continue;
      }
      if (!isDecl(s)) continue;
      const d = this.r.decl(s);
      if (!TYPE_KINDS.has(d.kind) && d.kind !== 'packageAlias') continue;
      if (kinds && !kinds.includes(this.kindBehind(s)) && d.kind !== 'packageAlias') continue;
      // At a procedural statement's start a declaration's type is possible, but values and calls come first.
      this.add(this.declCandidate(name, s, d, typeRank));
    }
    if (builtins) for (const k of TYPE_KEYWORDS) this.add({ label: k, rank: RANK.keyword, kind: CompletionItemKind.Keyword });
  }

  /** The kind of type a declaration names, through typedefs. */
  private kindBehind(s: DeclSym, depth = 0): Decl['kind'] {
    const d = this.r.decl(s);
    if (d.kind !== 'typedef' || depth > 8) return d.kind;
    const t = this.r.resolveTypeRef(this.r.fromDecl(s), d.type).find(isDecl);
    return t ? this.kindBehind(t, depth + 1) : d.kind;
  }

  /** Whether a package (or one nested in it) declares a type of one of these kinds. */
  private packageHas(pkg: string, kinds: readonly Decl['kind'][], depth = 0): boolean {
    for (const syms of this.e.index.packageMembers(pkg).values()) {
      for (const s of this.r.seen(this.c.file, syms)) if (kinds.includes(this.kindBehind(s))) return true;
    }
    if (depth < 3) for (const child of this.e.index.childPackages(pkg).values()) if (this.packageHas(child, kinds, depth + 1)) return true;
    return false;
  }

  /** The kinds of type the keyword before the word asks for, or undefined for any type. */
  private typeKindsAsked(): readonly Decl['kind'][] | undefined {
    const before = this.c.text.slice(Math.max(0, this.c.start - 80), this.c.start);
    const m = /([A-Za-z_]+)\s*(\[[^\]]*\]\s*)?$/.exec(before);
    if (!m) return undefined;
    const word = m[1]!;
    if (word === 'pool' || m[2] === undefined) return TYPES_AFTER[word];
    return undefined;
  }

  // ------------------------------------------------------------ members

  private receiverType(prev: number, depth = 0): Ty {
    const refs = this.c.summary.refs;
    const syms = this.r.resolveRef(this.c.file, prev);
    const s = syms[0];
    if (!s) {
      // A built-in method's result (`s.split(",").`), on a declaration or on an object (`"a".lower().`).
      if (depth > 16) return { k: 'unknown' };
      const before = refs.head[prev] === prev ? this.t.objectTypeAt(this.c.file, refs.start[prev]!) : this.receiverType(prev - 1, depth + 1);
      const m = before && refs.flags[prev]! & RefFlag.CALLED ? builtinMethod(deref(before), this.c.summary.strings[refs.name[prev]!]!) : undefined;
      if (!m) return { k: 'unknown' };
      return refs.flags[prev]! & RefFlag.INDEXED ? indexType(m.returns) : m.returns;
    }
    if (isDecl(s) && this.t.isTypeDecl(s)) return this.t.tyOfTypeDecl(s);
    const t = this.t.tyOfSym(s);
    return refs.flags[prev]! & RefFlag.INDEXED ? indexType(t) : t;
  }

  private members(receiver: Ty, role: Role): void {
    const d = deref(receiver);
    const expected = this.expected();
    if (d.k === 'user') {
      for (const [name, syms] of this.r.typeMembers(d.decl, this.from)) {
        const s = syms[0]!;
        if (isDecl(s)) {
          const decl = this.r.decl(s);
          if (TYPE_KINDS.has(decl.kind) && role !== Role.BIND) continue;
          if (!VALUE_KINDS.has(decl.kind) && decl.kind !== 'function' && !TYPE_KINDS.has(decl.kind)) continue;
        }
        const cand = this.valueCandidate(name, s, expected, true);
        if (cand) this.add(cand);
        // A struct or collection that holds a value of the expected type is the way to it: keep it, after the fits.
        else if (expected && isDecl(s) && VALUE_KINDS.has(this.r.decl(s).kind) && this.leadsTo(this.t.tyOfSym(s), expected)) this.add(this.declCandidate(name, s, this.r.decl(s), RANK.path));
      }
      return;
    }
    for (const m of builtinMethods(d)) {
      const rank = this.rankOf(m.returns, expected);
      if (rank === undefined) continue;
      const args = m.params.filter((p) => !p.default).map((p, i) => `\${${i + 1}:${p.name}}`).join(', ');
      this.add({
        label: m.name,
        rank,
        kind: CompletionItemKind.Method,
        detail: `${m.name}(${m.params.map((p) => `${this.name(p.type)} ${p.name}${p.default ? ` = ${p.default}` : ''}`).join(', ')}): ${this.name(m.returns)}`,
        doc: `${m.doc} (LRM ${m.clause})`,
        ...(this.callFollows() ? {} : { insert: `${m.name}(${args})`, snippet: true }),
      });
    }
  }

  private nsMembers(prev: Sym[], typesOnly: boolean, statement = false): void {
    const s = prev[0];
    if (!s) return;
    let members: Map<string, Sym[]>;
    if (isPackage(s)) {
      members = new Map();
      for (const [n, syms] of this.e.index.packageMembers(s.pkg)) {
        const active = this.r.seen(this.c.file, syms);
        if (active.length) members.set(n, active);
      }
      for (const [n, child] of this.e.index.childPackages(s.pkg)) if (!members.has(n)) members.set(n, [{ pkg: child }]);
    } else if (isDecl(s) && this.t.isTypeDecl(s)) {
      members = this.r.typeMembers(s, this.from);
    } else return;
    const expected = typesOnly || statement ? undefined : this.expected();
    const exp = deref(expected ?? { k: 'unknown' });
    const allowed = isDecl(s) && exp.k === 'enum' && exp.decl.file === s.file && exp.decl.row === s.row ? this.domainItems(s) : undefined;
    for (const [name, syms] of members) {
      if (allowed && !allowed.has(name)) continue;
      const m = syms[0]!;
      if (isPackage(m)) {
        this.add({ label: name, rank: RANK.type, kind: CompletionItemKind.Module, detail: `package ${m.pkg}` });
        continue;
      }
      if (!isDecl(m)) continue;
      const d = this.r.decl(m);
      if (typesOnly) {
        if (TYPE_KINDS.has(d.kind)) this.add(this.declCandidate(name, m, d, RANK.neutral));
        continue;
      }
      if (TYPE_KINDS.has(d.kind)) {
        this.add(this.declCandidate(name, m, d, RANK.type));
        continue;
      }
      if (d.kind === 'enumItem') {
        // `E::item` fits wherever an E value does.
        const rank = this.rankOf(this.t.tyOfSym(m), expected);
        if (rank !== undefined) this.add(this.declCandidate(name, m, d, rank === RANK.exact ? RANK.item : rank));
        continue;
      }
      const cand = this.valueCandidate(name, m, expected, false, statement);
      if (cand) this.add(cand);
      // A struct or collection that holds a value of the expected type is the way to it: keep it, after the fits.
      else if (expected && VALUE_KINDS.has(d.kind) && this.leadsTo(this.t.tyOfSym(m), expected)) this.add(this.declCandidate(name, m, d, RANK.path));
    }
  }

  /** Whether a value of type `t` holds, through fields or elements, one of type `expected` (up to PATH_DEPTH levels). */
  private leadsTo(t: Ty, expected: Ty, depth = 1, seen = new Set<string>()): boolean {
    const d = deref(t);
    if (depth > PATH_DEPTH) return false;
    if (d.k === 'collection') {
      // Its elements, or a built-in method's result (`size()` where an int is expected).
      const r = this.rankOf(d.elem, expected);
      const fits = (x: number | undefined) => x !== undefined && x <= RANK.narrows;
      return fits(r) || builtinMethods(d).some((m) => fits(this.rankOf(m.returns, expected))) || this.leadsTo(d.elem, expected, depth + 1, seen);
    }
    if (d.k !== 'user' || seen.has(symKey(d.decl))) return false;
    seen.add(symKey(d.decl));
    for (const [, syms] of this.r.typeMembers(d.decl, { ...this.from })) {
      const m = syms[0]!;
      if (!isDecl(m) || !VALUE_KINDS.has(this.r.decl(m).kind)) continue;
      const mt = this.t.tyOfSym(m);
      const r = this.rankOf(mt, expected);
      if ((r !== undefined && r <= RANK.narrows && mt.k !== 'unknown') || this.leadsTo(mt, expected, depth + 1, seen)) return true;
    }
    return false;
  }

  /**
   * A template argument given for a value parameter (`holder_s<_>` where the
   * parameter is `mode_e M`): its values, as in an assignment (Table 23).
   * False when the argument is given for a type parameter.
   */
  private templateValue(): boolean {
    const params = this.r.templateParamsAt(this.c.file, this.c.row);
    const p = params.find((x) => {
      const d = this.r.decl(x);
      return d.type !== undefined && d.type.k !== 'category';
    });
    if (!p) return false;
    this.values(false, this.t.tyOfSym(p), p);
    return true;
  }

  /** In a traversal's `with` constraints or initializer, the traversed action's fields come first (13.1.4). */
  private traversedMembers(): void {
    const owner = this.r.traversalOf(this.c.file, this.c.row)?.find(isDecl);
    if (!owner) return;
    const expected = this.statementStart() ? undefined : this.expected();
    for (const [name, syms] of this.r.typeMembers(owner, this.from)) {
      const s = syms[0]!;
      if (isDecl(s) && (TYPE_KINDS.has(this.r.decl(s).kind) || this.r.decl(s).kind === 'function')) continue;
      const cand = this.valueCandidate(name, s, expected, true);
      if (cand) this.add({ ...cand, rank: Math.max(0, cand.rank - 0.5) });
    }
  }

  // ------------------------------------------------------------ designators

  /** `{.f = ...}` and `do a {.f = ...}`: the fields of the literal's type or of the traversed action. */
  private designators(): void {
    const c = this.c;
    let owner: DeclSym | undefined;
    if (c.row >= 0) owner = this.r.traversalOf(c.file, c.row)?.find(isDecl);
    let literal: Node | undefined;
    for (let n = c.node?.parent ?? null; n; n = n.parent) {
      if (n.type === 'struct_literal' || n.type === 'value_list_literal' || n.type.endsWith('initializer') || n.type === 'struct_literal_item') {
        literal = n;
        if (n.type !== 'struct_literal_item') break;
      }
    }
    if (!owner && literal) {
      const top = literal.type === 'struct_literal_item' ? literal.parent ?? literal : literal;
      const t = deref(this.t.expectedType(c.file, top) ?? { k: 'unknown' });
      if (t.k === 'user') owner = t.decl;
    }
    if (!owner) return;
    const given = new Set<string>();
    if (literal) for (const m of literal.text.matchAll(/\.\s*([A-Za-z_]\w*)\s*=/g)) if (m[1] !== 'pss_cursor_0x2a') given.add(m[1]!);
    for (const [name, syms] of this.r.typeMembers(owner, this.from)) {
      const s = syms[0]!;
      if (!isDecl(s) || given.has(name)) continue;
      const d = this.r.decl(s);
      if (d.kind !== 'field' && d.kind !== 'flowRef' && d.kind !== 'resourceRef') continue;
      if (d.mods & (Mod.STATIC | Mod.CONST)) continue;
      const ty = this.t.tyOfSym(s);
      const doc = this.e.brief(s);
      this.add({ label: name, rank: RANK.exact, kind: CompletionItemKind.Field, detail: this.name(ty), ...(doc ? { doc } : {}) });
    }
  }

  // ------------------------------------------------------------ values

  /** The expression the placeholder stands in. */
  private exprNode(): Node | undefined {
    let n: Node | null | undefined = this.c.node;
    let best: Node | undefined;
    for (; n; n = n.parent) {
      if (n.type === 'ref_path' || n.type === 'function_call') best = n;
      else if (n.type !== 'identifier' && n.type !== 'type_identifier' && n.type !== 'hierarchical_id' && !n.type.endsWith('_path_elem')) break;
    }
    return best;
  }

  private expected(): Ty | undefined {
    const n = this.exprNode();
    return n ? this.t.expectedType(this.c.file, n) : undefined;
  }

  /** The call argument the placeholder is, and its parameter. */
  private argumentParam(): CallParam | undefined {
    const n = this.exprNode();
    const list = n?.parent;
    const call = list?.parent;
    if (!n || !list || !call || call.childForFieldName('arguments')?.id !== list.id) return undefined;
    const target = this.t.callTarget(this.c.file, call);
    if (!target) return undefined;
    const i = list.namedChildren.filter((x) => x && !x.type.includes('comment')).findIndex((x) => x!.id === n.id);
    return i >= 0 ? target.params[Math.min(i, target.params.length - 1)] : undefined;
  }

  /** The declaration the expected type comes from (`m` in `m == _`, `m = _`, `m in [_]`), for its domain. */
  private targetDecl(): DeclSym | undefined {
    if (this.target) return this.target;
    const n = this.exprNode();
    if (!n) return undefined;
    let p = n.parent;
    while (p && p.type === 'paren_expression') p = p.parent;
    if (!p) return undefined;
    let other: Node | null = null;
    if (p.type === 'binary_expression') other = p.childForFieldName('left')?.id === n.id ? p.childForFieldName('right') : p.childForFieldName('left');
    else if (/assignment/.test(p.type)) other = p.childForFieldName('target') ?? p.childForFieldName('left') ?? p.namedChildren[0] ?? null;
    else if (p.type === 'open_range_value' || p.type === 'open_range_list') {
      for (let q: Node | null = p; q; q = q.parent) {
        if (q.type === 'in_expression') {
          other = q.childForFieldName('left') ?? q.namedChildren[0] ?? null;
          break;
        }
      }
    }
    if (!other || other.type !== 'ref_path') return this.argumentParam()?.sym;
    const row = this.rowOf(other);
    return row >= 0 ? this.r.resolveRef(this.c.file, row).find(isDecl) : undefined;
  }

  /**
   * The values the target's doc comment suggests, before everything else: its
   * `@default`, then the bounds of its `@range` (inside an open bound: `[0..32)`
   * gives 0 and 31) and its `@min` and `@max`.
   */
  private hintValues(): void {
    const sym = this.targetDecl();
    const table = sym && this.e.docTable(sym.file);
    const h = sym && table ? hintsOf(table, this.e.index.file(sym.file)!.summary, sym.row) : undefined;
    if (!sym || !h) return;
    const name = this.r.decl(sym).name;
    const add = (text: string | undefined, what: string) => {
      if (text) this.add({ label: text, rank: RANK.hint, kind: CompletionItemKind.Value, detail: what, doc: `Suggested by the doc comment of '${name}'.` });
    };
    const inside = (bound: string | undefined, open: boolean | undefined, step: bigint): string | undefined => {
      if (bound === undefined || !open) return bound;
      const v = hintNumber(bound);
      return v === undefined ? undefined : String(v + step);
    };
    add(h.default?.text, '@default');
    if (h.range) {
      add(inside(h.range.lo, h.range.loOpen, 1n), `@range ${h.range.text} low bound`);
      add(inside(h.range.hi, h.range.hiOpen, -1n), `@range ${h.range.text} high bound`);
    }
    add(h.min?.text, '@min');
    add(h.max?.text, '@max');
  }

  /** The reference row of the last element of a `ref_path`. */
  private rowOf(path: Node): number {
    const refs = this.c.summary.refs;
    let row = -1;
    for (let i = 0; i < refs.length; i++) {
      const st = refs.start[i]!;
      if (st >= path.startIndex && refs.end[i]! <= path.endIndex) row = i;
      else if (st > path.endIndex) break;
    }
    return row;
  }

  private values(statement = false, given?: Ty, givenTarget?: DeclSym): void {
    if (givenTarget) this.target = givenTarget;
    // A template argument is a constant expression: constants and enum items only.
    const constantsOnly = givenTarget !== undefined;
    const expected = given ?? (statement ? undefined : this.expected());
    const param = statement ? undefined : this.argumentParam();
    const assignableOnly = param?.dir === 'output' || param?.dir === 'inout';
    const exp = expected && expected.k !== 'unknown' ? expected : undefined;
    const target = deref(exp ?? { k: 'unknown' });
    // Enum items of the expected enum, narrowed by the target's domain.
    if (target.k === 'enum' && !assignableOnly) {
      const allowed = this.domainItems(target.decl);
      for (const [name, syms] of this.r.typeMembers(target.decl, this.from)) {
        const s = syms[0]!;
        if (!isDecl(s) || this.r.decl(s).kind !== 'enumItem' || (allowed && !allowed.has(name))) continue;
        this.add(this.declCandidate(name, s, this.r.decl(s), RANK.item));
      }
    }
    if (!statement && !assignableOnly) this.hintValues();
    const visible = this.r.visibleNames(this.from);
    for (const [name, syms] of visible) {
      const s = syms[0]!;
      if (isPackage(s)) {
        if (!exp && !assignableOnly) this.add({ label: name, rank: RANK.type, kind: CompletionItemKind.Module, detail: `package ${s.pkg}` });
        continue;
      }
      if (isDecl(s)) {
        const d = this.r.decl(s);
        if (TYPE_KINDS.has(d.kind)) {
          if (!exp && !assignableOnly) this.add(this.declCandidate(name, s, d, RANK.type));
          continue;
        }
        if (assignableOnly && (!ASSIGNABLE_KINDS.has(d.kind) || d.mods & Mod.CONST)) continue;
        if (constantsOnly && d.kind !== 'constField' && !(d.mods & Mod.CONST)) continue;
        // Not the variable whose initializer is being written (`cfg_s c = _`).
        if (s.file === this.c.file && d.nameStart < this.c.start && this.c.start <= d.end && (d.kind === 'variable' || d.kind === 'field')) continue;
        if (d.kind === 'function' && assignableOnly) continue;
      } else if (assignableOnly || constantsOnly) continue;
      const cand = this.valueCandidate(name, s, exp, false, statement);
      if (cand) this.add(cand);
    }
    if (exp && !assignableOnly) {
      if (target.k === 'bool') for (const k of ['true', 'false']) this.add({ label: k, rank: RANK.item, kind: CompletionItemKind.Keyword });
      if (target.k === 'ref' || target.k === 'chandle' || exp.k === 'ref') this.add({ label: 'null', rank: RANK.keywordFit, kind: CompletionItemKind.Keyword });
      if (target.k === 'user' && !constantsOnly) this.aggregateSnippet(target.decl);
      if (!constantsOnly) this.paths(visible, exp);
    }
    if (!assignableOnly && !constantsOnly) this.selfWords();
  }

  /** `this` inside a type, `super` inside a type with a supertype. */
  private selfWords(): void {
    const t = this.r.enclosingType(this.c.file, this.from.scope);
    if (!t) return;
    this.add({ label: 'this', rank: RANK.keyword, kind: CompletionItemKind.Keyword, detail: this.r.decl(t.type).name });
    if (this.r.supertypes(t.type).length) this.add({ label: 'super', rank: RANK.keyword, kind: CompletionItemKind.Keyword });
  }

  /** The enum items a target's domain allows (`rand e_e in [A, C..E] f`), or undefined for all. */
  private domainItems(e: DeclSym): Set<string> | undefined {
    const target = this.targetDecl();
    if (!target) return undefined;
    const t = this.r.declaredType(target);
    const domain = t && (t.k === 'named' || t.k === 'int' || t.k === 'bit') ? t.domain : undefined;
    if (!domain?.length) return undefined;
    const items: string[] = [];
    for (const [name, syms] of this.r.typeMembers(e, this.from)) if (syms.some((s) => isDecl(s) && this.r.decl(s).kind === 'enumItem')) items.push(name);
    const bare = (v: { text: string } | undefined) => v?.text.split('::').pop()?.trim();
    const out = new Set<string>();
    for (const rv of domain) {
      const lo = bare(rv.low);
      const hi = bare(rv.high);
      if (!rv.range) {
        if (lo) out.add(lo);
        continue;
      }
      const a = lo ? items.indexOf(lo) : 0;
      const b = hi ? items.indexOf(hi) : items.length - 1;
      if (a < 0 || b < 0) continue;
      for (let i = a; i <= b; i++) out.add(items[i]!);
    }
    return out.size ? out : undefined;
  }

  /** `{.a = _, .b = _}` for a struct expected here. */
  private aggregateSnippet(type: DeclSym): void {
    const fields: string[] = [];
    for (const [name, syms] of this.r.typeMembers(type, this.from)) {
      const s = syms[0]!;
      if (!isDecl(s)) continue;
      const d = this.r.decl(s);
      if (d.kind === 'field' && !(d.mods & (Mod.STATIC | Mod.CONST))) fields.push(name);
    }
    if (!fields.length) return;
    const tname = this.r.decl(type).name;
    this.add({
      label: `{.${fields.join(', .')}}`,
      rank: RANK.converts,
      kind: CompletionItemKind.Snippet,
      detail: `${tname} literal`,
      insert: `{${fields.map((f, i) => `.${literal(f)} = \${${i + 1}}`).join(', ')}}`,
      snippet: true,
      filter: this.c.prefix || '{',
    });
  }

  /** Fields reachable through the values in scope whose type fits, as `a.b` paths. */
  private paths(visible: Map<string, Sym[]>, expected: Ty): void {
    let count = 0;
    const walk = (path: string, type: DeclSym, depth: number, seen: Set<string>) => {
      if (depth > PATH_DEPTH || count >= MAX_PATHS) return;
      for (const [name, syms] of this.r.typeMembers(type, { ...this.from })) {
        if (count >= MAX_PATHS) return;
        const s = syms[0]!;
        if (isBuiltin(s) && s.builtin !== 'comp') continue;
        if (isDecl(s) && !VALUE_KINDS.has(this.r.decl(s).kind)) continue;
        if (isDecl(s) && this.r.decl(s).kind === 'label') continue;
        const ty = this.t.tyOfSym(s);
        const full = `${path}.${name}`;
        const rank = this.rankOf(ty, expected);
        if (rank !== undefined && rank <= RANK.narrows && ty.k !== 'unknown') {
          count++;
          const doc = isDecl(s) ? this.e.brief(s) : undefined;
          this.add({ label: full, rank: RANK.path + depth / 10, kind: CompletionItemKind.Field, detail: this.name(ty), filter: full, ...(doc ? { doc } : {}) });
        }
        const d = deref(ty);
        const pool = isDecl(s) && this.r.decl(s).kind === 'pool';
        if (d.k === 'user' && !pool && !seen.has(symKey(d.decl))) walk(full, d.decl, depth + 1, new Set([...seen, symKey(d.decl)]));
      }
    };
    for (const [name, syms] of visible) {
      const s = syms[0]!;
      if (isPackage(s)) continue;
      if (isDecl(s) && !VALUE_KINDS.has(this.r.decl(s).kind)) continue;
      if (isBuiltin(s) && s.builtin !== 'comp') continue;
      if (isDecl(s) && this.r.decl(s).kind === 'pool') continue; // a pool's objects are not fields of it
      const d = deref(this.t.tyOfSym(s));
      if (d.k === 'user') walk(name, d.decl, 1, new Set([symKey(d.decl)]));
    }
  }

  // ------------------------------------------------------------ candidates

  /** How well a value of type `t` fits `expected`: a rank, or undefined when it does not convert. */
  private rankOf(t: Ty, expected: Ty | undefined): number | undefined {
    if (!expected || expected.k === 'unknown') return RANK.neutral;
    if (t.k === 'unknown') return RANK.unknown;
    if (t.k === 'void') return undefined;
    const c = conversion(expected, t, (a, b) => this.t.isSubtype(a, b));
    if (c === 'ok') return sameType(deref(expected), deref(t)) ? RANK.exact : RANK.converts;
    if (c === 'narrowing') return RANK.narrows;
    return undefined;
  }

  private valueCandidate(name: string, s: Sym, expected: Ty | undefined, member: boolean, statement = false): Candidate | undefined {
    if (isBuiltin(s)) {
      const ty = this.t.tyOfSym(s);
      const rank = this.rankOf(ty, expected);
      return rank === undefined ? undefined : { label: name, rank, kind: CompletionItemKind.Property, detail: this.name(ty) };
    }
    if (!isDecl(s)) return undefined;
    const d = this.r.decl(s);
    if (d.kind === 'function') {
      // A solve function cannot be called from a target exec, nor a target function from a solve exec (20.2.1.3).
      const platform = this.execPlatform();
      if ((platform === 'target' && d.mods & Mod.SOLVE) || (platform === 'solve' && d.mods & Mod.TARGET)) return undefined;
      const target = this.t.functionTarget(s);
      const returns = target?.returns ?? this.t.tyOfSym(s);
      if (returns.k === 'void' && expected && !statement) return undefined;
      // Where a bool is expected, true, false and bool values are offered, not calls (a file test is not a flag).
      if (!statement && expected && deref(expected).k === 'bool') return undefined;
      const rank = returns.k === 'void' ? RANK.neutral : this.rankOf(returns, expected);
      if (rank === undefined) return undefined;
      const params = target?.params ?? [];
      const required = params.filter((p) => !p.default);
      // A call that is a whole statement ends with ';' (unless one is already there).
      const semi = statement && !/^\s*;/.test(this.c.original.slice(this.c.end)) ? ';' : '';
      const insert = this.callFollows() ? undefined : `${literal(name)}(${required.map((p, i) => `\${${i + 1}:${literal(p.name)}}`).join(', ')})${semi}$0`;
      return {
        label: name,
        rank,
        kind: member ? CompletionItemKind.Method : CompletionItemKind.Function,
        detail: `${name}(${target ? paramsText(this.e, target).join(', ') : ''}): ${this.name(returns)}`,
        ...(this.e.brief(s) ? { doc: this.e.brief(s) } : {}),
        ...(insert ? { insert, snippet: true } : {}),
        sym: s,
      };
    }
    if (!VALUE_KINDS.has(d.kind) && d.kind !== 'enumItem') return undefined;
    if (d.kind === 'enumItem' && !member) return undefined;
    const ty = this.t.tyOfSym(s);
    const rank = this.rankOf(ty, expected);
    if (rank === undefined) return undefined;
    return this.declCandidate(name, s, d, this.randFirst && statement && d.mods & Mod.RAND ? RANK.exact : rank, ty);
  }

  private declCandidate(name: string, s: DeclSym, d: Decl, rank: number, ty?: Ty): Candidate {
    let detail: string | undefined;
    if (TYPE_KINDS.has(d.kind)) detail = d.kind;
    else {
      const t = ty ?? this.t.tyOfSym(s);
      detail = t.k === 'unknown' ? undefined : this.name(t);
      if (d.value && (d.kind === 'constField' || d.kind === 'enumItem' || d.mods & Mod.CONST)) detail = `${detail ?? ''} = ${d.value.text}`.trim();
    }
    const kind = d.kind === 'field' && d.mods & Mod.CONST ? CompletionItemKind.Constant : KIND_OF[d.kind] ?? CompletionItemKind.Variable;
    const doc = this.e.brief(s);
    return { label: name, rank, kind, ...(detail ? { detail } : {}), ...(doc ? { doc } : {}), sym: s };
  }

  /** Whether `(` already follows the word, so a call needs no parentheses inserted. */
  private callFollows(): boolean {
    const rest = this.c.original.slice(this.c.end);
    return /^\s*\(/.test(rest);
  }

  private name(t: Ty): string {
    return typeName(t, (d) => this.r.decl(d).name);
  }

  private add(c: Candidate): void {
    const old = this.out.get(c.label);
    if (old && old.rank <= c.rank) return;
    (c as Candidate & { order: number }).order = old ? (old as Candidate & { order: number }).order : this.order++;
    this.out.set(c.label, c);
  }

  private items(): CompletionItem[] {
    const prefix = this.c.prefix.toLowerCase();
    const list = [...this.out.values()] as (Candidate & { order: number })[];
    return list
      .filter((c) => !prefix || (c.filter ?? c.label).toLowerCase().includes(prefix) || subsequence(prefix, (c.filter ?? c.label).toLowerCase()))
      .sort((a, b) => a.rank - b.rank || a.order - b.order)
      .map((c, i) => ({
        label: c.label,
        kind: c.kind,
        ...(c.detail ? { detail: c.detail } : {}),
        ...(c.doc ? { documentation: { kind: 'markdown' as const, value: c.doc } } : {}),
        sortText: String(i).padStart(5, '0'),
        ...(c.filter ? { filterText: c.filter } : {}),
        ...(c.insert ? { insertText: c.insert, insertTextFormat: c.snippet ? InsertTextFormat.Snippet : InsertTextFormat.PlainText } : {}),
        ...(c.sym ? { data: { file: c.sym.file, row: c.sym.row } } : {}),
        replace: { start: this.c.start, end: this.c.end },
      }));
  }
}

/** A name as snippet text: an escaped identifier may hold `$`, `}` and `\`. */
const literal = (name: string): string => name.replace(/[\\$}]/g, '\\$&');

function subsequence(needle: string, hay: string): boolean {
  let i = 0;
  for (const ch of hay) if (ch === needle[i]) i++;
  return i === needle.length;
}

