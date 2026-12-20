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
 * The expression typer (design 12). It types the expressions of a file's
 * Tree-sitter tree bottom up: literals by Table 21, operators by Table 22,
 * names and member chains through the summary's reference table and the
 * resolver, calls by their return types (built-in methods included), casts
 * and conditionals. It also works out the expected type of an expression
 * from its context (8.4.3), which the resolver uses to find unqualified enum
 * items (7.5 i) and completion uses to rank candidates.
 *
 * The tree given for a file must be the one its summary was made from (for a
 * summary made with recovery, the repaired tree), so offsets agree.
 */

import { isBuiltin, isDecl, isPackage, sameSym, type DeclSym, type FileId, type Sym } from './projectIndex';
import { TYPE_KINDS, type From, type Resolver } from './resolver';
import { BIT, BOOL, builtinMethod, deref, INT, isNumeric, literalType, STRING, UNKNOWN, VOID, type BuiltinMethod, type Ty } from './types';
import { Mod, type Decl, type TypeRef } from '../walker/summary';
import type { Node, Tree } from '../walker/parser';

/** A parameter of what is being called, for argument checks and signature help. */
export interface CallParam {
  name: string;
  type: Ty;
  default?: string;
  /** `input` (also when unspecified), `output`, `inout`, or `const`. */
  dir: 'input' | 'output' | 'inout' | 'const';
  sym?: DeclSym;
}

export interface CallTarget {
  /** The function declaration, for a user function. */
  fn?: DeclSym;
  builtin?: BuiltinMethod;
  params: CallParam[];
  varargs: boolean;
  returns: Ty;
}

const USER_KINDS = new Set<Decl['kind']>(['struct', 'buffer', 'stream', 'state', 'resource', 'component', 'action', 'actionForward', 'overrideAction', 'monitor', 'covergroup', 'importClass']);
const MAX_DEPTH = 16;

export class Typer {
  private readonly trees = new Map<FileId, Tree>();
  private memo = new Map<FileId, Map<number, Ty>>();
  private rows = new Map<FileId, Map<number, number>>();
  private memoRev = -1;
  private readonly busy = new Set<string>();

  constructor(readonly r: Resolver) {
    r.expectedEnum = (file, row) => this.expectedEnum(file, row);
  }

  /** Gives the tree of a file; expressions of files without one are not typed. */
  /** The tree the typer reads a file's expressions from. */
  treeOf(file: FileId): Tree | undefined {
    return this.trees.get(file);
  }

  setTree(file: FileId, tree: Tree): void {
    this.trees.set(file, tree);
    this.memo.delete(file);
    this.rows.delete(file);
    this.r.invalidate();
  }

  dropTree(file: FileId): void {
    this.trees.delete(file);
    this.memo.delete(file);
    this.rows.delete(file);
    this.r.invalidate();
  }

  tree(file: FileId): Tree | undefined {
    return this.trees.get(file);
  }

  private fresh(): void {
    if (this.memoRev === this.r.index.revision) return;
    this.memoRev = this.r.index.revision;
    this.memo = new Map();
    this.rows = new Map();
  }

  /** The reference row starting at `offset` in `file`, or -1. */
  rowAt(file: FileId, offset: number): number {
    this.fresh();
    let m = this.rows.get(file);
    if (!m) {
      m = new Map();
      const refs = this.r.index.file(file)!.summary.refs;
      for (let i = refs.length - 1; i >= 0; i--) m.set(refs.start[i]!, i);
      this.rows.set(file, m);
    }
    return m.get(offset) ?? -1;
  }

  // ------------------------------------------------------------ types of declarations

  /** The type a type reference written at `from` stands for; template parameters bind through `ctx`. */
  tyOfTypeRef(from: From, t: TypeRef | undefined, ctx?: DeclSym, depth = 0): Ty {
    if (!t || depth > MAX_DEPTH) return UNKNOWN;
    switch (t.k) {
      case 'int':
      case 'bit': {
        const w = t.width?.const;
        const bits = t.width ? (typeof w === 'bigint' ? Number(w) : typeof w === 'number' ? w : undefined) : t.k === 'int' ? 32 : 1;
        return { k: 'int', bits, signed: t.k === 'int' };
      }
      case 'bool':
        return BOOL;
      case 'string':
        return STRING;
      case 'chandle':
        return { k: 'chandle' };
      case 'float32':
        return { k: 'float', bits: 32 };
      case 'float64':
        return { k: 'float', bits: 64 };
      case 'void':
        return VOID;
      case 'collection': {
        const size = t.size?.const;
        return {
          k: 'collection',
          kind: t.kind,
          elem: this.tyOfTypeRef(from, t.element, ctx, depth + 1),
          ...(t.key ? { key: this.tyOfTypeRef(from, t.key, ctx, depth + 1) } : {}),
          ...(typeof size === 'bigint' || typeof size === 'number' ? { size: Number(size) } : {}),
        };
      }
      case 'ref':
        return { k: 'ref', target: this.tyOfTypeRef(from, t.target, ctx, depth + 1) };
      case 'named': {
        if (!t.global && t.path.length === 1 && !t.path[0]!.args) {
          // A template parameter: the instance's argument, which may be any type (`holder_s<bit[3]>`).
          const p = this.r.lookup(from, t.path[0]!.name).find(isDecl);
          if (p && this.r.decl(p).kind === 'templateParam') {
            const bound = this.bindTypeParam(p, ctx, depth + 1);
            if (bound) return bound;
          }
        }
        const s = this.r.resolveType(from, t, ctx).find(isDecl);
        return s ? this.tyOfTypeDecl(s, depth + 1) : UNKNOWN;
      }
      default:
        return UNKNOWN;
    }
  }

  /**
   * What a type parameter stands for in `ctx`, an instance of its template
   * (10.3): the argument at its position, else its default. Undefined outside
   * such an instance when there is no default.
   */
  private bindTypeParam(p: DeclSym, ctx: DeclSym | undefined, depth: number): Ty | undefined {
    const pd = this.r.decl(p);
    const template = this.r.index.file(p.file)!.summary.scopes[pd.scope]?.decl ?? -1;
    if (ctx && ctx.file === p.file && ctx.row === template && ctx.argsFrom) {
      const i = (this.r.decl(ctx).tparams ?? []).indexOf(p.row);
      const arg = i >= 0 ? ctx.args?.[i] : undefined;
      if (arg && 'type' in arg) return this.tyOfTypeRef(ctx.argsFrom, arg.type, ctx.argsCtx, depth);
    }
    if (pd.defaultType) return this.tyOfTypeRef({ file: p.file, scope: pd.scope, offset: pd.start }, pd.defaultType, ctx, depth);
    return undefined;
  }

  /** The type a type declaration stands for (typedefs followed). */
  tyOfTypeDecl(s: DeclSym, depth = 0): Ty {
    if (depth > MAX_DEPTH) return UNKNOWN;
    const d = this.r.decl(s);
    if (d.kind === 'enum') return { k: 'enum', decl: s };
    if (USER_KINDS.has(d.kind)) return { k: 'user', decl: s };
    if (d.kind === 'typedef') return this.tyOfTypeRef(this.r.fromDecl(s), d.type, s.owner ?? s, depth + 1);
    if (d.kind === 'templateParam') {
      // An unbound type parameter: its constraint type, if any (design 10).
      if (d.super) return this.tyOfTypeRef(this.r.fromDecl(s), d.super, undefined, depth + 1);
      return UNKNOWN;
    }
    return UNKNOWN;
  }

  /** The type of the value a declaration names; a function's return type. */
  /** Whether a declaration declares a type. */
  isTypeDecl(sym: DeclSym): boolean {
    return TYPE_KINDS.has(this.r.decl(sym).kind);
  }

  tyOfSym(sym: Sym, depth = 0): Ty {
    if (isPackage(sym) || depth > MAX_DEPTH) return UNKNOWN;
    if (isBuiltin(sym)) {
      switch (sym.builtin) {
        case 'uid':
          return { k: 'int', bits: 32, signed: false };
        case 'instance_id':
          return INT;
        case 'initial':
          return BOOL;
        case 'prev':
          return { k: 'ref', target: { k: 'user', decl: sym.owner } };
        case 'comp': {
          const c = this.r.typeOf(sym).find(isDecl);
          return c ? { k: 'ref', target: { k: 'user', decl: c } } : UNKNOWN;
        }
      }
    }
    const s = sym as DeclSym;
    const d = this.r.decl(s);
    if (TYPE_KINDS.has(d.kind)) return UNKNOWN; // a type is not a value
    if (d.kind === 'enumItem') {
      const sc = this.r.index.file(s.file)!.summary.scopes[d.scope]!;
      const e = sc.kind === 'enum' && sc.decl >= 0 ? { file: s.file, row: sc.decl } : this.r.typeOfScope(s.file, d.scope);
      return e ? { k: 'enum', decl: e } : UNKNOWN;
    }
    if (d.kind === 'label') {
      const t = this.r.typeOf(s).find(isDecl);
      return t && t !== s && !sameSym(t, s) ? this.tyOfTypeDecl(t, depth + 1) : UNKNOWN;
    }
    const from = this.r.fromDecl(s);
    let t: Ty;
    if (d.kind === 'iterator' || d.kind === 'index') t = this.tyOfTypeRef(from, this.r.declaredType(s), s.owner);
    else if (d.kind === 'templateParam') t = d.type?.k === 'category' ? UNKNOWN : this.tyOfTypeRef(from, d.type, s.owner);
    else t = this.tyOfTypeRef(from, d.type, s.owner);
    if (t.k === 'unknown' && d.kind === 'coverpoint' && d.value) t = this.typeOfRange(s.file, d.value.start, d.value.end);
    for (let i = (d.dims?.length ?? 0) - 1; i >= 0; i--) {
      const size = d.dims![i]!.const;
      t = { k: 'collection', kind: 'array', elem: t, ...(typeof size === 'bigint' || typeof size === 'number' ? { size: Number(size) } : {}) };
    }
    return t;
  }

  /** Whether user type `a` derives from `b`, directly or not. */
  isSubtype(a: DeclSym, b: DeclSym, depth = 0): boolean {
    if (depth > MAX_DEPTH) return false;
    return this.r.supertypes(a).some((s) => sameSym(s, b) || this.isSubtype(s, b, depth + 1));
  }

  /** A readable name for a declared type, qualified by its package. */
  declName(s: DeclSym): string {
    return this.r.decl(s).name;
  }

  // ------------------------------------------------------------ types of expressions

  /** The type of an expression node, or unknown. */
  typeOf(file: FileId, node: Node | null | undefined): Ty {
    if (!node) return UNKNOWN;
    this.fresh();
    let m = this.memo.get(file);
    if (!m) this.memo.set(file, (m = new Map()));
    const hit = m.get(node.id);
    if (hit) return hit;
    const key = `${file}:${node.id}`;
    if (this.busy.has(key)) return UNKNOWN;
    this.busy.add(key);
    try {
      const t = this.compute(file, node);
      m.set(node.id, t);
      return t;
    } finally {
      this.busy.delete(key);
    }
  }

  /** The type of the expression covering `start`..`end` in a file with a tree. */
  typeOfRange(file: FileId, start: number, end: number): Ty {
    const tree = this.trees.get(file);
    if (!tree) return UNKNOWN;
    const n = tree.rootNode.descendantForIndex(start, Math.max(start, end - 1));
    let e: Node | null = n;
    while (e && !(e.startIndex === start && e.endIndex === end)) e = e.parent;
    return e ? this.typeOf(file, e) : UNKNOWN;
  }

  private compute(file: FileId, n: Node): Ty {
    switch (n.type) {
      case 'integer_number':
      case 'based_number':
        return literalType(n.text.replace(/\s+/g, '')).ty;
      case 'floating_point_number':
        return { k: 'float', bits: 64 };
      case 'bool_literal':
      case 'compile_has_expr':
      case 'in_expression':
        return BOOL;
      case 'string_literal':
        return STRING;
      case 'null_ref':
        return { k: 'null' };
      case 'empty_aggregate_literal':
      case 'value_list_literal':
      case 'map_literal':
      case 'struct_literal': {
        const e = this.expectedType(file, n);
        return e && (e.k === 'user' || e.k === 'collection') ? e : { k: 'aggregate' };
      }
      case 'paren_expression':
        return this.typeOf(file, n.namedChildren.find((c) => c !== null && !c.type.includes('comment')));
      case 'cast_expression':
        return this.castType(file, n.childForFieldName('type'));
      case 'unary_expression': {
        const op = n.childForFieldName('operator')?.type;
        if (op === '!') return BOOL;
        if (op === '&' || op === '|' || op === '^') return BIT;
        return this.typeOf(file, n.childForFieldName('argument'));
      }
      case 'binary_expression':
        return this.binaryType(file, n);
      case 'conditional_expression': {
        const a = this.typeOf(file, n.childForFieldName('consequence'));
        const b = this.typeOf(file, n.childForFieldName('alternative'));
        if (isNumeric(a) && isNumeric(b)) return arithmetic(a, b);
        return a.k !== 'unknown' && a.k !== 'null' ? a : b;
      }
      case 'ref_path':
        return this.refPathType(file, n);
      case 'function_call':
        return this.callTarget(file, n)?.returns ?? UNKNOWN;
      default:
        return UNKNOWN;
    }
  }

  private binaryType(file: FileId, n: Node): Ty {
    const op = n.childForFieldName('operator')?.type ?? '';
    if (['||', '&&', '==', '!=', '<', '<=', '>', '>='].includes(op)) return BOOL;
    const a = this.typeOf(file, n.childForFieldName('left'));
    const b = this.typeOf(file, n.childForFieldName('right'));
    if (op === '<<' || op === '>>') return a;
    if (op === '**') return a.k === 'float' || b.k === 'float' ? { k: 'float', bits: 64 } : a;
    if (isNumeric(a) && isNumeric(b)) return arithmetic(a, b);
    if ((op === '&' || op === '|' || op === '^') && a.k === 'bool' && b.k === 'bool') return BOOL;
    return UNKNOWN;
  }

  private castType(file: FileId, t: Node | null): Ty {
    if (!t) return UNKNOWN;
    const text = t.text.replace(/\s+/g, ' ').trim();
    if (text === 'bool') return BOOL;
    if (text === 'float32') return { k: 'float', bits: 32 };
    if (text === 'float64') return { k: 'float', bits: 64 };
    const int = /^(int|bit)(?: ?\[ ?(\d+) ?\])?$/.exec(text);
    if (int) return { k: 'int', bits: int[2] ? Number(int[2]) : int[1] === 'int' ? 32 : 1, signed: int[1] === 'int' };
    if (t.type === 'integer_type') return { k: 'int', bits: undefined, signed: text.startsWith('int') };
    const named = this.namedTypeAt(file, t);
    return text.startsWith('ref') ? { k: 'ref', target: named } : named;
  }

  /** The type a `type_identifier` (or a node holding one) names, through the summary's type reference at its last element. */
  namedTypeAt(file: FileId, t: Node): Ty {
    const names = t.descendantsOfType('identifier');
    const last = names[names.length - 1];
    if (!last) return UNKNOWN;
    const row = this.rowAt(file, last.startIndex);
    if (row < 0) return UNKNOWN;
    const s = this.r.resolveRef(file, row).find(isDecl);
    return s ? this.tyOfTypeDecl(s) : UNKNOWN;
  }

  /** `a.b[i].f(x)[2]`: each element through its reference row, built-in methods by the receiver's type. */
  private refPathType(file: FileId, n: Node): Ty {
    const path = n.childForFieldName('path');
    if (!path) return UNKNOWN;
    const object = n.childForFieldName('object');
    let t: Ty | undefined = object ? this.typeOf(file, object) : undefined;
    for (const elem of path.namedChildren) {
      if (!elem || elem.type !== 'member_path_elem') continue;
      t = this.elemType(file, elem, t);
      if (t.k === 'unknown') return t;
    }
    const slice = n.childForFieldName('slice');
    if (slice && t) t = sliceType(t, slice);
    return t ?? UNKNOWN;
  }

  /** The type of one element of a member chain, given the type before it (undefined for the head). */
  private elemType(file: FileId, elem: Node, before: Ty | undefined): Ty {
    const name = elem.childForFieldName('name');
    if (!name) return UNKNOWN;
    const called = !!elem.childForFieldName('arguments');
    let t: Ty;
    if (name.type === 'this') {
      const type = this.r.enclosingType(file, this.r.scopeAt(file, name.startIndex))?.type;
      t = type ? { k: 'ref', target: { k: 'user', decl: type } } : UNKNOWN;
    } else {
      const row = this.rowAt(file, name.startIndex);
      if (row >= 0 && this.r.inUnresolvedTraversal(file, this.r.index.file(file)!.summary.refs.head[row]!)) return UNKNOWN;
      let syms = row >= 0 ? this.r.resolveRef(file, row) : [];
      const b = before && deref(before);
      if (!syms.length && b?.k === 'user' && row >= 0 && this.r.index.file(file)!.summary.refs.head[row] === row) {
        // The first name after an object (`((ref sub_c)comp).a`): a member of the object's type.
        syms = this.r.typeMember(b.decl, name.text, { file, scope: this.r.scopeAt(file, name.startIndex), offset: name.startIndex });
      }
      if (syms.length) t = this.tyOfSym(syms[0]!);
      else if (before && called) t = builtinMethod(before, name.text)?.returns ?? UNKNOWN;
      else return UNKNOWN;
    }
    for (const _ of elem.childrenForFieldName('index')) t = indexType(t);
    return t;
  }

  /**
   * For the first name of a chain written on a parenthesized expression or a
   * string literal (`"a,b".split(",")`, `((ref sub_c)comp).a`), the type of
   * that object; undefined for any other name.
   */
  objectTypeAt(file: FileId, offset: number): Ty | undefined {
    const tree = this.trees.get(file);
    if (!tree) return undefined;
    const id = tree.rootNode.descendantForIndex(offset, offset);
    const elem = id?.parent;
    const ref = elem?.parent?.parent;
    if (elem?.type !== 'member_path_elem' || ref?.type !== 'ref_path' || previousElem(elem)) return undefined;
    const object = ref.childForFieldName('object');
    return object ? this.typeOf(file, object) : undefined;
  }

  // ------------------------------------------------------------ calls

  /** What a call node (`function_call`, or a `member_path_elem` with arguments) calls, with its parameters. */
  callTarget(file: FileId, call: Node): CallTarget | undefined {
    let nameNode: Node | null;
    let receiver: Ty | undefined;
    if (call.type === 'function_call') {
      nameNode = call.childForFieldName('function');
      const objects = call.childrenForFieldName('object').filter((x): x is Node => !!x);
      let t: Ty | undefined;
      for (const o of objects) {
        t = this.elemType(file, o, t);
        if (t.k === 'unknown') break;
      }
      receiver = objects.length ? t : undefined;
    } else if (call.type === 'member_path_elem') {
      nameNode = call.childForFieldName('name');
      const prev = previousElem(call);
      receiver = prev ? this.elemTypeUpTo(file, prev) : undefined;
    } else return undefined;
    if (!nameNode) return undefined;
    const row = this.rowAt(file, nameNode.startIndex);
    const fn = row >= 0 ? this.r.resolveRef(file, row).find((s): s is DeclSym => isDecl(s) && this.r.decl(s).kind === 'function') : undefined;
    if (fn) return this.functionTarget(fn);
    if (receiver) {
      const b = builtinMethod(receiver, nameNode.text);
      if (b) return { builtin: b, params: b.params.map((p) => ({ name: p.name, type: p.type, ...(p.default ? { default: p.default } : {}), dir: 'input' })), varargs: false, returns: b.returns };
    }
    return undefined;
  }

  /** The parameters and return type of a user function. */
  functionTarget(fn: DeclSym): CallTarget {
    const d = this.r.decl(fn);
    const f = this.r.index.file(fn.file)!.summary;
    let varargs = false;
    const params: CallParam[] = [];
    for (const p of d.params ?? []) {
      const pd = f.decls[p]!;
      const sym: DeclSym = fn.owner ? { file: fn.file, row: p, owner: fn.owner } : { file: fn.file, row: p };
      if (pd.mods & Mod.VARARGS) varargs = true;
      const dir = pd.mods & Mod.OUTPUT ? 'output' : pd.mods & Mod.INOUT ? 'inout' : pd.mods & Mod.CONST ? 'const' : 'input';
      params.push({ name: pd.name, type: this.tyOfSym(sym), ...(pd.value ? { default: pd.value.text } : {}), dir, sym });
    }
    return { fn, params, varargs, returns: this.tyOfTypeRef(this.r.fromDecl(fn), d.type, fn.owner) };
  }

  /** The type of a chain up to and including `elem`. */
  private elemTypeUpTo(file: FileId, elem: Node): Ty {
    const chain: Node[] = [];
    for (let e: Node | null = elem; e; e = previousElem(e)) chain.unshift(e);
    const ref = elem.parent?.parent;
    let t: Ty | undefined = ref?.type === 'ref_path' && ref.childForFieldName('object') ? this.typeOf(file, ref.childForFieldName('object')) : undefined;
    for (const e of chain) {
      t = this.elemType(file, e, t);
      if (t.k === 'unknown') break;
    }
    return t ?? UNKNOWN;
  }

  // ------------------------------------------------------------ expected types (8.4.3)

  /**
   * The type the context of an expression expects (8.4.3, and design 12 for
   * completion), or undefined where nothing is expected.
   */
  expectedType(file: FileId, e: Node, depth = 0): Ty | undefined {
    if (depth > MAX_DEPTH) return undefined;
    const p = e.parent;
    if (!p) return undefined;
    const is = (field: string) => p.childForFieldName(field)?.id === e.id;
    switch (p.type) {
      case 'paren_expression':
        return this.expectedType(file, p, depth + 1);
      case 'conditional_expression':
        if (is('condition')) return BOOL;
        return this.expectedType(file, p, depth + 1);
      case 'binary_expression': {
        const op = p.childForFieldName('operator')?.type ?? '';
        if (op === '&&' || op === '||') return BOOL;
        if ((op === '==' || op === '!=') && is('right')) return known(this.typeOf(file, p.childForFieldName('left')));
        if (['<', '<=', '>', '>='].includes(op)) return known(this.typeOf(file, p.childForFieldName(is('left') ? 'right' : 'left')));
        return undefined;
      }
      case 'unary_expression':
        return p.childForFieldName('operator')?.type === '!' ? BOOL : undefined;
      case 'open_range_value': {
        const list = p.parent;
        const owner = list?.parent;
        if (!owner) return undefined;
        if (owner.type === 'in_expression') return known(this.typeOf(file, owner.childForFieldName('left')));
        if (owner.type === 'match_choice' || owner.type === 'procedural_match_choice') {
          const m = owner.parent;
          return m ? known(this.typeOf(file, m.childForFieldName('subject'))) : undefined;
        }
        return undefined;
      }
      case 'in_expression':
        if (is('collection')) {
          const l = this.typeOf(file, p.childForFieldName('left'));
          return l.k === 'unknown' ? undefined : { k: 'collection', kind: 'set', elem: l };
        }
        return undefined;
      case 'procedural_assignment_stmt':
        return is('right') ? known(this.typeOf(file, p.childForFieldName('left'))) : undefined;
      case 'function_parameter':
      case 'value_param_decl': {
        if (!is('default')) return undefined;
        const d = this.declAt(file, p.childForFieldName('name'));
        return d ? known(this.tyOfSym(d)) : undefined;
      }
      case 'data_instantiation':
      case 'procedural_data_instantiation': {
        if (!is('value')) return undefined;
        const d = this.declAt(file, p.childForFieldName('name'));
        return d ? known(this.tyOfSym(d)) : undefined;
      }
      case 'procedural_return_stmt': {
        const fn = this.enclosingFunction(file, p.startIndex);
        return fn ? known(this.tyOfTypeRef(this.r.fromDecl(fn), this.r.decl(fn).type, fn.owner)) : undefined;
      }
      case 'cast_expression':
        return is('value') ? known(this.castType(file, p.childForFieldName('type'))) : undefined;
      case 'function_parameter_list': {
        const call = p.parent;
        if (!call) return undefined;
        const target = this.callTarget(file, call);
        if (!target) return undefined;
        const i = p.namedChildren.filter((c) => c && !c.type.includes('comment')).findIndex((c) => c!.id === e.id);
        const param = i >= 0 ? target.params[Math.min(i, target.params.length - 1)] : undefined;
        return param && (i < target.params.length || target.varargs) ? known(param.type) : undefined;
      }
      case 'struct_literal_item': {
        if (!is('value')) return undefined;
        const lit = p.parent;
        const owner = lit ? this.expectedType(file, lit, depth + 1) : undefined;
        const field = p.childForFieldName('name');
        if (!owner || !field) return undefined;
        const ut = deref(owner);
        if (ut.k !== 'user') return undefined;
        const from = { file, scope: this.r.scopeAt(file, field.startIndex), offset: field.startIndex };
        const m = this.r.typeMember(ut.decl, field.text, from)[0];
        return m ? known(this.tyOfSym(m)) : undefined;
      }
      case 'value_list_literal': {
        if (p.parent?.type === 'expression_constraint_item') return BOOL; // `with {a == 0};`: its items are constraints
        const owner = this.expectedType(file, p, depth + 1);
        return owner?.k === 'collection' ? known(owner.elem) : undefined;
      }
      case 'map_literal_item': {
        const owner = p.parent ? this.expectedType(file, p.parent, depth + 1) : undefined;
        if (owner?.k !== 'collection' || owner.kind !== 'map') return undefined;
        return known(is('key') ? owner.key ?? UNKNOWN : owner.elem);
      }
      case 'covergroup_coverpoint': {
        if (!is('expression')) return is('condition') ? BOOL : undefined;
        const type = p.childForFieldName('type');
        return type ? known(this.typeOfTypeNode(file, type)) : undefined;
      }
      case 'covergroup_value_range': {
        let c: Node | null = p;
        while (c && c.type !== 'covergroup_coverpoint') c = c.parent;
        if (!c) return undefined;
        const type = c.childForFieldName('type');
        return known(type ? this.typeOfTypeNode(file, type) : this.typeOf(file, c.childForFieldName('expression')));
      }
      case 'procedural_if_else_stmt':
      case 'activity_if_else_stmt':
      case 'if_constraint_item':
      case 'implication_constraint_item':
      case 'procedural_repeat_stmt':
      case 'activity_repeat_stmt':
        if (is('condition')) return BOOL;
        if (is('count')) return INT;
        return undefined;
      case 'select_branch':
        return is('guard') ? BOOL : undefined;
      case 'expression_constraint_item':
        return BOOL;
      default:
        return undefined;
    }
  }

  /** The enum expected at a reference row (the resolver's hook for 18.3 a). */
  expectedEnum(file: FileId, row: number): DeclSym | undefined {
    const tree = this.trees.get(file);
    if (!tree) return undefined;
    const refs = this.r.index.file(file)!.summary.refs;
    const key = `E${file}:${row}`;
    if (this.busy.has(key)) return undefined;
    this.busy.add(key);
    try {
      const id = tree.rootNode.descendantForIndex(refs.start[row]!, refs.end[row]! - 1);
      let e: Node | null = id;
      while (e && e.type !== 'ref_path') e = e.parent;
      if (!e) return undefined;
      const path = e.childForFieldName('path');
      if (!path || path.namedChildren.filter((c) => c?.type === 'member_path_elem').length !== 1 || e.childForFieldName('object') || e.childForFieldName('slice')) return undefined;
      const t = this.expectedType(file, e);
      const d = t && deref(t);
      return d?.k === 'enum' ? d.decl : undefined;
    } finally {
      this.busy.delete(key);
    }
  }

  // ------------------------------------------------------------ helpers

  /** The declaration whose name is at `name`'s position. */
  declAt(file: FileId, name: Node | null): DeclSym | undefined {
    if (!name) return undefined;
    const s = this.r.index.file(file)!.summary;
    const row = s.decls.findIndex((d) => d.nameStart === name.startIndex);
    return row >= 0 ? { file, row } : undefined;
  }

  /** The function whose body contains `offset`. */
  enclosingFunction(file: FileId, offset: number): DeclSym | undefined {
    const s = this.r.index.file(file)!.summary;
    for (let sc = this.r.scopeAt(file, offset); sc >= 0; sc = s.scopes[sc]!.parent) {
      const scope = s.scopes[sc]!;
      if (scope.kind === 'function' && scope.decl >= 0) return { file, row: scope.decl };
      if (scope.kind !== 'block' && scope.kind !== 'foreach' && scope.kind !== 'repeat' && scope.kind !== 'function') return undefined;
    }
    return undefined;
  }

  /** The type a data type node names (for coverpoint types). */
  typeOfTypeNode(file: FileId, t: Node): Ty {
    const text = t.text.trim();
    if (t.type === 'integer_type' || /^(int|bit|bool|float32|float64)\b/.test(text)) return this.castType(file, t);
    if (text === 'string') return STRING;
    return this.namedTypeAt(file, t);
  }
}

/** A known type, or undefined. */
function known(t: Ty): Ty | undefined {
  return t.k === 'unknown' ? undefined : t;
}

/** Table 22, binary arithmetic: float64 with a floating-point operand; else the larger width, signed if both are. */
export function arithmetic(a: Ty, b: Ty): Ty {
  if (a.k === 'float' || b.k === 'float') return { k: 'float', bits: 64 };
  if (a.k !== 'int' || b.k !== 'int') return UNKNOWN;
  const bits = a.bits === undefined || b.bits === undefined ? undefined : Math.max(a.bits, b.bits);
  return { k: 'int', bits, signed: a.signed && b.signed };
}

/** `x[i]`: an element of a collection (the value of a map), one bit of an integer (8.6.1, 8.6.2). */
export function indexType(t: Ty): Ty {
  const d = deref(t);
  if (d.k === 'collection') return d.elem;
  if (d.k === 'int') return BIT;
  if (d.k === 'string') return STRING; // a one-character sub-string (8.6.3)
  return UNKNOWN;
}

/** `x[h:l]` or `s[a..b]`: part-selects are unsigned of the range's width (Table 21); sub-strings are strings. */
function sliceType(t: Ty, slice: Node): Ty {
  if (t.k === 'string') return STRING;
  if (t.k !== 'int') return UNKNOWN;
  const h = Number(slice.childForFieldName('high')?.text);
  const l = Number(slice.childForFieldName('low')?.text);
  return { k: 'int', bits: Number.isInteger(h) && Number.isInteger(l) ? Math.abs(h - l) + 1 : undefined, signed: false };
}

/** The element before `elem` in its `hierarchical_id`. */
function previousElem(elem: Node): Node | null {
  for (let s = elem.previousNamedSibling; s; s = s.previousNamedSibling) if (s.type === 'member_path_elem') return s;
  return null;
}
