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
 * The PSS walker: one file's Tree-sitter tree in, that file's summary out.
 * No cross-file lookups; names are recorded as written and resolved later.
 */

import { SummaryBuilder } from './builder';
import { conditionTree, foldConst, unquote } from './expressions';
import { collectDiagnostics } from './diagnostics';
import { interfaceHash } from './interfaceHash';
import type { Node, Tree } from './parser';
import {
  Decl, DeclKind, FileSummary, Mod, PathElem, RangeValue, RefFlag, Role, ScopeKind, TemplateArg, TypeRef, Value,
} from './summary';

const VALUE_TEXT_MAX = 200;

/** Expression node types; anything else is visited as a statement or container. */
const EXPRESSIONS = new Set([
  'based_number', 'binary_expression', 'bool_literal', 'cast_expression', 'compile_has_expr', 'conditional_expression',
  'empty_aggregate_literal', 'floating_point_number', 'in_expression', 'integer_number', 'map_literal', 'null_ref',
  'paren_expression', 'ref_path', 'string_literal', 'struct_literal', 'unary_expression', 'value_list_literal',
  'hierarchical_id', 'static_ref_path', 'function_call', 'open_range_list', 'open_range_value', 'map_literal_item',
  'slice', 'array_slice', 'struct_literal_item', 'domain_open_range_list', 'domain_open_range_value',
  'function_parameter_list',
]);

/** Expression nodes with no references of their own: their operands are pushed on the walk stack. */
const OPERATORS = new Set(['binary_expression', 'unary_expression', 'paren_expression', 'conditional_expression']);

/**
 * The elements of a type name, or of the `a::b::` before a reference (nothing else in either is one).
 * Not `childrenForFieldName('scope')`, whose time grows with the square of their number.
 */
const scopeElems = (n: Node): Node[] => n.namedChildren.filter((c) => c.type === 'type_identifier_elem');

const TRAILING_DOC = /^(\/\/[/!]<|\/\*[*!]<)/;

const ACCESS: Record<string, number> = { public: Mod.PUBLIC, protected: Mod.PROTECTED, private: Mod.PRIVATE };

interface ChainPart {
  name: Node;
  ns: boolean;
  /** Nodes walked as reads after the chain's rows (arguments, indices, template arguments). */
  after: (Node | null)[];
  call?: boolean;
  indexed?: boolean;
}

/** Summarizes one file. Never throws on any tree; malformed parts become diagnostics. */
/** Builds the summary of one file. */
export function summarize(tree: Tree, text: string): FileSummary {
  const w = new Walker(text);
  try {
    w.run(tree.rootNode);
  } catch (e) {
    w.b.diagnostics.push({ start: 0, end: 0, severity: 2, code: 'internal', message: `The language server could not read this file: ${(e as Error).message}` });
  }
  collectDiagnostics(tree.rootNode, text, w.b.diagnostics);
  return w.b.finish(lineStarts(text), interfaceHash(w.b));
}

export function lineStarts(text: string): Uint32Array {
  const starts = [0];
  if (text.indexOf('\r') < 0) {
    // The common case: indexOf runs natively.
    for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
    return Uint32Array.from(starts);
  }
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 10) starts.push(i + 1);
    else if (c === 13 && text.charCodeAt(i + 1) !== 10) starts.push(i + 1);
  }
  return Uint32Array.from(starts);
}

class Walker {
  readonly b = new SummaryBuilder();
  private scope = -1;
  private cond = -1;
  private branch = true;
  /** Inside a function, exec or constraint body: declarations are not visible to other files. */
  private inBody = false;
  /** RefFlag bits added to every reference (TEMPLATE, CONSTRAINT). */
  private flags = 0;
  /** Access set by the last `public:`/`private:`/`protected:` in the current body. */
  private access = 0;
  private iface = 0;
  /** A label declaration that the next block scope belongs to. */
  /** Depth of ERROR nodes around the current node. */
  private inError = 0;
  /** A label waiting for the scope of the statement it labels (matched by node id). */
  private pendingOwner: { decl: number; node: number } | null = null;

  constructor(private readonly text: string) {}

  run(root: Node): void {
    this.scope = this.b.addScope({ kind: 'file', parent: -1, start: 0, end: this.text.length, decl: -1, pkg: '', cond: -1, branch: true });
    if (root.isError) this.inError++;
    this.visitChildren(root);
  }

  // ---------------------------------------------------------------- helpers

  private slice(n: Node): string {
    return this.text.slice(n.startIndex, n.endIndex);
  }

  private inScope(kind: ScopeKind, node: Node, decl: number, body: () => void, opts: { pkg?: string; detail?: string; inBody?: boolean } = {}): number {
    const parent = this.scope;
    const owner = decl >= 0 ? decl : this.takeOwner(node);
    const id = this.b.addScope({
      kind,
      parent,
      start: node.startIndex,
      end: node.endIndex,
      decl: owner,
      pkg: opts.pkg ?? this.b.scopes[parent]!.pkg,
      cond: this.cond,
      branch: this.branch,
      ...(opts.detail ? { detail: opts.detail } : {}),
    });
    if (owner >= 0) this.b.decls[owner]!.body = id;
    const saved = { inBody: this.inBody, access: this.access };
    this.scope = id;
    this.access = 0;
    if (opts.inBody) this.inBody = true;
    try {
      body();
    } finally {
      this.scope = parent;
      this.inBody = saved.inBody;
      this.access = saved.access;
    }
    return id;
  }

  private takeOwner(node: Node): number {
    const p = this.pendingOwner;
    if (!p || p.node !== node.id) return -1;
    this.pendingOwner = null;
    return p.decl;
  }

  /** Visits `body`, giving its scope (if it opens one) to the label `decl`. */
  private visitLabelled(decl: number, body: Node): void {
    const saved = this.pendingOwner;
    this.pendingOwner = decl >= 0 ? { decl, node: body.id } : null;
    try {
      this.visit(body);
    } finally {
      this.pendingOwner = saved;
    }
  }

  private decl(kind: DeclKind, nameNode: Node | null, stmt: Node, extra: Partial<Decl> = {}): number {
    const name = nameNode ? this.slice(nameNode) : '';
    return this.b.addDecl({
      kind,
      name,
      nameStart: nameNode ? nameNode.startIndex : stmt.startIndex,
      nameEnd: nameNode ? nameNode.endIndex : stmt.startIndex,
      start: stmt.startIndex,
      end: stmt.endIndex,
      scope: this.scope,
      body: -1,
      iface: extra.iface !== undefined ? extra.iface : this.inBody || this.inError ? -1 : this.iface++,
      mods: 0,
      cond: this.cond,
      branch: this.branch,
      ...extra,
    });
  }

  private withFlags(flags: number, body: () => void): void {
    const saved = this.flags;
    this.flags |= flags;
    try {
      body();
    } finally {
      this.flags = saved;
    }
  }

  private assign(row: number, op: string, value: Value | undefined): void {
    if (row >= 0) this.b.assignments.push({ ref: row, op, ...(value ? { value } : {}), scope: this.scope });
  }

  /** Records the references in `n` and returns it as a value. */
  private value(n: Node | null): Value | undefined {
    if (!n) return undefined;
    this.expr(n);
    // A MISSING value (`x = ;`) has no text: there is no value to record.
    return n.isMissing || n.startIndex === n.endIndex ? undefined : this.snapshot(n);
  }

  /** `n` as a value (text, offsets, folded constant), without recording references. */
  private snapshot(n: Node): Value {
    const raw = this.slice(n);
    const v: Value = { start: n.startIndex, end: n.endIndex, text: raw.length > VALUE_TEXT_MAX ? raw.slice(0, VALUE_TEXT_MAX) : raw };
    if (raw.length > VALUE_TEXT_MAX) v.truncated = true;
    const c = foldConst(n, this.text);
    if (c !== undefined) v.const = c;
    return v;
  }

  private dims(n: Node): Value[] | undefined {
    const dims = n.namedChildren.filter((c) => c.type === 'array_dim').map((d) => this.value(d.childForFieldName('size'))!);
    return dims.length ? dims.filter(Boolean) : undefined;
  }

  private ranges(n: Node | null): RangeValue[] | undefined {
    if (!n) return undefined;
    return n.namedChildren
      .filter((c) => c.type !== 'comment')
      .map((r) => {
        const low = this.value(r.childForFieldName('low'));
        const high = this.value(r.childForFieldName('high'));
        const range = r.children.some((c) => c.type === '..');
        return { ...(low ? { low } : {}), ...(high ? { high } : {}), range };
      });
  }

  private mods(n: Node, field = 'modifier'): number {
    let m = 0;
    for (const c of n.childrenForFieldName(field)) {
      switch (c.type) {
        case 'abstract': m |= Mod.ABSTRACT; break;
        case 'pure': m |= Mod.PURE; break;
        case 'static': m |= Mod.STATIC; break;
        case 'const': m |= Mod.CONST; break;
        case 'dynamic': m |= Mod.DYNAMIC; break;
      }
    }
    const platform = n.childForFieldName('platform');
    if (platform) m |= this.slice(platform) === 'target' ? Mod.TARGET : Mod.SOLVE;
    return m;
  }

  // ---------------------------------------------------------------- types

  typeOf(n: Node | null, role: Role = Role.TYPE): TypeRef | undefined {
    if (!n) return undefined;
    switch (n.type) {
      case 'integer_type': {
        const kind = n.childForFieldName('kind')?.type === 'bit' ? 'bit' : 'int';
        const width = this.value(n.childForFieldName('width'));
        const domain = this.ranges(n.childForFieldName('domain'));
        return { k: kind, ...(width ? { width } : {}), ...(domain ? { domain } : {}) };
      }
      case 'string_type': {
        const domain = n.childrenForFieldName('domain').map((s) => unquote(this.slice(s.namedChild(0) ?? s)));
        return domain.length ? { k: 'string', domain } : { k: 'string' };
      }
      case 'bool_type': return { k: 'bool' };
      case 'chandle_type': return { k: 'chandle' };
      case 'void_type': return { k: 'void' };
      case 'float_type': return { k: this.slice(n) === 'float32' ? 'float32' : 'float64' };
      case 'collection_type': {
        const kind = (n.childForFieldName('kind')?.type ?? 'array') as 'array' | 'list' | 'map' | 'set';
        const key = this.typeOf(n.childForFieldName('key'));
        const element = this.typeOf(n.childForFieldName('element')) ?? { k: 'category', text: '?' };
        const size = this.value(n.childForFieldName('size'));
        return { k: 'collection', kind, element, ...(key ? { key } : {}), ...(size ? { size } : {}) };
      }
      case 'reference_type': {
        const target = this.typeOf(n.childForFieldName('type'), role);
        return target ? { k: 'ref', target } : undefined;
      }
      case 'enum_type': {
        const t = this.typeOf(n.childForFieldName('type'), role);
        const domain = this.ranges(n.childForFieldName('domain'));
        return t && t.k === 'named' && domain ? { ...t, domain } : t;
      }
      case 'type_identifier':
        return this.namedType(n, role);
      case 'type_category':
      case 'ref_type_category':
        return { k: 'category', text: this.slice(n).replace(/\s+/g, ' ') };
    }
    return undefined;
  }

  private templateArgs(list: Node | null): TemplateArg[] | undefined {
    if (!list) return undefined;
    const args: TemplateArg[] = [];
    for (const a of list.namedChildren) {
      if (a.type === 'comment') continue;
      if (EXPRESSIONS.has(a.type)) args.push({ value: this.value(a)! });
      else {
        const t = this.typeOf(a);
        if (t) args.push({ type: t });
      }
    }
    return args;
  }

  private namedType(n: Node, role: Role): TypeRef {
    const global = !!n.childForFieldName('global');
    const elems = scopeElems(n).filter((e) => !e.isMissing && e.startIndex < e.endIndex);
    const path: PathElem[] = [];
    let head = -1;
    const lists: (Node | null)[] = [];
    elems.forEach((e, i) => {
      const id = e.childForFieldName('name') ?? e;
      const last = i === elems.length - 1;
      const flags = this.flags | (last ? 0 : RefFlag.NS) | (i === 0 && global ? RefFlag.GLOBAL : 0);
      const row = this.b.addRef(this.slice(id), id.startIndex, id.endIndex, this.scope, last ? role : Role.STEP, flags, head);
      if (head < 0) head = row;
      path.push({ name: this.slice(id), start: id.startIndex, end: id.endIndex });
      lists.push(e.childForFieldName('arguments'));
    });
    lists.forEach((l, i) => {
      const args = this.templateArgs(l);
      if (args) path[i]!.args = args;
    });
    return { k: 'named', global, path, start: n.startIndex, end: n.endIndex };
  }

  // ---------------------------------------------------------------- expressions and references

  /** Adds one chain of references; returns the row of its last element. */
  private chain(all: ChainPart[], role: Role, first: number): number {
    let head = -1;
    let row = -1;
    // A MISSING name (zero width) ends the chain: what follows cannot be resolved through it.
    const cut = all.findIndex((p) => p.name.isMissing || p.name.startIndex === p.name.endIndex);
    const parts = cut < 0 ? all : all.slice(0, cut);
    parts.forEach((p, i) => {
      const last = i === parts.length - 1;
      const name = p.name.type === 'this' ? 'this' : this.slice(p.name);
      let flags = this.flags | (p.ns ? RefFlag.NS : 0) | (i === 0 ? first : 0);
      if (p.name.type === 'this') flags |= RefFlag.THIS;
      if (p.call) flags |= RefFlag.CALLED;
      if (p.indexed) flags |= RefFlag.INDEXED;
      const r = last ? (p.call ? Role.CALL : role) : Role.STEP;
      row = this.b.addRef(name, p.name.startIndex, p.name.endIndex, this.scope, r, flags, head);
      if (head < 0) head = row;
    });
    for (const p of all) for (const a of p.after) if (a) this.expr(a);
    return row;
  }

  private scopeParts(n: Node): ChainPart[] {
    return scopeElems(n).map((e) => ({ name: e.childForFieldName('name') ?? e, ns: true, after: [e.childForFieldName('arguments')] }));
  }

  private memberParts(elems: Node[]): ChainPart[] {
    return elems
      .filter((e) => e.type === 'member_path_elem')
      .map((e) => {
        const args = e.childForFieldName('arguments');
        const index = e.childrenForFieldName('index').filter((i) => i.isNamed);
        return { name: e.childForFieldName('name') ?? e, ns: false, after: [args, ...index], call: !!args, indexed: index.length > 0 };
      });
  }

  private refPath(n: Node, role: Role): number {
    const object = n.childForFieldName('object');
    if (object) this.expr(object);
    const path = n.childForFieldName('path');
    const parts = [...this.scopeParts(n), ...this.memberParts(path ? path.namedChildren : [])];
    const first = (n.childForFieldName('global') ? RefFlag.GLOBAL : 0) | (n.childForFieldName('super') ? RefFlag.SUPER : 0);
    const row = parts.length ? this.chain(parts, role, first) : -1;
    const slice = n.childForFieldName('slice');
    if (slice) this.expr(slice);
    return row;
  }

  private hierarchical(n: Node | null, role: Role): number {
    if (!n) return -1;
    const parts = this.memberParts(n.namedChildren);
    return parts.length ? this.chain(parts, role, 0) : -1;
  }

  private functionCall(n: Node): number {
    const fn = n.childForFieldName('function');
    const parts = [...this.scopeParts(n), ...this.memberParts(n.childrenForFieldName('object'))];
    if (fn) parts.push({ name: fn, ns: false, after: [n.childForFieldName('arguments')], call: true });
    const first = (n.childForFieldName('global') ? RefFlag.GLOBAL : 0) | (n.childForFieldName('super') ? RefFlag.SUPER : 0);
    return parts.length ? this.chain(parts, Role.CALL, first) : -1;
  }

  private single(id: Node | null, role: Role): number {
    if (!id || id.isMissing || id.startIndex === id.endIndex) return -1;
    return this.b.addRef(this.slice(id), id.startIndex, id.endIndex, this.scope, role, this.flags, -1);
  }

  /**
   * Records the references inside an expression. Operators are walked with an
   * explicit stack, so a very long expression (`a + a + ... + a`) cannot
   * overflow the call stack.
   */
  expr(root: Node | null, role: Role = Role.READ): void {
    if (!root) return;
    const stack: Node[] = [root];
    while (stack.length) {
      const n = stack.pop()!;
      if (n.isError) continue;
      if (n !== root && OPERATORS.has(n.type)) {
        for (const c of [...n.namedChildren].reverse()) stack.push(c);
        continue;
      }
      this.exprNode(n, n === root ? role : Role.READ, stack);
    }
  }

  private exprNode(n: Node, role: Role, stack: Node[]): void {
    switch (n.type) {
      case 'ref_path': this.refPath(n, role); return;
      case 'hierarchical_id': this.hierarchical(n, role); return;
      case 'function_call': this.functionCall(n); return;
      case 'static_ref_path': {
        const parts = [...this.scopeParts(n), ...this.memberParts([n.childForFieldName('member')].filter((x): x is Node => !!x))];
        if (parts.length) this.chain(parts, role, n.childForFieldName('global') ? RefFlag.GLOBAL : 0);
        return;
      }
      case 'cast_expression':
        this.typeOf(n.childForFieldName('type'));
        this.expr(n.childForFieldName('value'));
        return;
      case 'struct_literal_item': {
        const row = this.single(n.childForFieldName('name'), Role.INIT_FIELD);
        const value = this.value(n.childForFieldName('value'));
        this.assign(row, 'init', value);
        return;
      }
      case 'string_literal': {
        const t = n.namedChild(0);
        if (t?.type === 'triple_quoted_string') this.withFlags(RefFlag.TEMPLATE, () => this.template(t));
        return;
      }
      case 'type_identifier':
        this.namedType(n, Role.TYPE);
        return;
      case 'integer_number': case 'based_number': case 'floating_point_number': case 'bool_literal':
      case 'null_ref': case 'empty_aggregate_literal': case 'comment':
        return;
    }
    for (const c of [...n.namedChildren].reverse()) stack.push(c);
  }

  /** The structured parts of a `"""` string (§4.7.1). */
  private template(n: Node): void {
    for (const c of n.namedChildren) {
      switch (c.type) {
        case 'mustache_expression': this.expr(c.childForFieldName('expression')); break;
        case 'template_if': case 'template_else_if': case 'template_else':
          this.expr(c.childForFieldName('condition'));
          this.template(c);
          break;
        case 'template_foreach':
          this.expr(c.childForFieldName('collection'));
          this.inScope('foreach', c, -1, () => {
            this.iterators(c);
            this.template(c);
          });
          break;
        case 'template_repeat':
          this.expr(c.childForFieldName('count'));
          this.inScope('repeat', c, -1, () => {
            this.index(c);
            this.template(c);
          });
          break;
        case 'template_variable_declaration': {
          const d = c.childForFieldName('declaration');
          if (d) this.data('variable', c, d, 0);
          break;
        }
        case 'template_variable_assignment': {
          const row = this.single(c.childForFieldName('left'), Role.WRITE);
          const value = this.value(c.childForFieldName('right'));
          this.assign(row, '=', value);
          break;
        }
      }
    }
  }

  // ---------------------------------------------------------------- statements and declarations

  private visit(n: Node): void {
    if (n.isError) {
      // What tree-sitter could not place: declarations found here are kept for
      // this file but never exported (their scope is a guess).
      this.inError++;
      try {
        this.visitChildren(n);
      } finally {
        this.inError--;
      }
      return;
    }
    const h = HANDLERS[n.type];
    if (h) h.call(this, n);
    else if (EXPRESSIONS.has(n.type)) this.expr(n);
    else if (n.type !== 'comment') this.visitChildren(n);
  }

  /**
   * Visits the items of a body (or any node), attaching doc comments and
   * annotations to the declarations each item makes.
   */
  visitChildren(n: Node): void {
    const kids = n.namedChildren;
    let run: [number, number] | undefined;
    let annotations: TypeRef[] = [];
    let prev: { from: number; to: number; end: number; start: number } | undefined;
    // The last comment that followed code on its line: comments on the next
    // lines aligned with it continue it, rather than documenting what follows.
    let trailing: { end: number; column: number; docs: Decl[] } | undefined;
    for (const k of kids) {
      if (k.type === 'comment') {
        const raw = this.slice(k);
        if (prev && TRAILING_DOC.test(raw) && !this.text.slice(prev.end, k.startIndex).includes('\n')) {
          const docs: Decl[] = [];
          for (let d = prev.from; d < prev.to; d++) {
            const decl = this.b.decls[d]!;
            if (decl.start === prev.start && !decl.doc) {
              decl.doc = [k.startIndex, k.endIndex];
              docs.push(decl);
            }
          }
          run = undefined;
          trailing = { end: k.endIndex, column: this.column(k.startIndex), docs };
          continue;
        }
        if (!this.startsLine(k.startIndex)) {
          run = undefined;
          trailing = { end: k.endIndex, column: this.column(k.startIndex), docs: [] };
          continue;
        }
        if (trailing && !this.blankBetween(trailing.end, k.startIndex) && this.column(k.startIndex) === trailing.column) {
          for (const d of trailing.docs) d.doc = [d.doc![0], k.endIndex];
          trailing.end = k.endIndex;
          run = undefined;
          continue;
        }
        trailing = undefined;
        if (run && !this.blankBetween(run[1], k.startIndex)) run = [run[0], k.endIndex];
        else run = [k.startIndex, k.endIndex];
        continue;
      }
      trailing = undefined;
      if (k.type === 'annotation_usage') {
        if (run && this.blankBetween(run[1], k.startIndex)) run = undefined;
        const t = this.annotation(k);
        if (t) annotations.push(t);
        continue;
      }
      const doc = run && !this.blankBetween(run[1], k.startIndex) ? run : undefined;
      run = undefined;
      const from = this.b.decls.length;
      this.visitIsolated(k);
      const to = this.b.decls.length;
      for (let d = from; d < to; d++) {
        const decl = this.b.decls[d]!;
        if (decl.start !== k.startIndex) continue;
        if (doc && !decl.doc) decl.doc = doc;
        if (annotations.length) decl.annotations = annotations;
      }
      annotations = [];
      prev = { from, to, end: k.endIndex, start: k.startIndex };
    }
  }

  /**
   * Attaches the doc comments inside a parameter list: a trailing doc comment
   * after a parameter on its line (`int a, ///< doc`, or the block form `/**<`),
   * continued by aligned comments on the next lines, or a comment run on the
   * lines just before a parameter.
   */
  private listDocs(list: Node | null, items: { node: Node; id: number }[]): void {
    if (!list || !items.length) return;
    const byNode = new Map(items.map((i) => [i.node.id, i.id]));
    let prev: { id: number; end: number } | undefined;
    let run: [number, number] | undefined;
    let trailing: { end: number; column: number; decl?: Decl } | undefined;
    for (const k of list.namedChildren) {
      if (k.type === 'comment') {
        if (prev && TRAILING_DOC.test(this.slice(k)) && !this.text.slice(prev.end, k.startIndex).includes('\n')) {
          const d = this.b.decls[prev.id]!;
          const decl = d.doc ? undefined : d;
          if (decl) decl.doc = [k.startIndex, k.endIndex];
          trailing = { end: k.endIndex, column: this.column(k.startIndex), ...(decl ? { decl } : {}) };
          run = undefined;
          prev = undefined;
          continue;
        }
        if (!this.startsLine(k.startIndex)) {
          trailing = { end: k.endIndex, column: this.column(k.startIndex) };
          run = undefined;
          continue;
        }
        if (trailing && !this.blankBetween(trailing.end, k.startIndex) && this.column(k.startIndex) === trailing.column) {
          if (trailing.decl) trailing.decl.doc = [trailing.decl.doc![0], k.endIndex];
          trailing.end = k.endIndex;
          continue;
        }
        trailing = undefined;
        run = run && !this.blankBetween(run[1], k.startIndex) ? [run[0], k.endIndex] : [k.startIndex, k.endIndex];
        continue;
      }
      trailing = undefined;
      const id = byNode.get(k.id);
      if (id === undefined) {
        run = undefined;
        continue;
      }
      const d = this.b.decls[id]!;
      if (run && !this.blankBetween(run[1], k.startIndex) && !d.doc) d.doc = run;
      run = undefined;
      prev = { id, end: k.endIndex };
    }
  }

  /**
   * Visits one item; if the walker fails on it (a bug, or a stack overflow on
   * absurd nesting), the failure becomes an `internal` diagnostic and the rest
   * of the file is still summarized. Scope and flag state is restored by the
   * `finally` blocks of the code that changed it.
   */
  private visitIsolated(k: Node): void {
    const saved = { scope: this.scope, cond: this.cond, branch: this.branch, inBody: this.inBody, flags: this.flags, access: this.access };
    try {
      this.visit(k);
    } catch (e) {
      Object.assign(this, saved);
      this.pendingOwner = null;
      this.b.diagnostics.push({ start: k.startIndex, end: k.endIndex, severity: 2, code: 'internal', message: `The language server could not read this ${k.type.replace(/_/g, ' ')}: ${(e as Error).message}` });
    }
  }

  /** The offset last asked for and its column: a long line is not read again for each comment on it. */
  private lastColumn = { offset: 0, column: 0 };

  /** The UTF-16 column of an offset. */
  private column(offset: number): number {
    const last = this.lastColumn;
    let i = offset;
    while (i > 0 && i !== last.offset && this.text.charCodeAt(i - 1) !== 10 && this.text.charCodeAt(i - 1) !== 13) i--;
    const column = offset - i + (i === last.offset ? last.column : 0);
    this.lastColumn = { offset, column };
    return column;
  }

  private startsLine(offset: number): boolean {
    for (let i = offset - 1; i >= 0; i--) {
      const c = this.text.charCodeAt(i);
      if (c === 10 || c === 13) return true;
      if (c !== 32 && c !== 9) return false;
    }
    return true;
  }

  private blankBetween(from: number, to: number): boolean {
    return /\n[ \t]*\r?\n/.test(this.text.slice(from, to));
  }

  private annotation(n: Node): TypeRef | undefined {
    const t = this.typeOf(n.childForFieldName('type'), Role.ANNOTATION);
    const params = n.childForFieldName('parameters');
    if (params) {
      for (const p of params.namedChildren) {
        if (p.type !== 'annotation_param_item') continue;
        this.single(p.childForFieldName('name'), Role.INIT_FIELD);
        this.value(p.childForFieldName('value'));
      }
    }
    return t;
  }

  private templateParams(list: Node | null): number[] | undefined {
    if (!list) return undefined;
    const ids: number[] = [];
    const items: { node: Node; id: number }[] = [];
    for (const p of list.namedChildren) {
      const name = p.childForFieldName('name');
      const before = ids.length;
      switch (p.type) {
        case 'generic_type_param_decl': {
          const def = this.typeOf(p.childForFieldName('default'));
          ids.push(this.decl('templateParam', name, p, { type: { k: 'category', text: 'type' }, ...(def ? { defaultType: def } : {}) }));
          break;
        }
        case 'category_type_param_decl': {
          const category = p.childForFieldName('category');
          const restriction = this.typeOf(p.childForFieldName('restriction'));
          const def = this.typeOf(p.childForFieldName('default'));
          ids.push(this.decl('templateParam', name, p, {
            type: { k: 'category', text: category ? this.slice(category) : 'type' },
            ...(restriction ? { super: restriction } : {}),
            ...(def ? { defaultType: def } : {}),
          }));
          break;
        }
        case 'value_param_decl': {
          const type = this.typeOf(p.childForFieldName('type'));
          const value = this.value(p.childForFieldName('default'));
          ids.push(this.decl('templateParam', name, p, { ...(type ? { type } : {}), ...(value ? { value } : {}) }));
          break;
        }
      }
      if (ids.length > before) items.push({ node: p, id: ids[before]! });
    }
    this.listDocs(list, items);
    return ids;
  }

  /** A component, action, struct, monitor or annotation declaration. */
  private typeDecl(kind: DeclKind, scopeKind: ScopeKind, n: Node, mods: number, detail?: string): void {
    const id = this.decl(kind, n.childForFieldName('name'), n, { mods, ...(detail ? { detail } : {}) });
    this.inScope(scopeKind, n, id, () => {
      const tparams = this.templateParams(n.childForFieldName('template_parameters'));
      if (tparams) this.b.decls[id]!.tparams = tparams;
      const sup = n.childForFieldName('super');
      const superType = sup ? this.typeOf(sup.namedChildren.find((c) => c.type === 'type_identifier') ?? null, Role.SUPER) : undefined;
      if (superType) this.b.decls[id]!.super = superType;
      const body = n.childForFieldName('body');
      if (body) this.visitChildren(body);
    }, detail ? { detail } : {});
  }

  /** Declarations from a `data_declaration`-shaped node (`type` and `variable*`). */
  private data(kind: DeclKind, stmt: Node, d: Node, mods: number, detail?: string): void {
    const type = this.typeOf(d.childForFieldName('type'));
    for (const v of d.childrenForFieldName('variable')) {
      const dims = this.dims(v);
      const value = this.value(v.childForFieldName('value'));
      this.decl(kind, v.childForFieldName('name'), stmt, {
        mods, ...(type ? { type } : {}), ...(dims ? { dims } : {}), ...(value ? { value } : {}), ...(detail ? { detail } : {}),
      });
    }
  }

  /**
   * Iterator and index variables of a `foreach` (activity, procedural,
   * constraint, template). Their range is the name itself, so the comment
   * above the loop is not taken as their documentation.
   */
  /**
   * `foreach (it : coll[idx])`: the iterator and index are local, untyped, and
   * carry the collection as their value: their types are the collection's
   * element type and its index type (`int`, or a map's key type).
   */
  private iterators(n: Node): void {
    const coll = n.childForFieldName('collection');
    const of = coll ? { value: this.snapshot(coll) } : {};
    const it = n.childForFieldName('iterator');
    if (it) this.decl('iterator', it, it, { iface: -1, ...of });
    const index = n.childForFieldName('index');
    if (index) this.decl('index', index, index, { iface: -1, ...of });
  }

  /** The `int` index of `repeat (i : n)` and `replicate (i : n)`. */
  private index(n: Node): void {
    const index = n.childForFieldName('index');
    if (index) this.decl('index', index, index, { iface: -1, type: { k: 'int' } });
  }

  private params(list: Node | null): { node: Node; name: Node | null; mods: number; type?: TypeRef; value?: Value }[] {
    if (!list) return [];
    const out = [];
    for (const p of list.namedChildren) {
      if (p.type !== 'function_parameter' && p.type !== 'varargs_parameter') continue;
      let mods = p.type === 'varargs_parameter' ? Mod.VARARGS : 0;
      const dir = p.childForFieldName('direction');
      if (dir) {
        const t = this.slice(dir);
        mods |= t === 'input' ? Mod.INPUT : t === 'output' ? Mod.OUTPUT : t === 'inout' ? Mod.INOUT : Mod.CONST;
      }
      const types = p.childrenForFieldName('type');
      const named = types.find((t) => t.isNamed);
      let type: TypeRef | undefined;
      if (named && named.type !== 'type_category' && named.type !== 'ref_type_category') type = this.typeOf(named);
      else if (types.length) type = { k: 'category', text: types.map((t) => this.slice(t)).join(' ') };
      const value = this.value(p.childForFieldName('default'));
      out.push({ node: p, name: p.childForFieldName('name'), mods, ...(type ? { type } : {}), ...(value ? { value } : {}) });
    }
    return out;
  }

  /** A function from its prototype; types and defaults resolve in the enclosing scope. */
  private func(n: Node, proto: Node | null, mods: number, detail: string | undefined, body: (() => void) | undefined): number {
    if (!proto) {
      this.visitChildren(n);
      return -1;
    }
    const type = this.typeOf(proto.childForFieldName('return_type'));
    const list = proto.childForFieldName('parameters');
    const params = this.params(list);
    const id = this.decl('function', proto.childForFieldName('name'), n, { mods, ...(type ? { type } : {}), ...(detail ? { detail } : {}) });
    this.inScope('function', n, id, () => {
      const ids = params.map((p) => this.decl('parameter', p.name, p.node, { mods: p.mods, ...(p.type ? { type: p.type } : {}), ...(p.value ? { value: p.value } : {}) }));
      this.b.decls[id]!.params = ids;
      this.listDocs(list, params.map((p, i) => ({ node: p.node, id: ids[i]! })));
      if (body) {
        this.inBody = true;
        body();
      }
    });
    return id;
  }

  /** The `body*` items of a constraint declaration, as constraints. */
  private constraintBody(n: Node): void {
    this.withFlags(RefFlag.CONSTRAINT, () => {
      const first = n.childForFieldName('body');
      // the body is all that is left from its first item on
      for (const c of n.namedChildren) if (first && c.startIndex >= first.startIndex && c.type !== 'comment') this.visit(c);
    });
  }

  private initializers(list: Node | null): void {
    if (!list) return;
    for (const i of list.namedChildren) {
      if (i.type !== 'action_initializer') continue;
      const row = this.hierarchical(i.childForFieldName('field'), Role.INIT_FIELD);
      const value = this.value(i.childForFieldName('value'));
      this.assign(row, 'init', value);
    }
  }

  private constraints(n: Node): void {
    const items = n.childrenForFieldName('constraints');
    if (items.length) this.withFlags(RefFlag.CONSTRAINT, () => items.forEach((c) => c.isNamed && this.visit(c)));
  }

  /** A block scope; `detail` is the statement (`parallel`, `select`, ...). */
  private block(n: Node, detail?: string): void {
    this.inScope('block', n, -1, () => this.visitChildren(n), detail ? { detail } : {});
  }

  private label(n: Node, field = 'label', extra: Partial<Decl> = {}): number {
    const l = n.childForFieldName(field);
    return l ? this.decl('label', l, n, extra) : -1;
  }

  /** Marks declarations made by a misplaced item and reports it. */
  private misplaced(n: Node): void {
    const inner = n.namedChildren.find((c) => c.type !== 'comment');
    if (inner) {
      this.b.diagnostics.push({ start: inner.startIndex, end: inner.endIndex, severity: 1, code: 'misplaced', message: `${describe(inner.type)} is not allowed here` });
    }
    const from = this.b.decls.length;
    this.visitChildren(n);
    for (let d = from; d < this.b.decls.length; d++) if (this.b.decls[d]!.start === n.startIndex) this.b.decls[d]!.misplaced = true;
  }

  // Handlers are methods so they can use private state; they are dispatched through HANDLERS.

  h_package_declaration(n: Node): void {
    const name = n.childForFieldName('name');
    const path = name ? this.slice(name).replace(/\s+/g, '') : '';
    const parentPkg = this.b.scopes[this.scope]!.pkg;
    const pkg = parentPkg ? `${parentPkg}::${path}` : path;
    const id = this.decl('package', name, n);
    this.b.decls[id]!.name = path;
    this.inScope('package', n, id, () => {
      const body = n.childForFieldName('body');
      if (body) this.visitChildren(body);
    }, { pkg });
  }

  h_component_declaration(n: Node): void {
    this.typeDecl('component', 'component', n, n.childForFieldName('modifier') ? Mod.PURE : 0);
  }

  h_action_declaration(n: Node): void {
    this.typeDecl('action', 'action', n, n.childForFieldName('modifier') ? Mod.ABSTRACT : 0);
  }

  h_monitor_declaration(n: Node): void {
    this.typeDecl('monitor', 'monitor', n, n.childForFieldName('modifier') ? Mod.ABSTRACT : 0);
  }

  h_annotation_declaration(n: Node): void {
    this.typeDecl('annotation', 'annotation', n, 0);
  }

  h_struct_declaration(n: Node): void {
    const k = n.childForFieldName('kind');
    const kind = (k ? this.slice(k) : 'struct') as DeclKind;
    this.typeDecl(['struct', 'buffer', 'stream', 'state', 'resource'].includes(kind) ? kind : 'struct', 'struct', n, 0, k ? this.slice(k) : undefined);
  }

  h_action_forward_declaration(n: Node): void {
    this.decl('actionForward', n.childForFieldName('name'), n);
  }

  h_override_action_declaration(n: Node): void {
    const id = this.decl('overrideAction', n.childForFieldName('name'), n);
    this.inScope('action', n, id, () => {
      const body = n.childForFieldName('body');
      if (body) this.visitChildren(body);
    });
  }

  h_enum_declaration(n: Node): void {
    const base = this.typeOf(n.childForFieldName('base'));
    const id = this.decl('enum', n.childForFieldName('name'), n, base ? { type: base } : {});
    this.inScope('enum', n, id, () => {
      const body = n.childForFieldName('body');
      if (body) this.visitChildren(body);
    });
  }

  h_enum_item(n: Node): void {
    const value = this.value(n.childForFieldName('value'));
    this.decl('enumItem', n.childForFieldName('name'), n, value ? { value } : {});
  }

  h_typedef_declaration(n: Node): void {
    const type = this.typeOf(n.childForFieldName('type'));
    this.decl('typedef', n.childForFieldName('name'), n, type ? { type } : {});
  }

  h_attr_group(n: Node): void {
    const a = n.childForFieldName('access');
    this.access = a ? (ACCESS[this.slice(a)] ?? 0) : 0;
  }

  h_attr_field(n: Node): void {
    let mods = this.access;
    const a = n.childForFieldName('access');
    if (a) mods = ACCESS[this.slice(a)] ?? 0;
    for (const q of n.childrenForFieldName('qualifier')) mods |= q.type === 'rand' ? Mod.RAND : Mod.STATIC | Mod.CONST;
    const d = n.childForFieldName('declaration');
    if (d) this.data('field', n, d, mods);
  }

  h_const_field_declaration(n: Node): void {
    const d = n.childForFieldName('declaration');
    if (d) this.data('constField', n, d, Mod.CONST | (n.child(0)?.type === 'static' ? Mod.STATIC : 0));
  }

  h_component_data_declaration(n: Node): void {
    let mods = this.access;
    const a = n.childForFieldName('access');
    if (a) mods = ACCESS[this.slice(a)] ?? 0;
    const q = n.childForFieldName('qualifier');
    if (q) {
      const t = this.slice(q).replace(/\s+/g, ' ');
      mods |= t === 'mutable' ? Mod.MUTABLE : t === 'instance' ? Mod.INSTANCE : Mod.STATIC | Mod.CONST;
    }
    const d = n.childForFieldName('declaration');
    if (d) this.data('componentField', n, d, mods);
  }

  h_activity_data_field(n: Node): void {
    const d = n.childForFieldName('declaration');
    if (d) this.data('field', n, d, this.access, 'activity');
  }

  h_annotation_attr_field(n: Node): void {
    const d = n.childForFieldName('declaration');
    if (d) this.data('annotationField', n, d, 0);
  }

  h_procedural_data_declaration(n: Node): void {
    this.data('variable', n, n, 0);
  }

  h_component_pool_declaration(n: Node): void {
    const type = this.typeOf(n.childForFieldName('type'));
    const value = this.value(n.childForFieldName('size'));
    for (const name of n.childrenForFieldName('name')) this.decl('pool', name, n, { ...(type ? { type } : {}), ...(value ? { value } : {}) });
  }

  h_action_handle_declaration(n: Node): void {
    const type = this.typeOf(n.childForFieldName('type'));
    for (const h of n.childrenForFieldName('handle')) {
      const dims = this.dims(h);
      this.decl('actionHandle', h.childForFieldName('name'), n, { ...(type ? { type } : {}), ...(dims ? { dims } : {}) });
      this.initializers(h.childForFieldName('initializer'));
    }
  }

  private refFields(n: Node, kind: DeclKind, mods: number): void {
    const type = this.typeOf(n.childForFieldName('type'));
    for (const f of n.childrenForFieldName('field')) {
      const dims = this.dims(f);
      this.decl(kind, f.childForFieldName('name'), n, { mods, ...(type ? { type } : {}), ...(dims ? { dims } : {}) });
    }
  }

  h_flow_ref_field_declaration(n: Node): void {
    this.refFields(n, 'flowRef', n.childForFieldName('direction')?.type === 'input' ? Mod.INPUT : Mod.OUTPUT);
  }

  h_resource_ref_field_declaration(n: Node): void {
    this.refFields(n, 'resourceRef', n.childForFieldName('claim')?.type === 'lock' ? Mod.LOCK : Mod.SHARE);
  }

  /** A prototype only (20.2.1): the definition comes separately (20.3, 20.4, 20.6). */
  h_function_decl(n: Node): void {
    this.func(n, n.childForFieldName('prototype'), this.mods(n), 'prototype', undefined);
  }

  h_procedural_function(n: Node): void {
    this.func(n, n.childForFieldName('prototype'), this.mods(n), undefined, () => {
      const body = n.childForFieldName('body');
      if (body) this.visitChildren(body);
    });
  }

  h_import_function(n: Node): void {
    const proto = n.childForFieldName('prototype');
    if (proto) {
      this.func(n, proto, this.mods(n) | Mod.IMPORT, 'import', undefined);
      return;
    }
    this.typeOf(n.childForFieldName('name'), Role.IMPORT);
  }

  h_target_template_function(n: Node): void {
    this.func(n, n.childForFieldName('prototype'), this.mods(n) | Mod.TARGET, 'target template', () => {
      this.expr(n.childForFieldName('template'));
    });
  }

  h_import_class_decl(n: Node): void {
    const id = this.decl('importClass', n.childForFieldName('name'), n);
    const sup = n.childForFieldName('super');
    if (sup) {
      const types = sup.namedChildren.filter((c) => c.type === 'type_identifier').map((t) => this.typeOf(t, Role.SUPER));
      if (types[0]) this.b.decls[id]!.super = types[0];
    }
    this.inScope('importClass', n, id, () => {
      const body = n.childForFieldName('body');
      for (const f of body?.namedChildren ?? []) {
        if (f.type === 'import_class_function_decl') this.func(f, f.childForFieldName('prototype'), Mod.IMPORT, 'import class', undefined);
      }
    });
  }

  h_export_action(n: Node): void {
    this.typeOf(n.childForFieldName('action'), Role.EXPORT);
    const list = n.childForFieldName('parameters');
    const params = this.params(list);
    this.inScope('function', n, -1, () => {
      const items = params.map((p) => ({ node: p.node, id: this.decl('parameter', p.name, p.node, { mods: p.mods, ...(p.type ? { type: p.type } : {}) }) }));
      this.listDocs(list, items);
    });
  }

  h_export_function(n: Node): void {
    this.typeOf(n.childForFieldName('name'), Role.EXPORT);
  }

  h_extend_stmt(n: Node): void {
    const k = n.childForFieldName('kind');
    const kind = k ? this.slice(k) : '';
    const target = this.typeOf(n.childForFieldName('type'), Role.EXTEND);
    const pkg = this.b.scopes[this.scope]!.pkg;
    const scopeKind: ScopeKind = 'extend';
    const scope = this.inScope(scopeKind, n, -1, () => {
      const body = n.childForFieldName('body');
      if (body) this.visitChildren(body);
    }, { detail: kind });
    this.b.extensions.push({ kind, target: target ?? { k: 'category', text: '?' }, scope, pkg, start: n.startIndex, end: n.endIndex, cond: this.cond, branch: this.branch });
  }

  h_import_stmt(n: Node): void {
    const p = n.childForFieldName('package');
    const t = p ? this.typeOf(p, Role.IMPORT) : undefined;
    const aliasNode = n.namedChildren.find((c) => c.type === 'package_import_alias');
    const wildcard = n.namedChildren.some((c) => c.type === 'package_import_wildcard');
    const alias = aliasNode?.childForFieldName('alias') ?? null;
    if (alias) this.decl('packageAlias', alias, n, t ? { type: t } : {});
    this.b.imports.push({
      scope: this.scope,
      kind: wildcard ? 'wildcard' : alias ? 'alias' : 'explicit',
      path: t && t.k === 'named' ? t.path : [],
      global: t && t.k === 'named' ? t.global : false,
      ...(alias ? { alias: this.slice(alias) } : {}),
      start: n.startIndex,
      end: n.endIndex,
      cond: this.cond,
      branch: this.branch,
    });
  }

  h_compile_if(n: Node): void {
    const condition = n.childForFieldName('condition');
    this.expr(condition);
    const id = this.b.addCondition({ parent: this.cond, parentBranch: this.branch, iface: !this.inBody, start: n.startIndex, end: n.endIndex, expr: conditionTree(condition, this.text) });
    const saved = { cond: this.cond, branch: this.branch };
    try {
      for (const [field, branch] of [['consequence', true], ['alternative', false]] as const) {
        this.cond = id;
        this.branch = branch;
        for (const block of n.childrenForFieldName(field)) if (block.isNamed) this.visitChildren(block);
      }
    } finally {
      this.cond = saved.cond;
      this.branch = saved.branch;
    }
  }

  h_annotation_usage(n: Node): void {
    this.annotation(n);
  }

  h_covergroup_declaration(n: Node): void {
    const id = this.decl('covergroup', n.childForFieldName('name'), n);
    this.inScope('covergroup', n, id, () => {
      const params: number[] = [];
      const items: { node: Node; id: number }[] = [];
      for (const p of n.namedChildren) {
        if (p.type !== 'covergroup_port') continue;
        const type = this.typeOf(p.childForFieldName('type'));
        items.push({ node: p, id: params[params.push(this.decl('covergroupPort', p.childForFieldName('name'), p, type ? { type } : {})) - 1]! });
      }
      if (params.length) this.b.decls[id]!.params = params;
      this.listDocs(n, items);
      const body = n.childForFieldName('body');
      if (body) this.visitChildren(body);
    });
  }

  h_inline_covergroup(n: Node): void {
    const id = this.decl('covergroupInstance', n.childForFieldName('name'), n);
    this.inScope('covergroup', n, id, () => {
      const body = n.childForFieldName('body');
      if (body) this.visitChildren(body);
    });
  }

  h_covergroup_type_instantiation(n: Node): void {
    const type = this.typeOf(n.childForFieldName('type'));
    this.decl('covergroupInstance', n.childForFieldName('name'), n, type ? { type } : {});
    for (const m of n.childForFieldName('ports')?.namedChildren ?? []) {
      if (m.type === 'covergroup_portmap') {
        this.single(m.childForFieldName('port'), Role.INIT_FIELD);
        this.hierarchical(m.childForFieldName('value'), Role.READ);
      } else if (m.type === 'hierarchical_id') this.hierarchical(m, Role.READ);
    }
    for (const o of n.namedChildren) if (o.type === 'covergroup_option') this.visit(o);
  }

  h_covergroup_option(n: Node): void {
    this.value(n.childForFieldName('value'));
  }

  h_covergroup_coverpoint(n: Node): void {
    const type = this.typeOf(n.childForFieldName('type'));
    // Without a declared type, a coverpoint's type is its expression's.
    const expression = this.value(n.childForFieldName('expression'));
    this.expr(n.childForFieldName('condition'));
    const name = n.childForFieldName('name');
    const id = name ? this.decl('coverpoint', name, n, { ...(type ? { type } : {}), ...(expression ? { value: expression } : {}) }) : -1;
    const body = n.childForFieldName('body');
    if (body) this.inScope('block', body, id, () => this.visitChildren(body));
  }

  h_covergroup_coverpoint_binspec(n: Node): void {
    this.value(n.childForFieldName('count'));
    const bins = n.childForFieldName('bins');
    if (bins) {
      this.single(bins.childForFieldName('coverpoint'), Role.READ);
      this.expr(bins.childForFieldName('filter'));
      for (const r of bins.namedChildren) {
        if (r.type !== 'covergroup_value_range') continue;
        this.value(r.childForFieldName('low'));
        this.value(r.childForFieldName('high'));
      }
    }
    this.decl('bins', n.childForFieldName('name'), n, { detail: this.slice(n.childForFieldName('kind') ?? n).split(/\s/)[0]! });
  }

  h_covergroup_cross(n: Node): void {
    for (const c of n.childrenForFieldName('coverpoint')) this.single(c, Role.READ);
    this.expr(n.childForFieldName('condition'));
    const id = this.decl('cross', n.childForFieldName('name'), n);
    const body = n.childForFieldName('body');
    if (body) this.inScope('block', body, id, () => this.visitChildren(body));
  }

  h_covergroup_cross_binspec(n: Node): void {
    this.single(n.childForFieldName('cross'), Role.READ);
    this.expr(n.childForFieldName('filter'));
    this.expr(n.childForFieldName('condition'));
    this.decl('bins', n.childForFieldName('name'), n, { detail: this.slice(n.childForFieldName('kind') ?? n).split(/\s/)[0]! });
  }

  h_cover_stmt(n: Node): void {
    const type = this.typeOf(n.childForFieldName('type'));
    const label = n.childForFieldName('label');
    const id = label ? this.decl('coverStmt', label, n, type ? { type } : {}) : -1;
    const body = n.childForFieldName('body');
    if (body) this.inScope('monitor', body, id, () => this.visitChildren(body));
  }

  h_symbol_declaration(n: Node): void {
    const id = this.decl('symbol', n.childForFieldName('name'), n);
    this.inScope('symbol', n, id, () => {
      const params: number[] = [];
      const items: { node: Node; id: number }[] = [];
      for (const p of n.namedChildren) {
        if (p.type !== 'symbol_param') continue;
        const type = this.typeOf(p.childForFieldName('type'));
        items.push({ node: p, id: params[params.push(this.decl('symbolParam', p.childForFieldName('name'), p, type ? { type } : {})) - 1]! });
      }
      if (params.length) this.b.decls[id]!.params = params;
      this.listDocs(n, items);
      const body = n.childForFieldName('body');
      if (body) this.inScope('activity', body, -1, () => this.visitChildren(body));
    });
  }

  h_constraint_declaration(n: Node): void {
    const name = n.childForFieldName('name');
    const id = name ? this.decl('constraint', name, n, { mods: n.childForFieldName('modifier') ? Mod.DYNAMIC : 0 }) : -1;
    this.inScope('constraint', n, id, () => this.constraintBody(n), { inBody: true });
  }

  h_monitor_constraint_declaration(n: Node): void {
    this.h_constraint_declaration(n);
  }

  h_generic_constraint_declaration(n: Node): void {
    const type = this.typeOf(n.childForFieldName('type'));
    const id = this.decl('genericConstraint', n.childForFieldName('name'), n, { mods: n.childForFieldName('modifier') ? Mod.STATIC : 0, ...(type ? { type } : {}) });
    const params = (n.childForFieldName('parameters')?.namedChildren ?? []).filter((p) => p.type === 'generic_constraint_param');
    const types = params.map((p) => {
      const t = p.childForFieldName('type');
      return t && t.type === 'type_category' ? ({ k: 'category', text: this.slice(t) } as TypeRef) : this.typeOf(t);
    });
    this.inScope('constraint', n, id, () => {
      const ids = params.map((p, i) =>
        this.decl('parameter', p.childForFieldName('name'), p, { mods: p.childForFieldName('modifier') ? Mod.CONST : 0, ...(types[i] ? { type: types[i] } : {}) }));
      this.b.decls[id]!.params = ids;
      this.listDocs(n.childForFieldName('parameters'), params.map((p, i) => ({ node: p, id: ids[i]! })));
      this.inBody = true;
      this.constraintBody(n);
    });
  }

  h_exec_block(n: Node): void {
    const k = n.childForFieldName('kind');
    this.inScope('exec', n, -1, () => {
      const body = n.childForFieldName('body');
      if (body) this.visitChildren(body);
    }, { detail: k ? this.slice(k) : 'exec', inBody: true });
  }

  h_target_code_exec_block(n: Node): void {
    const k = n.childForFieldName('kind');
    this.execTag(n);
    this.inScope('exec', n, -1, () => this.expr(n.childForFieldName('code')), { detail: k ? this.slice(k) : 'exec', inBody: true });
  }

  h_target_file_exec_block(n: Node): void {
    this.execTag(n);
    this.expr(n.childForFieldName('filename'));
    this.inScope('exec', n, -1, () => this.expr(n.childForFieldName('code')), { detail: 'file', inBody: true });
  }

  /**
   * Exec blocks a tool's tag encloses (`_code_shadow { exec body { ... } }`):
   * not PSS, but some tools protect exec code this way. The blocks are the
   * enclosing type's own; a hint says the wrapper is a tool extension.
   */
  h_exec_wrapper(n: Node): void {
    const tags = n.childrenForFieldName('tag').filter((t): t is Node => !!t).map((t) => this.slice(t));
    const open = n.children.find((c) => c?.type === '{');
    this.b.diagnostics.push({
      start: n.startIndex,
      end: open ? open.endIndex : n.startIndex + 1,
      severity: 4,
      code: 'exec-wrapper',
      message: `${tags.length ? `'${tags.join(' ')} { }'` : "'{ }'"} around exec blocks is not PSS; it is read as a tool's tag (for protected code), and the exec blocks inside belong to the enclosing type.`,
    });
    for (const item of n.childrenForFieldName('item')) if (item) this.visit(item);
  }

  private execTag(n: Node): void {
    const tag = n.childForFieldName('tag');
    if (!tag) return;
    this.typeOf(tag.childForFieldName('type'));
    this.expr(tag.childForFieldName('value'));
  }

  h_activity_declaration(n: Node): void {
    const body = n.childForFieldName('body');
    this.inScope('activity', n, -1, () => body && this.visitChildren(body));
  }

  h_monitor_activity_declaration(n: Node): void {
    this.h_activity_declaration(n);
  }

  h_override_declaration(n: Node): void {
    this.visitChildren(n);
  }

  h_type_override(n: Node): void {
    this.typeOf(n.childForFieldName('target'), Role.OVERRIDE);
    this.typeOf(n.childForFieldName('override'), Role.TYPE);
  }

  h_instance_override(n: Node): void {
    this.hierarchical(n.childForFieldName('target'), Role.OVERRIDE);
    this.typeOf(n.childForFieldName('override'), Role.TYPE);
  }

  h_compile_assert_stmt(n: Node): void {
    this.expr(n.childForFieldName('condition'));
  }

  h_misplaced_declaration(n: Node): void {
    this.misplaced(n);
  }

  h_misplaced_statement(n: Node): void {
    this.misplaced(n);
  }

  // Activities

  h_action_type_traversal_stmt(n: Node): void {
    const type = this.typeOf(n.childForFieldName('type'), Role.TRAVERSE);
    this.label(n, 'label', type ? { type } : {});
    this.initializers(n.childForFieldName('initializer'));
    this.constraints(n);
  }

  h_action_handle_traversal_stmt(n: Node): void {
    this.single(n.childForFieldName('handle'), Role.TRAVERSE_HANDLE);
    for (const i of n.childrenForFieldName('index')) this.expr(i);
    this.label(n);
    this.initializers(n.childForFieldName('initializer'));
    this.constraints(n);
  }

  h_labeled_activity_stmt(n: Node): void {
    const label = this.label(n);
    const body = n.childForFieldName('body');
    if (body) this.visitLabelled(label, body);
  }

  h_labeled_monitor_activity_stmt(n: Node): void {
    this.h_labeled_activity_stmt(n);
  }

  h_activity_sequence_block_stmt(n: Node): void { this.block(n, 'sequence'); }
  h_activity_atomic_block_stmt(n: Node): void { this.block(n, 'atomic'); }
  h_activity_select_stmt(n: Node): void { this.block(n, 'select'); }
  h_monitor_activity_concat_stmt(n: Node): void { this.block(n, 'concat'); }
  h_monitor_activity_overlap_stmt(n: Node): void { this.block(n, 'overlap'); }
  h_monitor_activity_schedule_stmt(n: Node): void { this.block(n, 'schedule'); }
  h_monitor_activity_select_stmt(n: Node): void { this.block(n, 'select'); }
  h_monitor_activity_sequence_block_stmt(n: Node): void { this.block(n, 'sequence'); }
  h_monitor_activity_eventually_stmt(n: Node): void { this.block(n, 'eventually'); }

  h_activity_parallel_stmt(n: Node): void { this.block(n, 'parallel'); }
  h_activity_schedule_stmt(n: Node): void { this.block(n, 'schedule'); }

  h_activity_join_spec(n: Node): void {
    this.expr(n.childForFieldName('count'));
    for (const l of n.childrenForFieldName('label')) this.single(l, Role.LABEL);
  }

  h_activity_foreach_stmt(n: Node): void {
    this.expr(n.childForFieldName('collection'));
    this.inScope('foreach', n, -1, () => {
      this.iterators(n);
      for (const c of n.childrenForFieldName('body')) if (c.isNamed) this.visit(c);
    });
  }

  h_procedural_foreach_stmt(n: Node): void { this.h_activity_foreach_stmt(n); }

  h_foreach_constraint_item(n: Node): void { this.h_activity_foreach_stmt(n); }

  h_forall_constraint_item(n: Node): void {
    const type = this.typeOf(n.childForFieldName('type'));
    this.expr(n.childForFieldName('scope'));
    this.inScope('foreach', n, -1, () => {
      const it = n.childForFieldName('iterator');
      if (it) this.decl('iterator', it, it, { iface: -1, ...(type ? { type } : {}) });
      for (const c of n.childrenForFieldName('body')) if (c.isNamed) this.visit(c);
    });
  }

  h_activity_repeat_stmt(n: Node): void {
    this.expr(n.childForFieldName('count'));
    this.expr(n.childForFieldName('condition'));
    this.inScope('repeat', n, -1, () => {
      this.index(n);
      for (const c of n.childrenForFieldName('body')) if (c.isNamed) this.visit(c);
    });
  }

  h_procedural_repeat_stmt(n: Node): void { this.h_activity_repeat_stmt(n); }

  /** `[outer:] replicate (i : n) [inner[]:] body`: the outer label owns the replicate scope, the inner one the body's. */
  h_activity_replicate_stmt(n: Node): void {
    this.expr(n.childForFieldName('count'));
    const inner = this.label(n, 'label', { detail: 'replicate' });
    this.inScope('replicate', n, -1, () => {
      this.index(n);
      for (const c of n.childrenForFieldName('body')) if (c.isNamed) this.visitLabelled(inner, c);
    });
  }

  h_activity_constraint_stmt(n: Node): void { this.constraints(n); }
  h_monitor_activity_constraint_stmt(n: Node): void { this.constraints(n); }

  h_activity_bind_stmt(n: Node): void {
    this.hierarchical(n.childForFieldName('source'), Role.BIND);
    for (const t of n.childrenForFieldName('target')) this.hierarchical(t, Role.BIND);
  }

  h_activity_scheduling_constraint(n: Node): void {
    for (const h of n.namedChildren) if (h.type === 'hierarchical_id') this.hierarchical(h, Role.READ);
  }

  h_symbol_call(n: Node): void {
    this.single(n.childForFieldName('name'), Role.CALL);
    this.expr(n.childForFieldName('arguments'));
  }

  /**
   * `bind pool {c1.c2.A_a.f, ...}` (16.4): one chain, so that the action type
   * is a member of the last component instance's type and the field a member
   * of the action type. A qualified action type (`pkg::A_a.f`) is its own
   * chain, after the component path.
   */
  h_object_bind_stmt(n: Node): void {
    this.hierarchical(n.childForFieldName('pool'), Role.BIND);
    for (const t of n.childrenForFieldName('target')) {
      const comps: ChainPart[] = t.childrenForFieldName('component').map((c) => ({ name: c.childForFieldName('name') ?? c, ns: false, after: c.namedChildren.filter((x) => x.type === 'domain_open_range_list') }));
      const action = t.childForFieldName('action');
      const field = t.childForFieldName('field');
      const typeParts: ChainPart[] = action ? this.scopeParts(action).map((p, i, all) => ({ ...p, ns: i < all.length - 1 })) : []; // the last is the name itself
      const tail: ChainPart[] = [...typeParts, ...(field ? [{ name: field, ns: false, after: [] }] : [])];
      if (typeParts.length > 1 || action?.childForFieldName('global')) {
        if (comps.length) this.chain(comps, Role.BIND, 0);
        this.chain(tail, Role.BIND, action?.childForFieldName('global') ? RefFlag.GLOBAL : 0);
      } else if (comps.length || tail.length) {
        this.chain([...comps, ...tail], Role.BIND, 0);
      }
      for (const r of t.namedChildren) if (r.type === 'domain_open_range_list') this.ranges(r);
    }
  }

  // Procedural statements

  h_procedural_sequence_block_stmt(n: Node): void { this.block(n, 'sequence'); }

  h_procedural_assignment_stmt(n: Node): void {
    const op = n.childForFieldName('operator');
    const opText = op ? this.slice(op) : '=';
    const left = n.childForFieldName('left');
    const row = left ? this.refPath(left, opText === '=' ? Role.WRITE : Role.READ_WRITE) : -1;
    const value = this.value(n.childForFieldName('right'));
    this.assign(row, opText, value);
  }

  h_procedural_void_function_call_stmt(n: Node): void {
    const call = n.childForFieldName('call');
    if (call) this.functionCall(call);
  }

  h_procedural_randomization_stmt(n: Node): void {
    for (const t of n.childrenForFieldName('target')) {
      const row = this.hierarchical(t, Role.WRITE);
      this.assign(row, 'randomize', undefined);
    }
    this.constraints(n);
  }

  // Constraints

  h_default_constraint_item(n: Node): void {
    const row = this.hierarchical(n.childForFieldName('field'), Role.WRITE);
    const value = this.value(n.childForFieldName('value'));
    this.assign(row, 'default', value);
  }

  h_default_disable_constraint_item(n: Node): void {
    const row = this.hierarchical(n.childForFieldName('field'), Role.WRITE);
    this.assign(row, 'default disable', undefined);
  }

  h_unique_constraint_item(n: Node): void {
    for (const f of n.childrenForFieldName('field')) this.hierarchical(f, Role.READ);
    this.expr(n.childForFieldName('slice'));
  }
}

/** A readable name for a node type: `action_type_traversal_stmt` → `An action type traversal`. */
export function describe(type: string): string {
  const words = type.replace(/_(stmt|declaration|decl)$/, (_, s: string) => (s === 'stmt' ? ' statement' : ' declaration')).replace(/_/g, ' ');
  return (/^[aeiou]/.test(words) ? 'An ' : 'A ') + words;
}

type Handler = (this: Walker, n: Node) => void;

/** `h_<node type>` methods, by node type. */
const HANDLERS: Record<string, Handler> = (() => {
  const table: Record<string, Handler> = {};
  for (const key of Object.getOwnPropertyNames(Walker.prototype)) {
    if (key.startsWith('h_')) table[key.slice(2)] = (Walker.prototype as unknown as Record<string, Handler>)[key]!;
  }
  return table;
})();
