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
 * Type checks of one file (design 12), on top of the expression typer:
 * names in expressions that resolve to nothing, members a type does not
 * have, values given where their type does not fit (Table 23's
 * assignment-like contexts), calls with the wrong number of arguments,
 * `return` forms, void calls used as values, and conditions that must be
 * `bool`. Only what the LRM makes illegal is an error; the rest are
 * warnings. Nothing is reported about a value whose type is unknown.
 */

import { isDecl, type DeclSym, type FileId, type Sym } from './projectIndex';
import type { CheckOptions, IndexProblem } from './checks';
import { builtinMethod, builtinMethods, conversion, deref, fits, literalType, typeName, type Ty } from './types';
import { indexType, type CallTarget, type Typer } from './typer';
import { RefFlag, Role, lineCol } from '../walker/summary';
import type { Node } from '../walker/parser';

export type TypeProblemCode =
  | 'unresolved-name' | 'unknown-member' | 'type-mismatch' | 'needs-cast' | 'narrowing'
  | 'call-arity' | 'output-argument' | 'void-value' | 'return-value' | 'default-order'
  | 'condition-type' | 'operator-type';

/** Roles whose names are values (types, imports and the like are checked by checks.ts). */
const VALUE_ROLES = new Set<Role>([Role.READ, Role.WRITE, Role.READ_WRITE, Role.CALL, Role.TRAVERSE_HANDLE, Role.BIND, Role.STEP]);

/** Conditions the LRM requires to be `bool`, by statement, with the clause. */
const BOOL_REQUIRED: Record<string, string> = {
  activity_repeat_stmt: '11.4.2 a',
  activity_if_else_stmt: '11.4.5 a',
  procedural_repeat_stmt: '20.7.7 a',
  procedural_if_else_stmt: '20.7.9',
};

export function checkTypes(typer: Typer, file: FileId, opts: CheckOptions = {}): IndexProblem[] {
  return new TypeChecker(typer, file, opts).run();
}

class TypeChecker {
  private readonly out: IndexProblem[] = [];
  private readonly missing: 1 | 4;

  constructor(private readonly t: Typer, private readonly file: FileId, opts: CheckOptions) {
    this.missing = opts.partial ? 4 : 1;
  }

  private get r() {
    return this.t.r;
  }

  private get s() {
    return this.r.index.file(this.file)!.summary;
  }

  private add(start: number, end: number, severity: IndexProblem['severity'], code: TypeProblemCode, message: string): void {
    this.out.push({ start, end, severity, code: code as IndexProblem['code'], message });
  }

  private name(t: Ty): string {
    return typeName(t, (d) => this.r.decl(d).name);
  }

  run(): IndexProblem[] {
    this.names();
    const tree = this.t.tree(this.file);
    if (tree) this.visit(tree.rootNode);
    return this.out.sort((a, b) => a.start - b.start || a.end - b.end);
  }

  // ------------------------------------------------------------ names

  private names(): void {
    const refs = this.s.refs;
    for (let i = 0; i < refs.length; i++) {
      const role = refs.role[i]! as Role;
      if (!VALUE_ROLES.has(role) || this.inRepaired(refs.start[i]!)) continue;
      if (role === Role.STEP && refs.flags[i]! & RefFlag.NS) continue; // a type or package step: checks.ts
      if (this.r.resolveRef(this.file, i).length) continue;
      if (this.r.inUnresolvedTraversal(this.file, refs.head[i]!)) continue; // may name a field of the unknown action
      const name = this.s.strings[refs.name[i]!]!;
      const head = refs.head[i] === i;
      const object = head ? this.t.objectTypeAt(this.file, refs.start[i]!) : undefined;
      if (head && !object) {
        if (refs.flags[i]! & (RefFlag.SUPER | RefFlag.THIS | RefFlag.GLOBAL)) continue;
        if (this.insideIncomplete(refs.scope[i]!)) continue; // may be inherited from the unresolved supertype
        this.add(refs.start[i]!, refs.end[i]!, this.missing, 'unresolved-name', this.unknownName(i, name));
        continue;
      }
      const prev = object ? [] : this.r.resolveRef(this.file, i - 1);
      if (!object && !prev.length) continue; // reported at the element before
      if (!object && refs.flags[i - 1]! & RefFlag.NS) {
        const ns = prev[0]!;
        const where = isDecl(ns) ? `${this.r.decl(ns).kind} ${this.r.decl(ns).name}` : 'pkg' in ns ? `package ${ns.pkg || '(global)'}` : ns.builtin;
        this.add(refs.start[i]!, refs.end[i]!, this.missing, 'unresolved-name', `'${name}' is not declared in ${where}.`);
        continue;
      }
      const d = deref(object ?? this.receiverType(prev[0]!, refs.flags[i - 1]!));
      if (d.k === 'unknown') continue;
      if (d.k === 'string' || d.k === 'collection') {
        const m = builtinMethod(d, name);
        if (m) {
          if (!(refs.flags[i]! & RefFlag.CALLED)) this.add(refs.start[i]!, refs.end[i]!, 1, 'unknown-member', `'${name}' is a method of ${this.name(d)}; call it: ${name}(${m.params.map((p) => p.name).join(', ')}) (LRM ${m.clause}).`);
          continue;
        }
        const list = builtinMethods(d);
        this.add(refs.start[i]!, refs.end[i]!, 1, 'unknown-member', `${this.name(d)} has no method '${name}'; its methods are ${list.map((x) => x.name).join(', ')} (LRM ${list[0]?.clause ?? '7.9'}).`);
        continue;
      }
      if (d.k === 'user' || d.k === 'enum') {
        if (this.incomplete(d.decl)) continue; // its supertype is unresolved: reported there
        if (object && this.r.typeMember(d.decl, name, { file: this.file, scope: refs.scope[i]!, offset: refs.start[i]! }).length) continue;
        this.add(refs.start[i]!, refs.end[i]!, this.missing, 'unknown-member', `'${name}' is not a member of ${this.r.decl(d.decl).kind} ${this.r.decl(d.decl).name}: not in its definition, its visible extensions or its supertypes (LRM 18.3 b).`);
        continue;
      }
      this.add(refs.start[i]!, refs.end[i]!, 1, 'unknown-member', `A value of type ${this.name(d)} has no members, so '.${name}' cannot follow it.`);
    }
  }

  /** Whether a type, or a type it derives from, names a supertype that does not resolve. */
  private incomplete(type: DeclSym, depth = 0): boolean {
    const d = this.r.decl(type);
    if (!d.super || depth > 16) return false;
    const sup = this.r.supertypes(type);
    return !sup.length || sup.some((x) => this.incomplete(x, depth + 1));
  }

  /** Whether a scope is inside a type with an unresolved supertype, or an extension of a type that does not resolve. */
  private insideIncomplete(scope: number): boolean {
    const scopes = this.s.scopes;
    for (let sc = scope; sc >= 0; sc = scopes[sc]!.parent) {
      const k = scopes[sc]!.kind;
      if (k !== 'component' && k !== 'action' && k !== 'struct' && k !== 'monitor' && k !== 'extend') continue;
      const type = this.r.typeOfScope(this.file, sc);
      if (!type || this.incomplete(type)) return true;
    }
    return false;
  }

  private inRepaired(offset: number): boolean {
    const rep = this.s.repaired;
    return !!rep?.some(([a, b]) => offset >= a && offset < b);
  }

  /** The type of a chain element as the next element sees it (indexed, called). */
  private receiverType(sym: Sym, flags: number): Ty {
    // A type before `.` (`A_a.f` in an object binding, 16.4): its members.
    if (isDecl(sym) && this.t.isTypeDecl(sym)) return this.t.tyOfTypeDecl(sym);
    let t = this.t.tyOfSym(sym);
    if (flags & RefFlag.INDEXED) t = indexType(t);
    return t;
  }

  private unknownName(row: number, name: string): string {
    const items = this.enumItemsNamed(name);
    if (items.length) {
      const e = items[0]!;
      return `'${name}' is not declared in this scope. It is an item of enum ${e}: where no ${e} value is expected, write ${e}::${name} (LRM 7.5 i, 8.4.3).`;
    }
    void row;
    return `'${name}' is not declared in this scope or any enclosing one, nor imported into it (LRM 18.3).`;
  }

  /** Names of the enums that have an item `name`, from every file. */
  private enumItemsNamed(name: string): string[] {
    const out = new Set<string>();
    for (const f of this.r.index.allFiles()) {
      f.summary.decls.forEach((d, row) => {
        if (d.kind !== 'enumItem' || d.name !== name) return;
        const sc = f.summary.scopes[d.scope]!;
        const e: DeclSym | undefined = sc.kind === 'enum' && sc.decl >= 0 ? { file: f.id, row: sc.decl } : this.r.typeOfScope(f.id, d.scope);
        if (e && this.r.isActive({ file: f.id, row })) out.add(this.r.decl(e).name);
      });
    }
    return [...out];
  }

  // ------------------------------------------------------------ tree checks

  private visit(n: Node): void {
    switch (n.type) {
      case 'procedural_assignment_stmt':
        if (n.childForFieldName('operator')?.text === '=') this.into(n.childForFieldName('right'), this.t.typeOf(this.file, n.childForFieldName('left')), 'the assignment target');
        break;
      case 'data_instantiation':
      case 'procedural_data_instantiation': {
        const v = n.childForFieldName('value');
        const d = v && this.t.declAt(this.file, n.childForFieldName('name'));
        if (v && d) this.into(v, this.t.tyOfSym(d), `'${this.r.decl(d).name}'`);
        break;
      }
      case 'function_parameter':
      case 'value_param_decl': {
        const v = n.childForFieldName('default');
        const d = v && this.t.declAt(this.file, n.childForFieldName('name'));
        if (v && d) this.into(v, this.t.tyOfSym(d), `parameter '${this.r.decl(d).name}'`);
        break;
      }
      case 'function_parameter_list_prototype':
        this.defaultOrder(n);
        break;
      case 'procedural_return_stmt':
        this.returnStmt(n);
        break;
      case 'function_call':
        this.call(n, n);
        break;
      case 'member_path_elem':
        if (n.childForFieldName('arguments')) this.call(n, n);
        break;
      case 'binary_expression':
        this.binary(n);
        break;
    }
    const clause = BOOL_REQUIRED[n.type];
    if (clause) this.condition(n.childForFieldName('condition'), true, clause);
    if (n.type === 'if_constraint_item' || n.type === 'implication_constraint_item') this.condition(n.childForFieldName('condition'), false, '13.1.6');
    if (n.type === 'expression_constraint_item') this.condition(n.namedChildren.find((c) => !!c && !c.type.includes('comment')) ?? null, false, '13.1.5');
    if (n.type !== 'function_call' && n.type !== 'member_path_elem' && n.type !== 'procedural_void_function_call_stmt') this.voidOperands(n);
    for (const c of n.namedChildren) if (c) this.visit(c);
  }

  /** A value given where `target` is expected (Table 23). */
  private into(value: Node | null, target: Ty, what: string): void {
    if (!value || value.hasError) return;
    const source = this.t.typeOf(this.file, value);
    if (source.k === 'void') return; // reported as a void value
    const c = conversion(target, source, (a, b) => this.t.isSubtype(a, b));
    if (c === 'ok') return;
    const tn = this.name(target);
    const sn = this.name(source);
    if (c === 'none') {
      this.add(value.startIndex, value.endIndex, 1, 'type-mismatch', `A ${sn} value cannot be given to ${what}, of type ${tn}: there is no conversion between them (LRM 7.12).`);
    } else if (c === 'cast') {
      this.add(value.startIndex, value.endIndex, 2, 'needs-cast', `A ${sn} value given to ${what}, of type ${tn}, needs an explicit cast: (${tn})(...). Only numeric types convert without one (LRM 7.12 a, c).`);
    } else if (!this.constantFits(value, target)) {
      this.add(value.startIndex, value.endIndex, 2, 'narrowing', `A ${sn} value given to ${what}, of type ${tn}, loses its upper bits: it is truncated to the target's width (LRM 8.7.2).`);
    }
  }

  /** A literal (or a negated one) whose value fits the target is not narrowed. */
  private constantFits(value: Node, target: Ty): boolean {
    let n = value;
    let negate = false;
    while (n.type === 'paren_expression' && n.namedChildCount === 1) n = n.namedChild(0)!;
    if (n.type === 'unary_expression' && n.childForFieldName('operator')?.type === '-') {
      negate = true;
      n = n.childForFieldName('argument') ?? n;
    }
    if (n.type !== 'integer_number' && n.type !== 'based_number') return false;
    const v = literalType(n.text.replace(/\s+/g, '')).value;
    return v !== undefined && fits(negate ? -v : v, target);
  }

  private call(node: Node, call: Node): void {
    const target = this.t.callTarget(this.file, call);
    const list = call.childForFieldName('arguments');
    if (!target || !list || list.hasError) return;
    const args = list.namedChildren.filter((c): c is Node => !!c && !c.type.includes('comment'));
    this.arity(node, target, args);
    args.forEach((a, i) => {
      const p = target.params[Math.min(i, target.params.length - 1)];
      if (!p || (i >= target.params.length && !target.varargs)) return;
      if ((p.dir === 'output' || p.dir === 'inout') && a.type !== 'ref_path') {
        this.add(a.startIndex, a.endIndex, 1, 'output-argument', `Parameter '${p.name}' is ${p.dir}, so its argument must be a variable or field the call can write, not an expression (LRM 20.2.2).`);
        return;
      }
      if (i < target.params.length) this.into(a, p.type, `parameter '${p.name}'`);
    });
  }

  private arity(node: Node, target: CallTarget, args: Node[]): void {
    const name = target.fn ? this.r.decl(target.fn).name : target.builtin?.name ?? 'the function';
    const required = target.params.filter((p) => p.default === undefined).length;
    const fixed = target.varargs ? target.params.length - 1 : target.params.length;
    const at = node.childForFieldName('arguments') ?? node;
    if (args.length < Math.min(required, fixed)) {
      const missing = target.params.slice(args.length).filter((p) => p.default === undefined).map((p) => `'${p.name}'`);
      this.add(at.startIndex, at.endIndex, 1, 'call-arity', `${name}() needs ${required} argument${required === 1 ? '' : 's'} but gets ${args.length}: ${missing.join(', ')} ${missing.length === 1 ? 'has' : 'have'} no default value (LRM 20.2.4).`);
    } else if (!target.varargs && args.length > target.params.length) {
      this.add(at.startIndex, at.endIndex, 1, 'call-arity', `${name}() takes ${target.params.length} argument${target.params.length === 1 ? '' : 's'} but gets ${args.length}.`);
    }
  }

  /** 20.2.4 b: after a parameter with a default, all parameters need defaults. */
  private defaultOrder(list: Node): void {
    let seen = false;
    for (const p of list.namedChildren) {
      if (!p || p.type !== 'function_parameter') continue;
      const name = p.childForFieldName('name');
      if (p.childForFieldName('default')) seen = true;
      else if (seen && name) this.add(name.startIndex, name.endIndex, 1, 'default-order', `Parameter '${name.text}' follows a parameter with a default value, so it needs one too (LRM 20.2.4 b).`);
    }
  }

  private returnStmt(n: Node): void {
    const fn = this.t.enclosingFunction(this.file, n.startIndex);
    if (!fn) return;
    const returns = this.t.tyOfTypeRef(this.r.fromDecl(fn), this.r.decl(fn).type, fn.owner);
    const value = n.childForFieldName('value');
    const name = this.r.decl(fn).name;
    if (returns.k === 'void' && value) {
      this.add(value.startIndex, value.endIndex, 1, 'return-value', `${name}() returns void, so its return statement takes no value (LRM 20.7.5).`);
    } else if (returns.k !== 'void' && returns.k !== 'unknown' && !value) {
      this.add(n.startIndex, n.endIndex, 1, 'return-value', `${name}() returns ${this.name(returns)}, so its return statement needs a value (LRM 20.7.5).`);
    } else if (value) {
      this.into(value, returns, `the return value of ${name}()`);
    }
  }

  /** 20.2.7: a void function call is a statement, never an operand. */
  private voidOperands(n: Node): void {
    for (const c of n.namedChildren) {
      if (!c || c.hasError || (c.type !== 'ref_path' && c.type !== 'function_call')) continue;
      if (n.type === 'cast_expression' && n.childForFieldName('type')?.text === 'void') continue;
      if (n.type === 'procedural_void_function_call_stmt' || n.type === 'hierarchical_id' || n.type === 'ref_path') continue;
      const t = this.t.typeOf(this.file, c);
      if (t.k === 'void') this.add(c.startIndex, c.endIndex, 1, 'void-value', `${c.text.replace(/\s+/g, ' ').slice(0, 60)} returns no value (void), so it can only be called as a statement on its own (LRM 20.2.7).`);
    }
  }

  private condition(c: Node | null, required: boolean, clause: string): void {
    if (!c || c.hasError) return;
    if (c.type === 'value_list_literal' && c.parent?.type === 'expression_constraint_item') {
      // `with {a == 0};` reads as a value list literal: its items are the constraints.
      for (const item of c.namedChildren) if (item && !item.type.includes('comment')) this.condition(item, required, clause);
      return;
    }
    const t = deref(this.t.typeOf(this.file, c));
    if (t.k === 'unknown' || t.k === 'bool') return;
    this.add(c.startIndex, c.endIndex, required ? 1 : 2, 'condition-type', required
      ? `This condition is ${this.name(t)}, but it must be bool (LRM ${clause}). Compare it explicitly, for example \`!= 0\`.`
      : `This constraint is ${this.name(t)}, not a bool expression; a constraint holds when its expression is true (LRM ${clause}). Compare it explicitly, for example \`!= 0\`.`);
  }

  /** Arithmetic on values that are not numbers, and comparisons of values that do not convert. */
  private binary(n: Node): void {
    const op = n.childForFieldName('operator')?.type ?? '';
    const l = n.childForFieldName('left');
    const r = n.childForFieldName('right');
    if (!l || !r || n.hasError) return;
    const a = deref(this.t.typeOf(this.file, l));
    const b = deref(this.t.typeOf(this.file, r));
    if (a.k === 'unknown' || b.k === 'unknown' || a.k === 'void' || b.k === 'void') return;
    if (['+', '-', '*', '/', '%', '**', '<<', '>>', '<', '<=', '>', '>='].includes(op)) {
      const bad = [a, b].find((x) => x.k !== 'int' && x.k !== 'float');
      if (bad) this.add(n.startIndex, n.endIndex, 2, 'operator-type', `'${op}' is defined for numeric operands (LRM 8.5, Table 22), but this operand is ${this.name(bad)}.`);
      return;
    }
    if (op === '==' || op === '!=') {
      const reference = (x: Ty) => x.k === 'user' || x.k === 'ref' || x.k === 'chandle' || x.k === 'null';
      if ((a.k === 'null' && reference(b)) || (b.k === 'null' && reference(a))) return; // a reference compared with null (7.10)
      const c = conversion(a, b, (x, y) => this.t.isSubtype(x, y));
      const c2 = conversion(b, a, (x, y) => this.t.isSubtype(x, y));
      if (c === 'none' && c2 === 'none') this.add(n.startIndex, n.endIndex, 2, 'operator-type', `Compares ${this.name(a)} with ${this.name(b)}, which do not convert into each other (LRM 8.5.3, 7.12).`);
      else if (c === 'cast' && c2 === 'cast') this.add(n.startIndex, n.endIndex, 2, 'operator-type', `Compares ${this.name(a)} with ${this.name(b)}: one needs an explicit cast to the other's type (LRM 7.12 a).`);
    }
  }
}

/** `path:line` of a node, for messages that point elsewhere. */
export function nodeLine(t: Typer, file: FileId, offset: number): number {
  return lineCol(t.r.index.file(file)!.summary, offset).line + 1;
}
