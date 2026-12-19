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

/* Accumulates a summary while the walker runs. */

import {
  Assignment, Condition, Decl, Extension, FileSummary, Import, RefTable, Role, Scope,
  SUMMARY_VERSION, SyntaxDiagnostic,
} from './summary';

export class SummaryBuilder {
  readonly scopes: Scope[] = [];
  readonly decls: Decl[] = [];
  readonly imports: Import[] = [];
  readonly extensions: Extension[] = [];
  readonly assignments: Assignment[] = [];
  readonly conditions: Condition[] = [];
  readonly diagnostics: SyntaxDiagnostic[] = [];

  private readonly strings: string[] = [];
  private readonly stringIds = new Map<string, number>();
  private readonly refName: number[] = [];
  private readonly refStart: number[] = [];
  private readonly refEnd: number[] = [];
  private readonly refScope: number[] = [];
  private readonly refRole: number[] = [];
  private readonly refFlags: number[] = [];
  private readonly refHead: number[] = [];

  get refCount(): number {
    return this.refName.length;
  }

  intern(s: string): number {
    let id = this.stringIds.get(s);
    if (id === undefined) {
      id = this.strings.length;
      this.strings.push(s);
      this.stringIds.set(s, id);
    }
    return id;
  }

  addScope(scope: Scope): number {
    this.scopes.push(scope);
    return this.scopes.length - 1;
  }

  addDecl(decl: Decl): number {
    this.decls.push(decl);
    return this.decls.length - 1;
  }

  /** Adds one reference row; `head` -1 starts a new chain. Returns the row. */
  addRef(name: string, start: number, end: number, scope: number, role: Role, flags: number, head: number): number {
    const row = this.refName.length;
    this.refName.push(this.intern(name));
    this.refStart.push(start);
    this.refEnd.push(end);
    this.refScope.push(scope);
    this.refRole.push(role);
    this.refFlags.push(flags);
    this.refHead.push(head < 0 ? row : head);
    return row;
  }

  setRole(row: number, role: Role): void {
    this.refRole[row] = role;
  }

  addCondition(c: Condition): number {
    this.conditions.push(c);
    return this.conditions.length - 1;
  }

  finish(lineStarts: Uint32Array, interfaceHash: string): FileSummary {
    const refs: RefTable = {
      length: this.refName.length,
      name: Int32Array.from(this.refName),
      start: Int32Array.from(this.refStart),
      end: Int32Array.from(this.refEnd),
      scope: Int32Array.from(this.refScope),
      role: Uint8Array.from(this.refRole),
      flags: Uint8Array.from(this.refFlags),
      head: Int32Array.from(this.refHead),
    };
    return {
      version: SUMMARY_VERSION,
      lineStarts,
      strings: this.strings,
      scopes: this.scopes,
      decls: this.decls,
      refs,
      imports: this.imports,
      extensions: this.extensions,
      assignments: this.assignments,
      conditions: this.conditions,
      diagnostics: this.diagnostics,
      interfaceHash,
    };
  }
}
