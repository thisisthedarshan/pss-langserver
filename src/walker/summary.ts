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
 * The file summary: everything the language server needs about one PSS file,
 * computed from that file's text alone. See src/walker/README.md.
 *
 * Offsets are UTF-16 code units into the file's text, as in LSP and in
 * JavaScript strings; `lineStarts` turns them into lines and columns. Ids
 * (scope, declaration, reference) are indices into this summary's arrays and
 * are valid only for this version of the file.
 */

/** Bumped whenever the shape or meaning of a summary changes (cached summaries are then rebuilt). */
export const SUMMARY_VERSION = 4;

export type ScopeKind =
  | 'file' | 'package' | 'component' | 'action' | 'struct' | 'monitor' | 'enum' | 'annotation'
  | 'covergroup' | 'extend' | 'function' | 'exec' | 'activity' | 'block' | 'foreach' | 'repeat'
  | 'replicate' | 'constraint' | 'symbol' | 'importClass';

export type DeclKind =
  | 'package' | 'component' | 'action' | 'actionForward' | 'overrideAction'
  | 'struct' | 'buffer' | 'stream' | 'state' | 'resource' | 'monitor' | 'enum' | 'enumItem'
  | 'typedef' | 'annotation' | 'annotationField'
  | 'covergroup' | 'covergroupPort' | 'covergroupInstance' | 'coverpoint' | 'cross' | 'bins' | 'coverStmt'
  | 'function' | 'importClass' | 'parameter' | 'templateParam'
  | 'field' | 'constField' | 'componentField' | 'actionHandle' | 'pool' | 'flowRef' | 'resourceRef'
  | 'variable' | 'iterator' | 'index' | 'label'
  | 'constraint' | 'genericConstraint' | 'symbol' | 'symbolParam' | 'packageAlias';

/** Modifier bit flags of a declaration. */
export const Mod = {
  ABSTRACT: 1 << 0,
  PURE: 1 << 1,
  STATIC: 1 << 2,
  CONST: 1 << 3,
  RAND: 1 << 4,
  PUBLIC: 1 << 5,
  PROTECTED: 1 << 6,
  PRIVATE: 1 << 7,
  TARGET: 1 << 8,
  SOLVE: 1 << 9,
  INPUT: 1 << 10,
  OUTPUT: 1 << 11,
  INOUT: 1 << 12,
  LOCK: 1 << 13,
  SHARE: 1 << 14,
  DYNAMIC: 1 << 15,
  VARARGS: 1 << 16,
  MUTABLE: 1 << 17,
  INSTANCE: 1 << 18,
  IMPORT: 1 << 19,
} as const;

/** An expression as written, with its value when it folds from literals. */
export interface Value {
  start: number;
  end: number;
  /** The source text, cut to 200 characters (then `truncated` is set). */
  text: string;
  truncated?: true;
  const?: bigint | number | string | boolean;
}

/** One bound of a domain (`[0..3]`, `[5]`, `[..9]`); a single value has `low` only. */
export interface RangeValue {
  low?: Value;
  high?: Value;
  /** True for `a..b` forms, false for a single value. */
  range: boolean;
}

/** One element of a `::`-separated type path: `p`, `q<2, int>`. */
export interface PathElem {
  name: string;
  start: number;
  end: number;
  args?: TemplateArg[];
}

export type TemplateArg = { type: TypeRef } | { value: Value };

/** A type as written. Named types are resolved later, never by the walker. */
export type TypeRef =
  | { k: 'int' | 'bit'; width?: Value; domain?: RangeValue[] }
  | { k: 'bool' | 'chandle' | 'float32' | 'float64' | 'void' }
  | { k: 'string'; domain?: string[] }
  | { k: 'collection'; kind: 'array' | 'list' | 'map' | 'set'; element: TypeRef; key?: TypeRef; size?: Value }
  | { k: 'ref'; target: TypeRef }
  | { k: 'named'; global: boolean; path: PathElem[]; domain?: RangeValue[]; start: number; end: number }
  /** A generic parameter type: `type`, `struct`, `numeric`, `ref action`... */
  | { k: 'category'; text: string };

export interface Scope {
  kind: ScopeKind;
  /** Enclosing scope, -1 for the file scope. */
  parent: number;
  start: number;
  end: number;
  /** The declaration that opens this scope (a type, function, label), or -1. */
  decl: number;
  /** Nearest enclosing package path (`a::b`), `""` for the global package. */
  pkg: string;
  /** Innermost `compile if` this scope sits under, -1 for none. */
  cond: number;
  branch: boolean;
  /** Extra detail: the exec kind, struct kind of an extension, etc. */
  detail?: string;
}

export interface Decl {
  kind: DeclKind;
  name: string;
  nameStart: number;
  nameEnd: number;
  /** The whole declaring statement (several declarations can share it: `bit a, b;`). */
  start: number;
  end: number;
  scope: number;
  /** The scope this declaration opens (its body or parameter list), or -1. */
  body: number;
  /** Ordinal among declarations other files can see; -1 inside function, exec and constraint bodies. */
  iface: number;
  mods: number;
  /** Struct kind, exec kind, platform, function source (`prototype`, `import`, `target template`)... */
  detail?: string;
  /** Declared type; the return type of a function; the base type of an enum or typedef target. */
  type?: TypeRef;
  super?: TypeRef;
  tparams?: number[];
  params?: number[];
  dims?: Value[];
  /** Initial value, default value, or enum item value. */
  value?: Value;
  /** Default of a type template parameter (`<type T = int>`). */
  defaultType?: TypeRef;
  /** Range of the attached comment (leading block or trailing `//!<`). */
  doc?: [number, number];
  annotations?: TypeRef[];
  cond: number;
  branch: boolean;
  misplaced?: true;
}

/** How a reference uses the name. */
export enum Role {
  TYPE = 1,
  READ,
  WRITE,
  READ_WRITE,
  CALL,
  /** `do T` */
  TRAVERSE,
  /** `h;` in an activity */
  TRAVERSE_HANDLE,
  /** An element before the last of a chain (`a` and `b` in `a.b.c`). */
  STEP,
  IMPORT,
  EXTEND,
  SUPER,
  BIND,
  /** A field set by name: `{.f = 1}`, `.f = 1` in an initializer list, an annotation parameter. */
  INIT_FIELD,
  LABEL,
  ANNOTATION,
  OVERRIDE,
  /** `export action` and `export target function` (§22.4.3). */
  EXPORT,
}

export enum RefFlag {
  /** A `::` step (namespace or type) rather than a `.` member. */
  NS = 1 << 0,
  /** The chain starts with `::`. */
  GLOBAL = 1 << 1,
  SUPER = 1 << 2,
  THIS = 1 << 3,
  /** Inside a `"""` template (a mustache reference). */
  TEMPLATE = 1 << 4,
  CONSTRAINT = 1 << 5,
  /** The element has an argument list: `f(...)`, also in the middle of a chain. */
  CALLED = 1 << 6,
  /** The element is indexed: `a[i]`. */
  INDEXED = 1 << 7,
}

/**
 * Every use of a name, one row per path element, column-wise. A chain
 * (`a.b.c`, `p::T`) is the run of rows sharing `head`; the first element
 * resolves lexically, the rest through types.
 */
export interface RefTable {
  length: number;
  /** Index into `strings`. */
  name: Int32Array;
  start: Int32Array;
  end: Int32Array;
  scope: Int32Array;
  role: Uint8Array;
  flags: Uint8Array;
  head: Int32Array;
}

export interface Import {
  scope: number;
  kind: 'explicit' | 'wildcard' | 'alias';
  path: PathElem[];
  global: boolean;
  alias?: string;
  start: number;
  end: number;
  /** Innermost `compile if` the import sits under (§18.1.3 allows conditional imports), -1 for none. */
  cond: number;
  branch: boolean;
}

export interface Extension {
  kind: string;
  target: TypeRef;
  /** The extension's body scope. */
  scope: number;
  /** The package the extension is associated with (§17.2), `""` for global. */
  pkg: string;
  start: number;
  end: number;
  cond: number;
  branch: boolean;
}

/** An assignment, initialization by name, or default constraint. */
export interface Assignment {
  /** The reference row of the target (the last element of its chain). */
  ref: number;
  /** `=`, `+=`..., `init` (by name), `default`, `default disable`, `randomize`. */
  op: string;
  value?: Value;
  scope: number;
}

/** A `compile if` condition, kept as a small tree for evaluation. */
export type CExpr =
  | { op: 'lit'; v: bigint | number | string | boolean }
  | { op: 'ref'; path: string }
  | { op: 'has'; path: string }
  | { op: 'unknown'; text: string }
  | { op: string; args: CExpr[] };

export interface Condition {
  parent: number;
  parentBranch: boolean;
  /** False inside function, exec and constraint bodies (not part of the interface). */
  iface: boolean;
  start: number;
  end: number;
  expr: CExpr;
}

export interface SyntaxDiagnostic {
  start: number;
  end: number;
  /** 1 error, 2 warning (LSP severities). */
  severity: 1 | 2 | 3 | 4;
  /** `internal` marks a walker failure on one item; the rest of the file is still summarized. */
  code: 'syntax' | 'missing' | 'misplaced' | 'internal' | 'exec-wrapper';
  message: string;
}

export interface FileSummary {
  version: number;
  /** Offset of the first character of each line. */
  lineStarts: Uint32Array;
  strings: string[];
  scopes: Scope[];
  decls: Decl[];
  refs: RefTable;
  imports: Import[];
  extensions: Extension[];
  assignments: Assignment[];
  conditions: Condition[];
  diagnostics: SyntaxDiagnostic[];
  /** Hash of what other files can see; unchanged by edits inside bodies or by moving text. */
  interfaceHash: string;
  /**
   * Ranges blanked out before summarizing, because tree-sitter's recovery from
   * the broken statement there lost the file's structure (see recovery.ts).
   * Nothing inside them is in the summary; the live tree still has them.
   */
  repaired?: [number, number][];
}

/** Zero-based line and UTF-16 column of an offset. */
export function lineCol(summary: FileSummary, offset: number): { line: number; character: number } {
  const starts = summary.lineStarts;
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]! <= offset) lo = mid;
    else hi = mid - 1;
  }
  return { line: lo, character: offset - starts[lo]! };
}

/** The reference row at an offset, or -1. */
export function refAt(summary: FileSummary, offset: number): number {
  const { start, end, length } = summary.refs;
  for (let i = 0; i < length; i++) if (start[i]! <= offset && offset <= end[i]!) return i;
  return -1;
}
