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
 * Semantic checks of one file: what the LRM makes illegal beyond names and
 * types. Each message says what is wrong, the rule with its clause, and how
 * to fix it. Checks fire only on names that resolve, so a partial project
 * gives no false reports.
 *
 * - writes to constants: const and static const fields, const parameters,
 *   enum items and template parameters, foreach and repeat indexes, the
 *   elements of constant aggregates, modifying methods of constant
 *   collections (7.1, 7.9, 20.2.3, 20.7.6, 20.7.8);
 * - writes to component data fields outside init_down and init_up, and to
 *   mutable component fields from target execs (9.1.4.1 e, 9.1.6);
 * - static component members reached through comp, and non-static component
 *   members used from a struct declared in the component (9.1.4.1 f, g);
 * - mutable on a component instance or instance reference (9.1.6 b);
 * - exec kinds in types that do not have them, header and declaration execs
 *   written as procedural code, target templates for solve execs (20.1.2, 20.5);
 * - solve functions called from target execs, target functions from solve
 *   execs (20.2.1.3).
 */

import type { CheckOptions, IndexProblem } from './checks';
import { isBuiltin, isDecl, type DeclSym, type FileId, type Sym } from './projectIndex';
import type { Typer } from './typer';
import { builtinMethod, deref } from './types';
import type { Node } from '../walker/parser';
import { Mod, RefFlag, Role, type Decl, type Scope } from '../walker/summary';

export type SemanticProblemCode =
  | 'const-write' | 'component-field-write' | 'mutable-target-write'
  | 'static-via-comp' | 'component-member-in-struct' | 'mutable-instance'
  | 'exec-kind' | 'exec-template' | 'function-platform';

/** Exec kinds run on the solve platform and on the target (20.5, 20.2.1.3). */
/** Exec kinds run on the solve platform, and on the target platform (20.1.2, 20.2.1). */
export const SOLVE_EXECS: ReadonlySet<string> = new Set(['init_down', 'init_up', 'pre_solve', 'post_solve', 'pre_body']);
export const TARGET_EXECS: ReadonlySet<string> = new Set(['body', 'run_start', 'run_end', 'header', 'declaration']);

const FLOW_AND_STRUCT = ['action', 'struct', 'buffer', 'stream', 'state', 'resource'];
/** Where each exec kind is valid (20.1.2). */
const EXEC_OWNERS: Record<string, { owners: string[]; where: string }> = {
  init_down: { owners: ['component'], where: 'components' },
  init_up: { owners: ['component'], where: 'components' },
  pre_solve: { owners: FLOW_AND_STRUCT, where: 'actions, flow and resource objects and structs' },
  post_solve: { owners: FLOW_AND_STRUCT, where: 'actions, flow and resource objects and structs' },
  pre_body: { owners: FLOW_AND_STRUCT, where: 'actions, flow and resource objects and structs' },
  body: { owners: ['action'], where: 'actions' },
  header: { owners: ['component', ...FLOW_AND_STRUCT], where: 'components, actions, flow and resource objects and structs' },
  declaration: { owners: ['component', ...FLOW_AND_STRUCT], where: 'components, actions, flow and resource objects and structs' },
  run_start: { owners: ['component', ...FLOW_AND_STRUCT], where: 'components, actions, flow and resource objects and structs' },
  run_end: { owners: ['component', ...FLOW_AND_STRUCT], where: 'components, actions, flow and resource objects and structs' },
};

/** Built-in methods that change their collection (7.9.2 to 7.9.5). */
const MODIFYING = new Set(['clear', 'delete', 'insert', 'pop_back', 'pop_front', 'push_back', 'push_front', 'shuffle']);

const TYPE_SCOPES = new Set(['component', 'action', 'struct', 'monitor', 'extend', 'covergroup', 'annotation', 'enum', 'importClass']);

export function checkSemantics(typer: Typer, file: FileId, _opts: CheckOptions = {}): IndexProblem[] {
  return new SemanticChecker(typer, file).run();
}

class SemanticChecker {
  private readonly out: IndexProblem[] = [];

  constructor(
    private readonly t: Typer,
    private readonly file: FileId,
  ) {}

  private get r() {
    return this.t.r;
  }

  private get s() {
    return this.r.index.file(this.file)!.summary;
  }

  private add(start: number, end: number, code: SemanticProblemCode, message: string): void {
    this.out.push({ start, end, severity: 1, code, message });
  }

  run(): IndexProblem[] {
    this.writes();
    this.compAccess();
    this.mutableInstances();
    this.execs();
    this.calls();
    return this.out.sort((a, b) => a.start - b.start);
  }

  // ------------------------------------------------------------ helpers

  private sym(row: number): Sym | undefined {
    return this.r.resolveRef(this.file, row)[0];
  }

  private scopeOf(s: DeclSym): Scope | undefined {
    return this.r.index.file(s.file)!.summary.scopes[this.r.decl(s).scope];
  }

  /** The type a scope belongs to, with its kind (an extension counts as the kind it extends). */
  private ownerOf(file: FileId, scope: number): { kind: string; name: string } | undefined {
    const scopes = this.r.index.file(file)!.summary.scopes;
    for (let i = scope; i >= 0; i = scopes[i]!.parent) {
      const sc = scopes[i]!;
      if (!TYPE_SCOPES.has(sc.kind)) continue;
      if (sc.kind === 'extend') return { kind: sc.detail ?? 'extend', name: '' };
      const d = sc.decl >= 0 ? this.r.decl({ file, row: sc.decl }) : undefined;
      return { kind: d?.kind ?? sc.kind, name: d?.name ?? '' };
    }
    return undefined;
  }

  /** The exec block a scope sits in, unless a function body comes first (its callers are unknown). */
  private execOf(scope: number): Scope | undefined {
    const scopes = this.s.scopes;
    for (let i = scope; i >= 0; i = scopes[i]!.parent) {
      const k = scopes[i]!.kind;
      if (k === 'exec') return scopes[i];
      if (k === 'function' || TYPE_SCOPES.has(k)) return undefined;
    }
    return undefined;
  }

  private isComponentMember(s: DeclSym): boolean {
    const sc = this.scopeOf(s);
    return sc !== undefined && (sc.kind === 'component' || (sc.kind === 'extend' && sc.detail === 'component'));
  }

  private isComponentInstance(s: DeclSym): boolean {
    const t = deref(this.t.tyOfSym(s));
    return t.k === 'user' && this.r.decl(t.decl).kind === 'component';
  }

  private isAggregate(s: Sym): boolean {
    const t = deref(this.t.tyOfSym(s));
    return t.k === 'collection' || (t.k === 'user' && this.r.decl(t.decl).kind === 'struct');
  }

  // ------------------------------------------------------------ writes

  /** Every write: an assignment target, and the receiver of a modifying collection method. */
  private writes(): void {
    const refs = this.s.refs;
    for (let i = 0; i < refs.length; i++) {
      const role = refs.role[i]! as Role;
      if (role === Role.WRITE || role === Role.READ_WRITE) this.write(refs.head[i]!, i, '');
      else if (role === Role.CALL && refs.head[i] !== i && !(refs.flags[i - 1]! & RefFlag.NS)) {
        const name = this.s.strings[refs.name[i]!]!;
        if (!MODIFYING.has(name) || this.r.resolveRef(this.file, i).length) continue;
        const recv = this.sym(i - 1);
        if (!recv) continue;
        let t = deref(this.t.tyOfSym(recv));
        if (refs.flags[i - 1]! & RefFlag.INDEXED) t = t.k === 'collection' ? deref(t.elem) : t;
        if (t.k === 'collection' && builtinMethod(t, name)) this.write(refs.head[i]!, i - 1, name);
      }
    }
  }

  /** A write to the chain `head..last` (by `method`, a modifying method, when given). */
  private write(head: number, last: number, method: string): void {
    const refs = this.s.refs;
    const start = refs.start[head]!;
    const end = method ? refs.end[last + 1]! : refs.end[last]!;
    for (let k = head; k <= last; k++) {
      const s = this.sym(k);
      if (!s || !isDecl(s)) continue;
      const why = this.constant(s, k < last || !!method);
      if (why) {
        this.add(start, end, 'const-write', why);
        return;
      }
    }
    for (let k = head; k <= last; k++) {
      const s = this.sym(k);
      if (s && isDecl(s) && this.isComponentMember(s) && !this.isComponentInstance(s) && !(this.r.decl(s).mods & Mod.CONST)) {
        this.componentWrite(start, end, s, refs.scope[last]!);
        return;
      }
    }
  }

  /** Why a declaration cannot be written (`through`: an element or the contents of it are), or undefined. */
  private constant(s: DeclSym, through: boolean): string | undefined {
    const d = this.r.decl(s);
    const name = `'${d.name}'`;
    if (d.kind === 'parameter' && d.mods & Mod.CONST) {
      return `${name} is a const parameter: it and its elements cannot be changed in the function body (LRM 20.2.3). Copy it into a local variable to change the copy.`;
    }
    if (through) {
      // The elements of a constant aggregate are constants too (7.1); a constant collection cannot be changed (7.9).
      if ((d.mods & Mod.CONST || d.kind === 'constField') && this.isAggregate(s)) {
        return `${name} is a constant, so its elements and contents are constants too: they can be read but not changed (LRM 7.1, 7.9). Copy it into a variable to change the copy.`;
      }
      return undefined;
    }
    if (d.mods & Mod.CONST || d.kind === 'constField') {
      const what = d.mods & Mod.STATIC || d.kind === 'constField' ? 'a static constant' : 'a constant';
      return `${name} is ${what}: its value can be read but not changed (LRM 7.1). Remove this assignment, or declare ${name} without const if it must change.`;
    }
    if (d.kind === 'enumItem') return `${name} is an enum item, a named constant: it cannot be assigned (LRM 7.5 a, 7.1). Assign it to a variable of its enum type instead.`;
    if (d.kind === 'templateParam') return `${name} is a template parameter, a named constant: it cannot be assigned (LRM 8.2, 7.1). Copy it into a variable to change the copy.`;
    if (d.kind === 'index' || d.kind === 'iterator') {
      const loop = this.r.index.file(s.file)!.summary.scopes[d.scope]?.kind;
      if (loop === 'repeat') return `${name} is the index of a repeat loop: it is read-only in the loop body (LRM 20.7.6 c). Copy it into a variable to change the copy.`;
      if (loop === 'foreach') return `${name} is ${d.kind === 'index' ? 'the index' : 'the iterator'} of a foreach loop: it is read-only in the loop body (LRM 20.7.8 g). Copy it into a variable to change the copy.`;
    }
    return undefined;
  }

  /** A component data field written from `scope` (9.1.4.1 e, 9.1.6). */
  private componentWrite(start: number, end: number, field: DeclSym, scope: number): void {
    const exec = this.execOf(scope);
    if (!exec) return; // a function body or something that cannot write: the callers decide
    const kind = exec.detail ?? '';
    const d = this.r.decl(field);
    const name = `'${d.name}'`;
    if (d.mods & Mod.MUTABLE) {
      if (TARGET_EXECS.has(kind)) {
        this.add(start, end, 'mutable-target-write', `${name} is a mutable component field: it may change only on the solve platform, never from a target exec block such as exec ${kind} (LRM 9.1.6). Change it in a pre_solve, post_solve or pre_body exec, or in a solve function.`);
      }
      return;
    }
    if (kind === 'init_down' || kind === 'init_up') return;
    this.add(start, end, 'component-field-write', `${name} is a component data field: it is fixed once the component tree is built, so only exec init_down and init_up blocks may set it (LRM 9.1.4.1 d, e). Declare it mutable if it must change while the scenario is solved (LRM 9.1.6).`);
  }

  // ------------------------------------------------------------ component members

  private compAccess(): void {
    const refs = this.s.refs;
    for (let i = 0; i < refs.length; i++) {
      if (refs.head[i] !== i) {
        // `comp.MAX` where MAX is static (9.1.4.1 f)
        if (refs.flags[i - 1]! & RefFlag.NS) continue;
        const prev = this.sym(i - 1);
        if (!prev || !isBuiltin(prev) || prev.builtin !== 'comp') continue;
        const s = this.sym(i);
        if (!s || !isDecl(s)) continue;
        const d = this.r.decl(s);
        if (d.mods & Mod.STATIC || d.kind === 'constField') {
          const owner = this.ownerOf(s.file, d.scope)?.name || 'the component';
          this.add(refs.start[i - 1]!, refs.end[i]!, 'static-via-comp', `'${d.name}' is a static member of component ${owner}: it cannot be reached through comp (LRM 9.1.4.1 f). Write ${owner}::${d.name} instead.`);
        }
        continue;
      }
      // A bare name in a struct declared in a component, naming a non-static member of it (9.1.4.1 g).
      const flags = refs.flags[i]!;
      if (flags & (RefFlag.THIS | RefFlag.SUPER | RefFlag.GLOBAL | RefFlag.NS)) continue;
      const role = refs.role[i]! as Role;
      if (role === Role.TYPE || role === Role.IMPORT || role === Role.EXTEND || role === Role.SUPER || role === Role.ANNOTATION) continue;
      const s = this.sym(i);
      if (!s || !isDecl(s) || !this.isComponentMember(s)) continue;
      const d = this.r.decl(s);
      if (d.mods & Mod.STATIC || d.kind === 'constField' || TYPE_KIND.has(d.kind) || d.kind === 'enumItem') continue;
      const inside = this.ownerOf(this.file, refs.scope[i]!);
      if (inside?.kind !== 'struct') continue;
      const comp = this.ownerOf(s.file, d.scope)?.name || 'the component';
      this.add(refs.start[i]!, refs.end[i]!, 'component-member-in-struct', `'${d.name}' is a non-static member of component ${comp}, and a struct declared in a component cannot refer to those (LRM 9.1.4.1 g). Give struct ${inside.name} a field for the value, or make '${d.name}' static const.`);
    }
  }

  private mutableInstances(): void {
    this.s.decls.forEach((d, row) => {
      if (!(d.mods & Mod.MUTABLE)) return;
      const s = { file: this.file, row };
      if (!this.isComponentMember(s)) return;
      // (`mutable instance ref` cannot be written: the grammar takes one qualifier.)
      if (this.isComponentInstance(s) && d.type?.k !== 'ref') {
        this.add(d.nameStart, d.nameEnd, 'mutable-instance', `'${d.name}' is a component instance: mutable cannot be applied to component fields or instance references (LRM 9.1.6 b). Mark the fields inside the component mutable instead.`);
      }
    });
  }

  // ------------------------------------------------------------ exec blocks

  private execs(): void {
    const tree = this.t.treeOf(this.file);
    this.s.scopes.forEach((sc) => {
      if (sc.kind !== 'exec' || sc.detail === 'file') return;
      const kind = sc.detail ?? '';
      const owner = this.ownerOf(this.file, sc.parent);
      const node = tree?.rootNode.descendantForIndex(sc.start, sc.start);
      let exec: Node | null | undefined = node;
      while (exec && exec.type !== 'exec_block' && exec.type !== 'target_code_exec_block') exec = exec.parent;
      const kw = exec?.childForFieldName('kind');
      const at = kw ? { start: kw.startIndex, end: kw.endIndex } : { start: sc.start, end: Math.min(sc.end, sc.start + 4) };
      const rule = EXEC_OWNERS[kind];
      if (rule && owner && owner.kind !== 'monitor' && !rule.owners.includes(owner.kind)) {
        const fix = kind === 'init_down' || kind === 'init_up' ? ' Use exec pre_solve or post_solve here.' : owner.kind === 'component' ? ' In a component, set fields in exec init_down or init_up.' : '';
        this.add(at.start, at.end, 'exec-kind', `exec ${kind} is not valid in ${article(owner.kind)}: it is valid only in ${rule.where} (LRM 20.1.2).${fix}`);
        return;
      }
      if (!exec) return;
      if (exec.type === 'exec_block' && (kind === 'header' || kind === 'declaration')) {
        this.add(at.start, at.end, 'exec-template', `exec ${kind} can only be a target code template, not procedural code (LRM 20.1.2). Write it as exec ${kind} C = """ ... """;`);
      } else if (exec.type === 'target_code_exec_block' && SOLVE_EXECS.has(kind)) {
        this.add(at.start, at.end, 'exec-template', `exec ${kind} runs on the solve platform and cannot be a target template: templates are for target execs (body, run_start, run_end, header, declaration) (LRM 20.5). Write this block as procedural code.`);
      }
    });
  }

  /** Solve functions called from target execs and target functions from solve execs (20.2.1.3, 20.1.2). */
  private calls(): void {
    const refs = this.s.refs;
    for (let i = 0; i < refs.length; i++) {
      if (refs.role[i] !== Role.CALL) continue;
      const exec = this.execOf(refs.scope[i]!);
      const kind = exec?.detail ?? '';
      if (!SOLVE_EXECS.has(kind) && !TARGET_EXECS.has(kind)) continue;
      const fns = this.r.resolveRef(this.file, i).filter((s): s is DeclSym => isDecl(s) && this.r.decl(s).kind === 'function');
      const solveOnly = fns.find((f) => this.r.decl(f).mods & Mod.SOLVE);
      const targetOnly = fns.find((f) => this.r.decl(f).mods & Mod.TARGET);
      const name = `'${this.s.strings[refs.name[i]!]!}'`;
      if (solveOnly && TARGET_EXECS.has(kind)) {
        this.add(refs.start[i]!, refs.end[i]!, 'function-platform', `${name} is a solve function, available only while the scenario is solved: it cannot be called from exec ${kind}, a target exec (LRM 20.2.1.3). Call it from a solve exec (pre_solve, post_solve, pre_body) and keep the result in a field.`);
      } else if (targetOnly && SOLVE_EXECS.has(kind)) {
        const tmpl = this.r.decl(targetOnly).detail === 'target template' ? 'a target template function' : 'a target function';
        const clause = (kind === 'init_down' || kind === 'init_up') && tmpl.startsWith('a target template') ? '20.1.2, 20.2.1.3' : '20.2.1.3';
        this.add(refs.start[i]!, refs.end[i]!, 'function-platform', `${name} is ${tmpl}, available only when the test runs: it cannot be called from exec ${kind}, a solve exec (LRM ${clause}). Call it from exec body, run_start or run_end.`);
      }
    }
  }
}

const TYPE_KIND = new Set<Decl['kind']>(['component', 'action', 'struct', 'buffer', 'stream', 'state', 'resource', 'monitor', 'enum', 'typedef', 'covergroup', 'annotation', 'importClass']);

function article(kind: string): string {
  return /^[aeiou]/.test(kind) ? `an ${kind}` : `a ${kind}`;
}
