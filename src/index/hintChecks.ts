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
 * Values against documented hints: a constant assigned to a field, compared
 * with it in a constraint, or passed for a parameter, when the declaration's
 * doc comment gives `@range`, `@min` or `@max` and the value falls outside.
 * Hints are the model writer's intent, not LRM rules, so these are warnings
 * that say where the hint is written.
 *
 * Values against declared domains (`rand int in [1..10] n`): a variable can
 * only hold values in its domain (7.2.1 d, e), so a constraint that compares
 * it with a constant no value of the domain satisfies can never hold, and an
 * assignment of such a constant is wrong. These are errors, but warnings
 * where the constraint may not apply (under `if` or `->`, `soft`, `dynamic`).
 *
 * Only constants are checked: literals, expressions of literals, and named
 * constants with a known value.
 */

import * as path from 'path';
import { isDecl, type DeclSym, type FileId } from './projectIndex';
import type { IndexProblem } from './checks';
import type { Typer } from './typer';
import { foldConst } from '../walker/expressions';
import { hintBroken, hintsOf, type DocTable } from '../walker/docTable';
import type { DocHints } from '../walker/doxygen';
import type { Node } from '../walker/parser';
import { Mod, lineCol, type RangeValue } from '../walker/summary';

export type HintProblemCode = 'hint-range' | 'domain-value';

/** Comparisons a domain can rule out, and the same with its sides swapped. */
const SWAPPED: Record<string, string> = { '==': '==', '<': '>', '<=': '>=', '>': '<', '>=': '<=' };

export function checkHintValues(typer: Typer, file: FileId, text: string, docTableOf: (f: FileId) => DocTable | undefined): IndexProblem[] {
  return new HintChecker(typer, file, text, docTableOf).run();
}

class HintChecker {
  private readonly out: IndexProblem[] = [];
  private byEnd: Map<number, number> | undefined;

  constructor(private readonly t: Typer, private readonly file: FileId, private readonly text: string, private readonly docTableOf: (f: FileId) => DocTable | undefined) {}

  private get r() {
    return this.t.r;
  }

  run(): IndexProblem[] {
    const tree = this.t.tree(this.file);
    if (tree) this.visit(tree.rootNode);
    return this.out.sort((a, b) => a.start - b.start);
  }

  private visit(n: Node): void {
    switch (n.type) {
      case 'procedural_assignment_stmt':
        if (n.childForFieldName('operator')?.text === '=') {
          const target = this.symOf(n.childForFieldName('left'));
          this.into(n.childForFieldName('right'), target, 'assigned to');
          this.inDomain(n.childForFieldName('right'), target, '==', 1, 'cannot be assigned to');
        }
        break;
      case 'expression_constraint_item':
      case 'soft_constraint_item':
        this.constraint(n);
        break;
      case 'default_constraint_item':
        this.inDomain(n.childForFieldName('value'), this.symOf(n.childForFieldName('field')), '==', 1, 'cannot be the default of');
        break;
      case 'binary_expression': {
        const op = n.childForFieldName('operator')?.type;
        if (op === '==') {
          const l = n.childForFieldName('left');
          const r = n.childForFieldName('right');
          const ls = this.symOf(l);
          if (ls) this.into(r, ls, 'compared with');
          else this.into(l, this.symOf(r), 'compared with');
        }
        break;
      }
      case 'function_call':
      case 'member_path_elem':
        if (n.childForFieldName('arguments')) this.call(n);
        break;
    }
    for (const c of n.namedChildren) if (c) this.visit(c);
  }

  /**
   * A constraint item made of comparisons with constants, joined by `&&`
   * (`x == 5;`, `5 < x && x < 9;`): each comparison against the domain of its
   * field, then all those on one field together.
   */
  private constraint(item: Node): void {
    const e = unparen(item.childForFieldName('expression'));
    if (!e) return;
    const severity = this.conditional(item) ? 2 : 1;
    const byField = new Map<string, { sym: DeclSym; lo?: bigint; hi?: bigint; failed: boolean }>();
    for (const c of conjuncts(e)) {
      if (c.type !== 'binary_expression') continue;
      let op = c.childForFieldName('operator')?.type ?? '';
      if (!(op in SWAPPED)) continue;
      let field = c.childForFieldName('left');
      let value = c.childForFieldName('right');
      let sym = this.symOf(field);
      if (!sym) {
        [field, value, op, sym] = [value, field, SWAPPED[op]!, this.symOf(value)];
        if (!sym) continue;
      }
      const v = value && !value.hasError ? this.constOf(value) : undefined;
      if (v === undefined) continue;
      const key = `${sym.file}:${sym.row}`;
      const f = byField.get(key) ?? { sym, failed: false };
      byField.set(key, f);
      if (this.inDomain(value, sym, op, severity, '', c)) f.failed = true;
      // the bounds the comparison puts on the field
      const lo = op === '==' || op === '>=' ? v : op === '>' ? v + 1n : undefined;
      const hi = op === '==' || op === '<=' ? v : op === '<' ? v - 1n : undefined;
      if (lo !== undefined && (f.lo === undefined || lo > f.lo)) f.lo = lo;
      if (hi !== undefined && (f.hi === undefined || hi < f.hi)) f.hi = hi;
    }
    if (e.type !== 'binary_expression' || e.childForFieldName('operator')?.type !== '&&') return;
    for (const f of byField.values()) {
      if (f.failed) continue;
      const t = this.r.declaredType(f.sym);
      const domain = t && (t.k === 'int' || t.k === 'bit') && t.domain?.length ? bounds(t.domain) : [[undefined, undefined] as [undefined, undefined]];
      if (!domain) continue;
      const fits = domain.some(([lo, hi]) => (f.lo === undefined || hi === undefined || f.lo <= hi) && (f.hi === undefined || lo === undefined || lo <= f.hi) && (f.lo === undefined || f.hi === undefined || f.lo <= f.hi));
      if (fits) continue;
      const d = this.r.decl(f.sym);
      const range = `${f.lo ?? ''}..${f.hi ?? ''}`;
      const why = t && (t.k === 'int' || t.k === 'bit') && t.domain?.length ? `and its domain [${domainText(t.domain)}]${this.where(f.sym.file, d.nameStart)} has no value there` : 'which holds no value';
      this.out.push({
        start: e.startIndex,
        end: e.endIndex,
        severity,
        code: 'domain-value',
        message: `${e.text.trim()} can never hold: together these ask '${d.name}' to be in ${range}, ${why}. ${severity === 1 ? 'Solving will fail' : 'If it applies, solving will fail'} (LRM 7.2.1 d, e).`,
      });
    }
  }

  /** Whether a constraint item may not apply: under `if` or `->`, `soft`, or in a `dynamic` constraint. */
  private conditional(item: Node): boolean {
    if (item.type === 'soft_constraint_item') return true;
    for (let p = item.parent; p; p = p.parent) {
      if (p.type === 'if_constraint_item' || p.type === 'implication_constraint_item') return true;
      if (p.type === 'constraint_declaration') return p.childForFieldName('modifier') !== null;
    }
    return false;
  }

  /**
   * `sym op value` where no value of the domain of `sym` makes it true: for
   * `==`, the value is outside the domain. `how` words an assignment or a
   * default; a constraint (`whole` set) is said to never hold.
   */
  private inDomain(value: Node | null, sym: DeclSym | undefined, op: string, severity: 1 | 2, how: string, whole?: Node): boolean {
    if (!value || !sym || value.hasError) return false;
    const t = this.r.declaredType(sym);
    const domain = t && (t.k === 'int' || t.k === 'bit') ? t.domain : undefined;
    if (!domain?.length) return false;
    const ranges = bounds(domain);
    const v = ranges && this.constOf(value);
    if (!ranges || v === undefined || ranges.some(([lo, hi]) => satisfies(lo, hi, op, v))) return false;
    const d = this.r.decl(sym);
    const name = `'${d.name}'`;
    const declared = `${name} is declared in [${domainText(domain)}]${this.where(sym.file, d.nameStart)}`;
    const shown = value.text.trim() === String(v) ? String(v) : `${value.text.trim()} (= ${v})`;
    const at = whole ?? value;
    const message = whole
      ? `${whole.text.trim()} can never hold: ${declared}, and no value in it is ${op === '==' ? `equal to ${shown}` : `${op} ${v}`}. ${severity === 1 ? 'Solving will fail' : 'If it applies, solving will fail'} (LRM 7.2.1 d, e).`
      : `${shown} ${how} ${name}: ${declared} (LRM 7.2.1 e).`;
    this.out.push({ start: at.startIndex, end: at.endIndex, severity, code: 'domain-value', message });
    return true;
  }

  private call(call: Node): void {
    const target = this.t.callTarget(this.file, call);
    const list = call.childForFieldName('arguments');
    if (!target?.fn || !list || list.hasError) return;
    const args = list.namedChildren.filter((c): c is Node => !!c && !c.type.includes('comment'));
    const fn = this.r.decl(target.fn).name;
    args.forEach((a, i) => {
      const p = target.params[i];
      if (p?.sym) this.into(a, p.sym, `passed for '${p.name}' of ${fn}()`);
    });
  }

  /** A value given to `sym`: warn when it is a constant outside the hints of `sym`. */
  private into(value: Node | null, sym: DeclSym | undefined, how: string): void {
    if (!value || !sym || value.hasError) return;
    const hints = this.hintsOf(sym);
    if (!hints) return;
    const v = this.constOf(value);
    if (v === undefined) return;
    const broken = hintBroken(hints, v);
    if (!broken) return;
    const hint = broken.startsWith('@range') ? hints.range : broken.startsWith('@min') ? hints.min : hints.max;
    const shown = value.text.trim() === String(v) ? String(v) : `${value.text.trim()} (= ${v})`;
    const target = how.startsWith('passed') ? how : `${how} '${this.r.decl(sym).name}'`;
    this.out.push({
      start: value.startIndex,
      end: value.endIndex,
      severity: 2,
      code: 'hint-range',
      message: `${shown}, ${target}, is outside its documented ${broken}${this.where(sym.file, hint?.start)}. Use a value within it, or update the comment if the hint is wrong.`,
    });
  }

  private hintsOf(sym: DeclSym): DocHints | undefined {
    const t = this.docTableOf(sym.file);
    return t ? hintsOf(t, this.r.index.file(sym.file)!.summary, sym.row) : undefined;
  }

  /** ` (lib.pss:3)`: where the hint is written. */
  private where(file: FileId, at: number | undefined): string {
    const f = this.r.index.file(file);
    if (!f || at === undefined) return '';
    return ` (${path.basename(f.path)}:${lineCol(f.summary, at).line + 1})`;
  }

  /** The value of a constant expression: literals, or a named constant with a known value. */
  private constOf(n: Node): bigint | undefined {
    const v = foldConst(n, this.text);
    if (typeof v === 'bigint') return v;
    if (v !== undefined) return undefined;
    let neg = false;
    let e = n;
    while (e.type === 'paren_expression' && e.namedChildCount === 1) e = e.namedChild(0)!;
    if (e.type === 'unary_expression' && e.childForFieldName('operator')?.type === '-') {
      neg = true;
      e = e.childForFieldName('argument') ?? e;
    }
    const s = this.symOf(e);
    if (!s) return undefined;
    const d = this.r.decl(s);
    const c = d.value?.const;
    if (typeof c !== 'bigint' || !(d.kind === 'constField' || d.mods & Mod.CONST)) return undefined;
    return neg ? -c : c;
  }

  /** The declaration a name or path expression (`x`, `a.b.c`, `p::K`) refers to: that of its last element. */
  private symOf(n: Node | null): DeclSym | undefined {
    if (!n) return undefined;
    if (!this.byEnd) {
      this.byEnd = new Map();
      const refs = this.r.index.file(this.file)!.summary.refs;
      for (let i = 0; i < refs.length; i++) this.byEnd.set(refs.end[i]!, i);
    }
    const row = this.byEnd.get(n.endIndex);
    if (row === undefined) return undefined;
    const refs = this.r.index.file(this.file)!.summary.refs;
    if (refs.start[refs.head[row]!]! < n.startIndex) return undefined; // the path starts before this expression
    const s = this.r.resolveRef(this.file, row)[0];
    return s && isDecl(s) ? s : undefined;
  }
}

/** The domain as bounds (undefined for an open end), or undefined when a bound is not a known integer. */
function bounds(domain: RangeValue[]): [bigint | undefined, bigint | undefined][] | undefined {
  const out: [bigint | undefined, bigint | undefined][] = [];
  for (const rv of domain) {
    const lo = rv.low?.const;
    const hi = rv.range ? rv.high?.const : lo;
    if ((rv.low && typeof lo !== 'bigint') || (rv.range && rv.high && typeof hi !== 'bigint')) return undefined;
    out.push([lo as bigint | undefined, hi as bigint | undefined]);
  }
  return out;
}

/** Whether some value in `lo..hi` (open where undefined) is `op` v. */
function satisfies(lo: bigint | undefined, hi: bigint | undefined, op: string, v: bigint): boolean {
  switch (op) {
    case '==':
      return (lo === undefined || lo <= v) && (hi === undefined || v <= hi);
    case '<':
      return lo === undefined || lo < v;
    case '<=':
      return lo === undefined || lo <= v;
    case '>':
      return hi === undefined || hi > v;
    case '>=':
      return hi === undefined || hi >= v;
  }
  return true;
}

function domainText(domain: RangeValue[]): string {
  return domain.map((rv) => (rv.range ? `${rv.low?.text ?? ''}..${rv.high?.text ?? ''}` : rv.low!.text)).join(', ');
}

/** An expression without the parentheses around it (comments inside them aside). */
function unparen(e: Node | null): Node | null {
  while (e?.type === 'paren_expression') {
    const inner = e.namedChildren.filter((c) => c && c.type !== 'comment');
    if (inner.length !== 1) break;
    e = inner[0]!;
  }
  return e;
}

/** The operands of a chain of `&&` (`a && (b && c)`: a, b, c), each without its parentheses. */
function conjuncts(e: Node): Node[] {
  if (e.type === 'binary_expression' && e.childForFieldName('operator')?.type === '&&') {
    const l = unparen(e.childForFieldName('left'));
    const r = unparen(e.childForFieldName('right'));
    return [...(l ? conjuncts(l) : []), ...(r ? conjuncts(r) : [])];
  }
  return [e];
}
