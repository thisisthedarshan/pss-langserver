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
 * The doc table of a file: every doc comment the walker attached, parsed
 * once and linked to what it documents, stored apart from the summary (plain
 * data, so it can be cached and read for files that are not open).
 *
 * Each `@param`/`@tparam` name is linked to the parameter declaration it
 * names, and the table answers:
 * - `docEntryOf`: the doc of a declaration (hover, completion details);
 * - `paramDocOf`: the doc of a parameter, from its function's `@param` and its
 *   own trailing comment (hover on a parameter or a use of it, signature help);
 * - `docHitAt`: what a position inside a comment names (go to definition from
 *   a `@param` name, `@p x`, `@ref`, `@see`, `@copydoc`);
 * - `docRefsTo`: the comment ranges that name a parameter (rename, references,
 *   highlights).
 * It also lists doc problems: `@param` names that are not parameters,
 * duplicates, directions that contradict the declaration and hints that
 * contradict each other or the declared default.
 */

import { parseDocComment, type DocComment, type DocHints, type DocParam, type DocRef } from './doxygen';
import { parseBased, parseInteger } from './expressions';
import { Mod, type Decl, type FileSummary } from './summary';

export interface DocEntry {
  /**
   * The declarations the comment documents: one, or several sharing a
   * statement (`bit a, b; ///< doc`). Empty for a `@file` comment and for one
   * naming another entity (`@fn`, `@struct`...).
   */
  decls: number[];
  /** The comment run. */
  start: number;
  end: number;
  doc: DocComment;
  /** For each `doc.params[i]`, the parameter declaration it names, or -1. */
  paramDecls: number[];
  /** For each `doc.tparams[i]`, the template parameter declaration it names, or -1. */
  tparamDecls: number[];
}

export interface DocProblem {
  start: number;
  end: number;
  /** LSP severity: 1 error, 2 warning, 3 information, 4 hint. */
  severity: 1 | 2 | 3 | 4;
  code: 'doc-param-unknown' | 'doc-param-duplicate' | 'doc-param-direction' | 'doc-hint';
  message: string;
}

export interface DocTable {
  /** By position. */
  entries: DocEntry[];
  /** For each declaration row, the index of its entry, or -1. */
  byDecl: number[];
  /** The entry of the `@file` comment, or -1. */
  file: number;
  problems: DocProblem[];
}

/** Builds the doc table of a file from its summary and text. */
export function buildDocTable(s: FileSummary, text: string): DocTable {
  const t: DocTable = { entries: [], byDecl: new Array<number>(s.decls.length).fill(-1), file: -1, problems: [] };
  const byRange = new Map<string, number>();
  for (let row = 0; row < s.decls.length; row++) {
    const d = s.decls[row]!;
    if (!d.doc) continue;
    const key = d.doc[0] + ':' + d.doc[1];
    let e = byRange.get(key);
    if (e === undefined) {
      e = t.entries.length;
      byRange.set(key, e);
      const doc = parseDocComment(text.slice(d.doc[0], d.doc[1]), d.doc[0]);
      t.entries.push({ decls: [], start: d.doc[0], end: d.doc[1], doc, paramDecls: [], tparamDecls: [] });
    }
    const entry = t.entries[e]!;
    if (entry.doc.file) {
      t.file = e;
      continue;
    }
    if (entry.doc.about) continue;
    entry.decls.push(row);
    t.byDecl[row] = e;
  }
  if (t.file < 0) {
    const lead = leadingComment(text);
    if (lead && !byRange.has(lead[0] + ':' + lead[1])) {
      const doc = parseDocComment(text.slice(lead[0], lead[1]), lead[0]);
      if (doc.file) {
        t.file = t.entries.length;
        t.entries.push({ decls: [], start: lead[0], end: lead[1], doc, paramDecls: [], tparamDecls: [] });
      }
    }
  }
  t.entries.sort((a, b) => a.start - b.start);
  t.byDecl.fill(-1);
  t.file = -1;
  t.entries.forEach((e, i) => {
    for (const row of e.decls) t.byDecl[row] = i;
    if (e.doc.file) t.file = i;
  });
  for (const e of t.entries) {
    link(t, s, e);
    checkOwnHints(t, s, e);
  }
  return t;
}

/** The comment at the very start of a file (before any code), if any. */
function leadingComment(text: string): [number, number] | undefined {
  const m = /^\s*/.exec(text)!;
  const a = m[0].length;
  if (text.startsWith('/*', a)) {
    const close = text.indexOf('*/', a + 2);
    return close < 0 ? undefined : [a, close + 2];
  }
  if (!text.startsWith('//', a)) return undefined;
  const line = /^(?:[ \t]*\/\/[^\n]*(?:\r?\n|$))+/.exec(text.slice(a))!;
  return [a, a + line[0].replace(/\s+$/, '').length];
}

const KIND_WORD: Partial<Record<Decl['kind'], string>> = {
  function: 'function', covergroup: 'covergroup', symbol: 'symbol', genericConstraint: 'constraint',
  action: 'action', component: 'component', struct: 'struct', monitor: 'monitor', annotation: 'annotation',
};

function describe(d: Decl): string {
  return `${KIND_WORD[d.kind] ?? d.kind} '${d.name}'`;
}

/** Types whose `@param` names their fields (they have no parameter list). */
const FIELD_OWNERS = new Set<Decl['kind']>(['component', 'action', 'struct', 'buffer', 'stream', 'state', 'resource', 'monitor']);
/** The members a type's `@param` may name. */
const FIELD_KINDS = new Set<Decl['kind']>(['field', 'constField', 'componentField', 'flowRef', 'resourceRef', 'pool', 'actionHandle']);

/** The fields declared in a type's own body. */
function fieldsOf(s: FileSummary, owner: Decl): number[] {
  if (owner.body < 0) return [];
  const out: number[] = [];
  s.decls.forEach((d, r) => { if (d.scope === owner.body && FIELD_KINDS.has(d.kind) && d.name) out.push(r); });
  return out;
}

/** Whether `@param` on this declaration names fields rather than parameters. */
function namesFields(owner: Decl | undefined): boolean {
  return !!owner && FIELD_OWNERS.has(owner.kind) && !owner.params?.length;
}

/** Links `@param`/`@tparam` names to declarations and checks them. */
function link(t: DocTable, s: FileSummary, e: DocEntry): void {
  const owner = e.decls.length ? s.decls[e.decls[0]!]! : undefined;
  const check = (list: DocParam[], rows: number[] | undefined, out: number[], word: '@param' | '@tparam', what: string) => {
    const seen = new Set<string>();
    for (const p of list) {
      const row = rows?.find((r) => s.decls[r]!.name === p.name) ?? -1;
      out.push(row);
      if (!owner) continue;
      // A field may come from a base type declared elsewhere: not checked here.
      if (row < 0 && what === 'field' && owner.super) continue;
      if (row < 0) {
        const names = (rows ?? []).map((r) => s.decls[r]!.name).filter(Boolean);
        t.problems.push({
          start: p.nameStart,
          end: p.nameEnd,
          severity: 2,
          code: 'doc-param-unknown',
          message: names.length
            ? `'${p.name}' is not a ${what} of ${describe(owner)}. Its ${what}s are: ${names.join(', ')}.`
            : `'${p.name}' is not a ${what} of ${describe(owner)}, which has no ${what}s. Remove this ${word}, or document the declaration it belongs to.`,
        });
        continue;
      }
      if (seen.has(p.name)) {
        t.problems.push({ start: p.nameStart, end: p.nameEnd, severity: 2, code: 'doc-param-duplicate', message: `'${p.name}' is already documented by an earlier ${word} in this comment.` });
      }
      seen.add(p.name);
      if (word === '@param') {
        checkDirection(t, s.decls[row]!, p);
        checkHints(t, s.decls[row]!, p, { start: p.nameStart, end: p.nameEnd });
      }
    }
  };
  if (namesFields(owner)) check(e.doc.params, fieldsOf(s, owner!), e.paramDecls, '@param', 'field');
  else check(e.doc.params, owner?.params, e.paramDecls, '@param', 'parameter');
  check(e.doc.tparams, owner?.tparams, e.tparamDecls, '@tparam', 'template parameter');
}

/** A `@param[dir]` against an explicit `input`/`output`/`inout` (§20.4: a parameter without one defaults to input). */
function checkDirection(t: DocTable, d: Decl, p: DocParam): void {
  if (!p.direction) return;
  const declared = d.mods & Mod.INOUT ? 'inout' : d.mods & Mod.OUTPUT ? 'out' : d.mods & Mod.INPUT ? 'in' : undefined;
  if (!declared || declared === p.direction) return;
  const word = { in: 'input', out: 'output', inout: 'inout' } as const;
  const tag = { in: '[in]', out: '[out]', inout: '[in,out]' } as const;
  t.problems.push({
    start: p.nameStart,
    end: p.nameEnd,
    severity: 2,
    code: 'doc-param-direction',
    message: `@param${tag[p.direction]} says '${p.name}' is ${word[p.direction]}, but it is declared ${word[declared]}. Change the comment to @param${tag[declared]}, or the declaration.`,
  });
}

/** The value of a numeric literal in a hint (`12`, `-3`, `0x1F`, `4'hF`), if it is one. */
export function hintNumber(text: string): bigint | undefined {
  const m = /^([-+]?)(.*)$/.exec(text.trim())!;
  const body = m[2]!;
  const q = body.indexOf("'");
  const v = q >= 0 && /^\d*$/.test(body.slice(0, q)) ? parseBased(body.slice(q)) : parseInteger(body);
  return v === undefined ? undefined : m[1] === '-' ? -v : v;
}

/** The first hint a number breaks, as `@range 1..16`, `@min 1` or `@max 16`; undefined when it keeps them all (or they are not numbers). */
export function hintBroken(h: DocHints, v: bigint): string | undefined {
  const lo = h.range?.lo !== undefined ? hintNumber(h.range.lo) : undefined;
  const hi = h.range?.hi !== undefined ? hintNumber(h.range.hi) : undefined;
  if (h.range && lo !== undefined && (h.range.loOpen ? v <= lo : v < lo)) return `@range ${h.range.text}`;
  if (h.range && hi !== undefined && (h.range.hiOpen ? v >= hi : v > hi)) return `@range ${h.range.text}`;
  const min = h.min ? hintNumber(h.min.text) : undefined;
  const max = h.max ? hintNumber(h.max.text) : undefined;
  if (min !== undefined && v < min) return `@min ${min}`;
  if (max !== undefined && v > max) return `@max ${max}`;
  return undefined;
}

/**
 * Checks hints against each other and against the declaration's own value:
 * a parameter's default, or a field's or constant's initial value.
 * `at` is where to report a declared value that breaks them.
 */
function checkHints(t: DocTable, d: Decl, h: DocHints, at: { start: number; end: number }): void {
  const hint = (start: number, end: number, message: string) => t.problems.push({ start, end, severity: 2, code: 'doc-hint', message });
  const lo = h.range?.lo !== undefined ? hintNumber(h.range.lo) : undefined;
  const hi = h.range?.hi !== undefined ? hintNumber(h.range.hi) : undefined;
  const min = h.min ? hintNumber(h.min.text) : undefined;
  const max = h.max ? hintNumber(h.max.text) : undefined;
  if (h.range && lo !== undefined && hi !== undefined && lo > hi) hint(h.range.start, h.range.end, `@range ${h.range.text} is empty: its low bound ${lo} is above its high bound ${hi}.`);
  if (h.min && h.max && min !== undefined && max !== undefined && min > max) hint(h.min.start, h.max.end > h.min.end ? h.max.end : h.min.end, `@min ${min} is above @max ${max}.`);
  const def = h.default ? hintNumber(h.default.text) : undefined;
  if (h.default && def !== undefined) {
    const o = hintBroken(h, def);
    if (o) hint(h.default.start, h.default.end, `@default ${h.default.text} is outside ${o}.`);
  }
  const declared = typeof d.value?.const === 'bigint' ? d.value.const : undefined;
  if (declared === undefined || !d.value) return;
  const what = PARAM_KINDS.has(d.kind) ? 'declared default' : 'initial value';
  if (h.default && def !== undefined && def !== declared) {
    hint(h.default.start, h.default.end, `@default ${h.default.text} does not match the ${what} of '${d.name}', ${d.value.text}.`);
  } else if (!h.default) {
    const o = hintBroken(h, declared);
    if (o) hint(at.start, at.end, `The ${what} of '${d.name}', ${d.value.text}, is outside ${o}.`);
  }
}

/** Declarations whose own comment's hints describe their value. */
const HINTED_KINDS = new Set<Decl['kind']>(['field', 'constField', 'componentField', 'variable', 'parameter', 'templateParam', 'covergroupPort', 'symbolParam', 'annotationField']);

/** A comment's own hints (outside `@param`) on the declarations it documents. */
function checkOwnHints(t: DocTable, s: FileSummary, e: DocEntry): void {
  const h = e.doc.hints;
  if (!h) return;
  const rows = e.decls.filter((r) => HINTED_KINDS.has(s.decls[r]!.kind));
  if (!rows.length) {
    const first = h.range ?? h.default ?? h.min ?? h.max!;
    const owner = e.decls.length ? s.decls[e.decls[0]!]! : undefined;
    const fix = owner && owner.params?.length ? ' For a parameter, put it after its @param.' : '';
    t.problems.push({ start: first.start, end: first.end, severity: 2, code: 'doc-hint', message: `Value hints describe a field, constant or parameter${owner ? `, not ${describe(owner)}` : ''}; this one is not used.${fix}` });
    return;
  }
  for (const r of rows) {
    const d = s.decls[r]!;
    checkHints(t, d, h, { start: d.nameStart, end: d.nameEnd });
  }
}

/**
 * The value hints of a declaration: a parameter's from its `@param` (or its
 * own trailing comment), anything else's from its own comment.
 */
export function hintsOf(t: DocTable, s: FileSummary, row: number): DocHints | undefined {
  const d = s.decls[row];
  if (!d || !HINTED_KINDS.has(d.kind)) return undefined;
  const p = paramDocOf(t, s, row);
  const fromParam = p?.param && (p.param.default || p.param.range || p.param.min || p.param.max) ? p.param : undefined;
  const own = docEntryOf(t, row)?.doc.hints;
  const ownSet = own && (own.default || own.range || own.min || own.max) ? own : undefined;
  // A parameter's @param comes first; a field's own comment comes before its type's @param.
  const h = PARAM_KINDS.has(d.kind) ? fromParam ?? own : ownSet ?? fromParam;
  return h && (h.default || h.range || h.min || h.max) ? { ...(h.default ? { default: h.default } : {}), ...(h.range ? { range: h.range } : {}), ...(h.min ? { min: h.min } : {}), ...(h.max ? { max: h.max } : {}) } : undefined;
}

// ---------------------------------------------------------------- queries

/** The doc entry of a declaration. */
export function docEntryOf(t: DocTable, row: number): DocEntry | undefined {
  const e = t.byDecl[row];
  return e === undefined || e < 0 ? undefined : t.entries[e];
}

/** The declaration whose parameter list holds `row` (a function, type, covergroup, symbol), or -1. */
export function paramOwner(s: FileSummary, row: number): number {
  const d = s.decls[row];
  if (!d) return -1;
  const owner = s.scopes[d.scope]?.decl ?? -1;
  if (owner < 0) return -1;
  const o = s.decls[owner]!;
  if (o.params?.includes(row) || o.tparams?.includes(row)) return owner;
  return FIELD_KINDS.has(d.kind) && d.scope === o.body && namesFields(o) ? owner : -1;
}

export interface ParamDoc {
  /** The `@param`/`@tparam` naming the parameter in its owner's comment. */
  param?: DocParam;
  /** The owner's comment. */
  entry?: DocEntry;
  /** The parameter's own comment (`int a, ///< doc`). */
  own?: DocEntry;
}

const PARAM_KINDS = new Set<Decl['kind']>(['parameter', 'templateParam', 'covergroupPort', 'symbolParam']);

/** What is documented about a parameter, template parameter, or field named by its type's `@param` (undefined for other declarations). */
export function paramDocOf(t: DocTable, s: FileSummary, row: number): ParamDoc | undefined {
  const d = s.decls[row];
  if (!d || !(PARAM_KINDS.has(d.kind) || FIELD_KINDS.has(d.kind))) return undefined;
  const own = docEntryOf(t, row);
  const owner = paramOwner(s, row);
  const entry = owner >= 0 ? docEntryOf(t, owner) : undefined;
  let param: DocParam | undefined;
  if (entry) {
    const i = entry.paramDecls.indexOf(row);
    const j = entry.tparamDecls.indexOf(row);
    param = i >= 0 ? entry.doc.params[i] : j >= 0 ? entry.doc.tparams[j] : undefined;
  }
  if (!own && !param) return undefined;
  return { ...(param ? { param } : {}), ...(entry && param ? { entry } : {}), ...(own ? { own } : {}) };
}

export interface DocHit {
  /** Index of the entry in `t.entries`. */
  entry: number;
  kind: 'param' | 'tparam' | DocRef['kind'];
  name: string;
  start: number;
  end: number;
  /** The declaration it names when the comment itself tells (a parameter of the documented declaration), else -1. */
  decl: number;
  /**
   * Where to resolve `name` when `decl` is -1: the body of the documented
   * declaration if it has one (its members), else the scope it is declared in.
   */
  scope: number;
}

/** The entry whose comment contains `offset`. */
function entryAt(t: DocTable, offset: number): number {
  let lo = 0;
  let hi = t.entries.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const e = t.entries[mid]!;
    if (offset < e.start) hi = mid - 1;
    else if (offset > e.end) lo = mid + 1;
    else return mid;
  }
  return -1;
}

/** What the name at `offset` inside a doc comment refers to. */
export function docHitAt(t: DocTable, s: FileSummary, offset: number): DocHit | undefined {
  const i = entryAt(t, offset);
  if (i < 0) return undefined;
  const e = t.entries[i]!;
  const owner = e.decls.length ? s.decls[e.decls[0]!]! : undefined;
  const scope = owner ? (owner.body >= 0 ? owner.body : owner.scope) : 0;
  const within = (a: number, b: number) => offset >= a && offset <= b;
  for (let k = 0; k < e.doc.params.length; k++) {
    const p = e.doc.params[k]!;
    if (within(p.nameStart, p.nameEnd)) return { entry: i, kind: 'param', name: p.name, start: p.nameStart, end: p.nameEnd, decl: e.paramDecls[k]!, scope };
  }
  for (let k = 0; k < e.doc.tparams.length; k++) {
    const p = e.doc.tparams[k]!;
    if (within(p.nameStart, p.nameEnd)) return { entry: i, kind: 'tparam', name: p.name, start: p.nameStart, end: p.nameEnd, decl: e.tparamDecls[k]!, scope };
  }
  for (const r of e.doc.refs) {
    if (!within(r.start, r.end)) continue;
    return { entry: i, kind: r.kind, name: r.name, start: r.start, end: r.end, decl: localParam(s, owner, r.name), scope };
  }
  return undefined;
}

/** A parameter or template parameter of `owner` named `name`, or -1. */
function localParam(s: FileSummary, owner: Decl | undefined, name: string): number {
  if (!owner) return -1;
  for (const r of owner.params ?? []) if (s.decls[r]!.name === name) return r;
  for (const r of owner.tparams ?? []) if (s.decls[r]!.name === name) return r;
  return -1;
}

/** The comment ranges naming a parameter: its `@param`/`@tparam` names and `@p`/`@a` words. */
export function docRefsTo(t: DocTable, s: FileSummary, row: number): { start: number; end: number }[] {
  const owner = paramOwner(s, row);
  const e = owner >= 0 ? docEntryOf(t, owner) : undefined;
  if (!e) return [];
  const name = s.decls[row]!.name;
  const out: { start: number; end: number }[] = [];
  e.doc.params.forEach((p, k) => { if (e.paramDecls[k] === row) out.push({ start: p.nameStart, end: p.nameEnd }); });
  e.doc.tparams.forEach((p, k) => { if (e.tparamDecls[k] === row) out.push({ start: p.nameStart, end: p.nameEnd }); });
  for (const r of e.doc.refs) if ((r.kind === 'p' || r.kind === 'a') && r.name === name) out.push({ start: r.start, end: r.end });
  return out.sort((a, b) => a.start - b.start);
}
