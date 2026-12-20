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
import { Mod, lineCol } from '../walker/summary';

export type HintProblemCode = 'hint-range';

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
        if (n.childForFieldName('operator')?.text === '=') this.into(n.childForFieldName('right'), this.symOf(n.childForFieldName('left')), 'assigned to');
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
