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
 * Semantic tokens (LSP textDocument/semanticTokens: full, range and delta).
 * They go on top of the TextMate grammar and give what it cannot see: what
 * each name is, as resolved through the project index (a component, a field,
 * an enum item, a template parameter...), and how it is used (declared,
 * written, constant, static, abstract, deprecated in its doc comment, from
 * the core library), plus `compile if` branches that fold to inactive.
 *
 * PSS-specific types (component, action, buffer...) have a standard LSP type
 * as fallback (TOKEN_SUPER_TYPES): an editor extension contributes them with
 * that `superType`, and a client that knows only the standard types gets the
 * legend of `standardTypes: true`.
 */

import { isCorePath } from '../index/coreLibrary';
import { isBuiltin, isDecl, isPackage, symKey, type DeclSym, type FileId, type Sym } from '../index/projectIndex';
import { builtinMethod, deref } from '../index/types';
import { docEntryOf } from '../walker/docTable';
import type { Node, Tree } from '../walker/parser';
import { lineCol, Mod, RefFlag, Role, type Decl, type DeclKind, type FileSummary } from '../walker/summary';
import type { Engine } from './engine';
import type { SemanticTokens, SemanticTokensDelta, SemanticTokensEdit, SemanticTokensLegend } from './protocol';

export const TOKEN_TYPES = [
  'namespace', 'component', 'action', 'monitor', 'struct', 'buffer', 'stream', 'state', 'resource',
  'enum', 'enumMember', 'type', 'class', 'covergroup', 'coverpoint', 'function', 'method',
  'parameter', 'typeParameter', 'property', 'variable', 'label', 'decorator', 'comment',
  // Lexical tokens, sent only to clients that ask (`lexicalTokens`): they have no grammar of their own.
  'keyword', 'string', 'number', 'operator',
] as const;
export type TokenType = (typeof TOKEN_TYPES)[number];

export const TOKEN_MODIFIERS = [
  'declaration', 'readonly', 'static', 'abstract', 'deprecated', 'modification', 'defaultLibrary', 'inactive',
  // PSS: a `rand` field, and the kind of type a field, variable or parameter holds.
  'random', 'enumTyped', 'structTyped', 'componentTyped', 'actionTyped', 'flowObjectTyped', 'resourceTyped', 'collectionTyped',
] as const;
export type TokenModifier = (typeof TOKEN_MODIFIERS)[number];

/** The standard LSP type each PSS-specific type falls back to. */
export const TOKEN_SUPER_TYPES: Partial<Record<TokenType, string>> = {
  component: 'class',
  action: 'class',
  monitor: 'class',
  covergroup: 'class',
  buffer: 'struct',
  stream: 'struct',
  state: 'struct',
  resource: 'struct',
  coverpoint: 'property',
};

const MOD_BIT = Object.fromEntries(TOKEN_MODIFIERS.map((m, i) => [m, 1 << i])) as Record<TokenModifier, number>;

export interface SemanticToken {
  start: number;
  end: number;
  type: TokenType;
  /** Bit set over TOKEN_MODIFIERS. */
  mods: number;
}

/** The modifier names of a bit set, in legend order. */
export function modifierNames(mods: number): TokenModifier[] {
  return TOKEN_MODIFIERS.filter((m) => mods & MOD_BIT[m]);
}

const TYPE_OF_KIND: Partial<Record<DeclKind, TokenType>> = {
  package: 'namespace',
  packageAlias: 'namespace',
  component: 'component',
  action: 'action',
  actionForward: 'action',
  overrideAction: 'action',
  monitor: 'monitor',
  struct: 'struct',
  buffer: 'buffer',
  stream: 'stream',
  state: 'state',
  resource: 'resource',
  enum: 'enum',
  enumItem: 'enumMember',
  typedef: 'type',
  importClass: 'class',
  annotation: 'decorator',
  annotationField: 'property',
  covergroup: 'covergroup',
  covergroupPort: 'parameter',
  covergroupInstance: 'property',
  coverpoint: 'coverpoint',
  cross: 'coverpoint',
  bins: 'property',
  function: 'function',
  symbol: 'function',
  parameter: 'parameter',
  symbolParam: 'parameter',
  templateParam: 'typeParameter',
  field: 'property',
  constField: 'property',
  componentField: 'property',
  actionHandle: 'property',
  pool: 'property',
  flowRef: 'property',
  resourceRef: 'property',
  variable: 'variable',
  iterator: 'variable',
  index: 'variable',
  label: 'label',
};

/** Declarations that hold a value, whose type kind becomes a modifier. */
const VALUE_KINDS = new Set<DeclKind>([
  'field', 'constField', 'componentField', 'actionHandle', 'pool', 'flowRef', 'resourceRef', 'variable', 'iterator',
  'index', 'parameter', 'symbolParam', 'covergroupPort', 'annotationField', 'templateParam',
]);

/** The modifier for the kind of user type a value holds; monitors and covergroups have none. */
const TYPED_BY_KIND: Partial<Record<DeclKind, TokenModifier>> = {
  enum: 'enumTyped',
  struct: 'structTyped',
  component: 'componentTyped',
  action: 'actionTyped',
  actionForward: 'actionTyped',
  overrideAction: 'actionTyped',
  buffer: 'flowObjectTyped',
  stream: 'flowObjectTyped',
  state: 'flowObjectTyped',
  resource: 'resourceTyped',
};

/** Scopes whose functions are methods of a type. */
const TYPE_SCOPES = new Set(['component', 'action', 'struct', 'monitor', 'extend', 'importClass']);

/** The legend: PSS-specific types as they are, or folded into their standard fallback. */
export function semanticTokensLegend(standardTypes = false): SemanticTokensLegend {
  const types = standardTypes ? [...new Set(TOKEN_TYPES.map((t) => TOKEN_SUPER_TYPES[t] ?? t))] : [...TOKEN_TYPES];
  return { tokenTypes: types, tokenModifiers: [...TOKEN_MODIFIERS] };
}

/** The tokens of a file (or of `[start, end)` of it): sorted, single-line and not overlapping. */
export function semanticTokens(e: Engine, file: FileId, start = 0, end = Infinity, lexical = false): SemanticToken[] {
  return new Tokenizer(e, file, lexical).run(start, end);
}

const LITERALS: Partial<Record<string, TokenType>> = {
  comment: 'comment',
  quoted_string: 'string',
  template_text: 'string',
  '"""': 'string',
  integer_number: 'number',
  based_number: 'number',
  floating_point_number: 'number',
};
const PUNCTUATION = new Set(['{', '}', '(', ')', '[', ']', ';', ',', '.', ':', '::']);

/** The lexical token of a node of the parse tree, if it is a whole one. */
function lexicalType(n: Node): TokenType | undefined {
  const t = LITERALS[n.type];
  if (t) return t;
  if (n.isNamed || n.childCount > 0) return undefined;
  if (/^[A-Za-z_]\w*$/.test(n.type)) return 'keyword';
  return PUNCTUATION.has(n.type) ? undefined : 'operator';
}

class Tokenizer {
  private readonly s: FileSummary;
  private readonly out: SemanticToken[] = [];
  private readonly deprecated = new Map<string, boolean>();
  private readonly typed = new Map<string, number>();

  constructor(
    private readonly e: Engine,
    private readonly file: FileId,
    private readonly lexical = false,
  ) {
    this.s = e.index.file(file)!.summary;
  }

  run(from: number, to: number): SemanticToken[] {
    const inactive = this.inactiveRanges().filter(([a, b]) => b > from && a < to);
    const isInactive = (o: number) => inactive.some(([a, b]) => a <= o && o < b);
    this.s.decls.forEach((d, row) => {
      if (d.nameEnd <= d.nameStart || d.nameEnd <= from || d.nameStart >= to || isInactive(d.nameStart)) return;
      const type = this.typeOf({ file: this.file, row });
      if (!type) return;
      const mods = this.modsOf({ file: this.file, row });
      // `package a::b`: each part names a package; the last is the one declared.
      const text = this.e.textOf(this.file)?.slice(d.nameStart, d.nameEnd) ?? d.name;
      let at = d.nameStart;
      const parts = text.split('::');
      parts.forEach((part, i) => {
        const lead = part.length - part.trimStart().length;
        const word = part.trim();
        if (word) this.out.push({ start: at + lead, end: at + lead + word.length, type, mods: mods | (i === parts.length - 1 ? MOD_BIT.declaration : 0) });
        at += part.length + 2;
      });
    });
    const refs = this.s.refs;
    for (let i = 0; i < refs.length; i++) {
      const a = refs.start[i]!;
      const b = refs.end[i]!;
      if (b <= from || a >= to || b <= a || isInactive(a)) continue;
      const t = this.refToken(i);
      if (t) this.out.push({ start: a, end: b, ...t });
    }
    for (const [a, b] of inactive) this.lineTokens(Math.max(a, from), Math.min(b, to), 'comment', MOD_BIT.inactive);
    if (this.lexical) this.lexicalTokens(from, to, isInactive);
    this.out.sort((x, y) => x.start - y.start || y.end - x.end);
    // Declarations and references can share a name (`extend` heads, object binds): the first wins.
    const kept: SemanticToken[] = [];
    for (const t of this.out) if (!kept.length || t.start >= kept[kept.length - 1]!.end) kept.push(t);
    return kept;
  }

  private refToken(i: number): { type: TokenType; mods: number } | undefined {
    const refs = this.s.refs;
    const role = refs.role[i]! as Role;
    const write = role === Role.WRITE || role === Role.READ_WRITE ? MOD_BIT.modification : 0;
    const syms = this.e.resolver.resolveRef(this.file, i);
    const s = syms[0];
    if (!s) return this.builtinMethodToken(i);
    if (syms.length > 1 && !syms.every((x) => this.typeOf(x) === this.typeOf(s))) return undefined; // ambiguous: say nothing
    if (role === Role.ANNOTATION) return { type: 'decorator', mods: this.modsOf(s) };
    const type = this.typeOf(s);
    return type ? { type, mods: this.modsOf(s) | write } : undefined;
  }

  /** `s.size()`, `m.keys()`: a method of a string or collection (7.6.3, 7.9). */
  private builtinMethodToken(i: number): { type: TokenType; mods: number } | undefined {
    const refs = this.s.refs;
    if (refs.head[i] === i || refs.flags[i - 1]! & RefFlag.NS || !(refs.flags[i]! & RefFlag.CALLED)) return undefined;
    const prev = this.e.resolver.resolveRef(this.file, i - 1)[0];
    if (!prev) return undefined;
    let t = deref(this.e.typer.tyOfSym(prev));
    if (refs.flags[i - 1]! & RefFlag.INDEXED) t = t.k === 'collection' ? deref(t.elem) : t;
    return builtinMethod(t, this.s.strings[refs.name[i]!]!) ? { type: 'method', mods: MOD_BIT.defaultLibrary } : undefined;
  }

  private typeOf(s: Sym): TokenType | undefined {
    if (isPackage(s)) return 'namespace';
    if (isBuiltin(s)) return s.builtin === 'comp' ? 'variable' : 'property';
    const d = this.e.resolver.decl(s);
    const scope = this.e.index.file(s.file)!.summary.scopes[d.scope];
    const inType = scope !== undefined && TYPE_SCOPES.has(scope.kind);
    if (d.kind === 'function') return inType ? 'method' : 'function';
    // A package or global constant is a variable, not a member of anything.
    if ((d.kind === 'field' || d.kind === 'constField') && (scope?.kind === 'package' || scope?.kind === 'file')) return 'variable';
    return TYPE_OF_KIND[d.kind];
  }

  private modsOf(s: Sym): number {
    if (isPackage(s)) return isCorePackage(s.pkg) ? MOD_BIT.defaultLibrary : 0;
    if (isBuiltin(s)) return MOD_BIT.defaultLibrary | (s.builtin === 'initial' ? 0 : MOD_BIT.readonly) | (s.builtin === 'comp' ? MOD_BIT.componentTyped : 0); // the solver or the tool sets them (9.1.5, 9)
    const d = this.e.resolver.decl(s);
    let m = 0;
    if (d.mods & Mod.RAND) m |= MOD_BIT.random;
    if (VALUE_KINDS.has(d.kind)) m |= this.typedMod(s);
    if (d.mods & Mod.CONST || d.kind === 'constField' || (d.kind === 'templateParam' && isValueParam(d))) m |= MOD_BIT.readonly;
    if (d.mods & Mod.STATIC) m |= MOD_BIT.static;
    if (d.mods & Mod.ABSTRACT) m |= MOD_BIT.abstract;
    if (this.isDeprecated(s)) m |= MOD_BIT.deprecated;
    const path = this.e.index.file(s.file)?.path;
    if (path && isCorePath(path)) m |= MOD_BIT.defaultLibrary;
    return m;
  }

  /** The modifier for the kind of type `s` holds: an enum, a struct, a component, ... or a collection. */
  private typedMod(s: DeclSym): number {
    const key = symKey(s);
    let v = this.typed.get(key);
    if (v === undefined) {
      const t = deref(this.e.typer.tyOfSym(s));
      v = 0;
      if (t.k === 'collection') v = MOD_BIT.collectionTyped;
      else if (t.k === 'enum') v = MOD_BIT.enumTyped;
      else if (t.k === 'user') {
        const kind = this.e.resolver.decl(t.decl)?.kind;
        const mod = kind && TYPED_BY_KIND[kind];
        v = mod ? MOD_BIT[mod] : 0;
      }
      this.typed.set(key, v);
    }
    return v;
  }

  private isDeprecated(s: DeclSym): boolean {
    const d = this.e.resolver.decl(s);
    if (!d.doc) return false;
    const key = symKey(s);
    let v = this.deprecated.get(key);
    if (v === undefined) {
      const table = this.e.docTable(s.file);
      v = table !== undefined && docEntryOf(table, s.row)?.doc.deprecated !== undefined;
      this.deprecated.set(key, v);
    }
    return v;
  }

  /** The branches of `compile if` statements whose condition folds to the other branch (19.2). */
  private inactiveRanges(): [number, number][] {
    if (!this.s.conditions.length) return [];
    const tree: Tree | undefined = this.e.typer.treeOf(this.file);
    if (!tree) return [];
    const byStart = new Map(this.s.conditions.map((c, i) => [`${c.start}:${c.end}`, i]));
    const out: [number, number][] = [];
    const visit = (n: Node): void => {
      if (n.type === 'compile_if') {
        const c = byStart.get(`${n.startIndex}:${n.endIndex}`);
        if (c !== undefined) {
          for (const [field, branch] of [['consequence', true], ['alternative', false]] as const) {
            if (this.e.resolver.condActiveOf(this.file, c, branch)) continue;
            const parts = n.childrenForFieldName(field).filter((x) => x.isNamed);
            if (parts.length) out.push([parts[0]!.startIndex, parts[parts.length - 1]!.endIndex]);
          }
        }
      }
      for (const child of n.namedChildren) if (child) visit(child);
    };
    visit(tree.rootNode);
    // Keep the outermost of nested ranges.
    out.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
    const kept: [number, number][] = [];
    for (const r of out) if (!kept.length || r[0] >= kept[kept.length - 1]![1]) kept.push(r);
    return kept;
  }

  /** Keywords, literals, operators and comments, from the parse tree. */
  private lexicalTokens(from: number, to: number, isInactive: (o: number) => boolean): void {
    const tree: Tree | undefined = this.e.typer.treeOf(this.file);
    if (!tree) return;
    const visit = (n: Node): void => {
      if (n.endIndex <= from || n.startIndex >= to || isInactive(n.startIndex)) return;
      const type = lexicalType(n);
      if (type) return this.lineTokens(Math.max(n.startIndex, from), Math.min(n.endIndex, to), type, 0);
      for (const c of n.children) visit(c);
    };
    visit(tree.rootNode);
  }

  /** One token per line of `[a, b)`, without the indentation: tokens are single-line. */
  private lineTokens(a: number, b: number, type: TokenType, mods: number): void {
    const text = this.e.textOf(this.file);
    if (text === undefined) return;
    let line = lineCol(this.s, a).line;
    const starts = this.s.lineStarts;
    for (let o = a; o < b; line++) {
      const next = line + 1 < starts.length ? Math.min(starts[line + 1]!, b) : b;
      let x = o;
      let y = next;
      while (x < y && /\s/.test(text[x]!)) x++;
      while (y > x && /\s/.test(text[y - 1]!)) y--;
      if (y > x) this.out.push({ start: x, end: y, type, mods });
      o = next;
    }
  }
}

const isValueParam = (d: Decl): boolean => d.type !== undefined && d.type.k !== 'category';
const isCorePackage = (p: string): boolean => /^(std_pkg|executor_pkg|addr_reg_pkg|sync_pkg)(::|$)/.test(p);

// ------------------------------------------------------------ encoding

/** Tokens in the LSP relative form: line, start and length in UTF-16 units, relative to the token before. */
export function encodeTokens(s: FileSummary, tokens: SemanticToken[], standardTypes = false): number[] {
  const legend = semanticTokensLegend(standardTypes).tokenTypes;
  const index = new Map(TOKEN_TYPES.map((t) => [t, legend.indexOf(standardTypes ? (TOKEN_SUPER_TYPES[t] ?? t) : t)]));
  const data: number[] = [];
  let line = 0;
  let char = 0;
  for (const t of tokens) {
    const p = lineCol(s, t.start);
    data.push(p.line - line, p.line === line ? p.character - char : p.character, t.end - t.start, index.get(t.type)!, t.mods);
    line = p.line;
    char = p.character;
  }
  return data;
}

/** The edits that turn `old` into `now`: one edit spanning what differs, on token boundaries. */
export function tokenEdits(old: readonly number[], now: readonly number[]): SemanticTokensEdit[] {
  let head = 0;
  const max = Math.min(old.length, now.length);
  while (head < max && old[head] === now[head]) head++;
  head -= head % 5;
  let tail = 0;
  while (tail < max - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  tail -= tail % 5;
  const deleteCount = old.length - head - tail;
  const data = now.slice(head, now.length - tail);
  if (!deleteCount && !data.length) return [];
  return [{ start: head, deleteCount, ...(data.length ? { data } : {}) }];
}

/** The last result sent for each file, for delta requests. */
export class SemanticTokensCache {
  private next = 1;
  private readonly last = new Map<FileId, { resultId: string; data: number[] }>();

  constructor(
    private readonly standardTypes = false,
    private readonly lexical = false,
  ) {}

  legend(): SemanticTokensLegend {
    return semanticTokensLegend(this.standardTypes);
  }

  full(e: Engine, file: FileId): SemanticTokens {
    const data = encodeTokens(e.index.file(file)!.summary, semanticTokens(e, file, 0, Infinity, this.lexical), this.standardTypes);
    const resultId = String(this.next++);
    this.last.set(file, { resultId, data });
    return { resultId, data };
  }

  range(e: Engine, file: FileId, start: number, end: number): SemanticTokens {
    return { data: encodeTokens(e.index.file(file)!.summary, semanticTokens(e, file, start, end, this.lexical), this.standardTypes) };
  }

  /** The edits since `previousResultId`, or the full tokens when that result is not the last one sent. */
  delta(e: Engine, file: FileId, previousResultId: string): SemanticTokens | SemanticTokensDelta {
    const before = this.last.get(file);
    const now = this.full(e, file);
    if (!before || before.resultId !== previousResultId) return now;
    return { resultId: now.resultId!, edits: tokenEdits(before.data, now.data) };
  }

  /** Forget a closed file. */
  drop(file: FileId): void {
    this.last.delete(file);
  }
}
