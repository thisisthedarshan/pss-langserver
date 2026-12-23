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
 * The doxygen reader: parses the comment run the PSS walker attached to a
 * declaration (`Decl.doc`) into brief, details, parameters, return value,
 * sections and the names it refers to, with the file offset of every name.
 *
 * It follows the Doxygen manual and the rules the vscode-pss highlighter
 * documents, so what is bold in the editor is what hover shows as the brief:
 *
 * - Doc comments open with `/**` or `/*!` (not `/**` followed by `/` or more
 *   stars, unless the stars run to the end of the line: a banner), or are
 *   lines starting `///` (not `////`) or `//!`. A `<` after the opener marks a
 *   comment documenting what precedes it. Plain comments are kept as text,
 *   with `isDoc` false and no commands read.
 * - The brief is an explicit `@brief`/`@short` paragraph or, without one, the
 *   first sentence of the comment (as with JAVADOC_AUTOBRIEF): it ends at the
 *   first `.`, `!` or `?` followed by white space, at a blank line, at a
 *   command, or at a Markdown block (heading, list, quote, fence). `\.` and
 *   `.\ ` do not end it.
 * - Commands start with `@` or `\` after white space, `*`, `!`, `/`, `(` or
 *   `[`, so `a@b.c` is text. A section command (`@param`, `@return`,
 *   `@note`, ...) starts a paragraph wherever it stands, and a paragraph ends
 *   at a blank line or at the next section command.
 * - `@param[dir] a,b text`: the direction is `in`, `out` or both in any
 *   order (`[in,out]`, `[out in]`, `[inout]`); several names share the text.
 * - Parameter hints, a vscode-pss extension: `@default V`, `@range R`,
 *   `@min V` and `@max V` inside a `@param` paragraph, in any order, on its
 *   line or the lines after, describe that parameter. Elsewhere they are text.
 *   Ranges: `1-20`, `1..20`, `[1..20]`, `1:20`, `1 to 20`, `[1, 20]`, `(0, 8)`.
 * - `@code{.lang}` ... `@endcode`, `@verbatim` ... `@endverbatim`, `\f[`
 *   ... `\f]` and Markdown fences are kept verbatim; no command is read inside.
 * - `@internal` (to `@endinternal` or the end) and `@cond` ... `@endcond`
 *   are left out.
 * - Inline commands become Markdown: `@b w` bold, `@e`/`@em`/`@a w` italic,
 *   `@c`/`@p w` code, `@ref name "text"`, `@link name text @endlink`, `@n`,
 *   `\f$ x \f$`. Escapes (`\@`, `\\`, `\.`, ...) are Markdown escapes too and
 *   are passed through.
 */

import type { Decl, FileSummary } from './summary';

/** A value written in a comment, with its offsets in the file. */
export interface DocValue {
  text: string;
  start: number;
  end: number;
}

/** A `@range` hint, split into its bounds when they can be told apart. */
export interface DocRange extends DocValue {
  lo?: string;
  hi?: string;
  /** `(` or `)`: the bound is excluded. Without brackets both are included. */
  loOpen?: boolean;
  hiOpen?: boolean;
}

/** Value hints: `@default`, `@range`, `@min`, `@max`. */
export interface DocHints {
  default?: DocValue;
  range?: DocRange;
  min?: DocValue;
  max?: DocValue;
}

export interface DocParam {
  name: string;
  nameStart: number;
  nameEnd: number;
  direction?: 'in' | 'out' | 'inout';
  /** Markdown. */
  description: string;
  default?: DocValue;
  range?: DocRange;
  min?: DocValue;
  max?: DocValue;
  /** The paragraph, from the command to its last character. */
  start: number;
  end: number;
}

/**
 * A name the comment refers to: `@ref`, `@link`, `@copydoc` and friends, the
 * names of a `@see` paragraph, and the words after `@p` and `@a` (parameters).
 */
export interface DocRef {
  kind: 'ref' | 'link' | 'see' | 'copydoc' | 'copybrief' | 'copydetails' | 'p' | 'a';
  name: string;
  start: number;
  end: number;
}

export interface DocSection {
  /** Normalized: `note`, `warning`, `remark`, `author`, `throws`, `par`, `since`, ... */
  tag: string;
  /** The `@par` heading or the `@throws` name. */
  title?: string;
  /** Markdown. */
  text: string;
  start: number;
  end: number;
}

export interface DocRetval {
  value: string;
  description: string;
  start: number;
  end: number;
}

/** A command that only carries meta data (`@ingroup x`, `@anchor a`, `@hideinitializer`...). */
export interface DocTag {
  tag: string;
  text: string;
  start: number;
  end: number;
}

export interface DocComment {
  /** True for the doxygen forms, false for plain comments (whose text is all in `details`). */
  isDoc: boolean;
  /** Markdown. */
  brief: string;
  /** Markdown. */
  details: string;
  params: DocParam[];
  tparams: DocParam[];
  returns?: string;
  retvals: DocRetval[];
  /** Other sections (`@note`, `@warning`, `@since`, `@par`...), in order. */
  sections: DocSection[];
  /** The text of the `@deprecated` paragraphs (empty string for a bare `@deprecated`). */
  deprecated?: string;
  /** Value hints written outside a `@param` paragraph: they describe the declaration itself (a field, a constant). */
  hints?: DocHints;
  /** Every name referred to, by position. */
  refs: DocRef[];
  /** `@file`: the comment documents the file, not what follows it. */
  file?: true;
  /** `@fn`, `@var`, `@struct`...: the comment documents the named entity, not what follows it. */
  about?: DocTag;
  tags: DocTag[];
}

// ---------------------------------------------------------------- lines

interface Line {
  text: string;
  /** Offset of `text[0]` in the file. */
  at: number;
}

/**
 * Splits a comment run into content lines without comment markers. When the
 * run mixes doc and plain comments, only the doc comments are kept.
 */
function contentLines(text: string, base: number): { lines: Line[]; isDoc: boolean } {
  const all: (Line & { doc: boolean })[] = [];
  let prevBlock = false;
  let inBlock = false;
  let blockDoc = false;
  const re = /\r\n|\r|\n/g;
  let start = 0;
  for (let m = re.exec(text); ; m = re.exec(text)) {
    const end = m ? m.index : text.length;
    let a = start;
    let b = end;
    while (a < b && (text[a] === ' ' || text[a] === '\t')) a++;
    let doc: boolean = blockDoc;
    if (!inBlock) {
      // Separate comments are separate paragraphs.
      const opens = text.startsWith('/*', a) || (prevBlock && text.startsWith('//', a));
      if (opens && all.length) all.push({ text: '', at: base + a, doc: all[all.length - 1]!.doc });
      if (text.startsWith('/*', a)) {
        inBlock = true;
        prevBlock = true;
        const c = text[a + 2];
        if ((c === '*' || c === '!') && text[a + 3] !== '*' && text[a + 3] !== '/') {
          doc = true;
          a += 3;
        } else if (c === '*' && /^\*{2,}[ \t]*$/.test(text.slice(a + 2, b))) {
          doc = true; // a banner: `/*****` alone on its line
          a = b;
        } else {
          doc = false;
          a += 2;
          while ((text[a] === '*' || text[a] === '!') && text[a + 1] !== '/') a++;
        }
        if (doc && text[a] === '<') a++;
        blockDoc = doc;
      } else if (text.startsWith('//', a)) {
        prevBlock = false;
        doc = (text[a + 2] === '/' && text[a + 3] !== '/') || text[a + 2] === '!';
        a += doc ? 3 : 2;
        if (!doc) while (text[a] === '/') a++;
        if (doc && text[a] === '<') a++;
      } else doc = false;
    } else if (text[a] === '*' && text[a + 1] !== '/') {
      // A middle line of a block comment: drop the leading `*`s (not `*/`).
      while (text[a] === '*' && text[a + 1] !== '/') a++;
    }
    if (inBlock) {
      const close = text.slice(a, b).indexOf('*/');
      if (close >= 0) {
        b = a + close;
        inBlock = false;
        while (b > a && text[b - 1] === '*') b--;
      }
    }
    if (a < b && text[a] === ' ') a++;
    while (b > a && (text[b - 1] === ' ' || text[b - 1] === '\t')) b--;
    all.push({ text: a < b ? text.slice(a, b) : '', at: base + Math.min(a, b), doc });
    if (!m) break;
    start = m.index + m[0].length;
  }
  const isDoc = all.some((l) => l.doc);
  const lines: Line[] = (isDoc ? all.filter((l) => l.doc) : all).map(({ text: t, at }) => ({ text: t, at }));
  while (lines.length && lines[0]!.text.trim() === '') lines.shift();
  while (lines.length && lines[lines.length - 1]!.text.trim() === '') lines.pop();
  return { lines, isDoc };
}

// ---------------------------------------------------------------- vocabulary

const SECTION: Record<string, string> = {
  brief: 'brief', short: 'brief', details: 'details',
  param: 'param', tparam: 'tparam', retval: 'retval',
  return: 'return', returns: 'return', result: 'return',
  exception: 'throws', throw: 'throws', throws: 'throws',
  see: 'see', sa: 'see', deprecated: 'deprecated',
  note: 'note', warning: 'warning', attention: 'attention', important: 'important',
  remark: 'remark', remarks: 'remark', pre: 'pre', post: 'post', invariant: 'invariant',
  since: 'since', version: 'version', author: 'author', authors: 'author', date: 'date',
  copyright: 'copyright', todo: 'todo', bug: 'bug', test: 'test', par: 'par',
};

const HINT = new Set(['default', 'range', 'min', 'max']);

/** Commands naming what the comment documents (the rest of the line is the name). */
const STRUCTURAL = new Set([
  'file', 'fn', 'var', 'class', 'struct', 'union', 'enum', 'typedef', 'def', 'namespace', 'package',
  'interface', 'protocol', 'property', 'category', 'dir', 'page', 'mainpage', 'defgroup', 'example',
]);

/** Meta commands left out of the text, with how much they take: the rest of the line, one word, or nothing. */
const META: Record<string, 'line' | 'word' | 'none'> = {
  ingroup: 'line', addtogroup: 'line', weakgroup: 'line', name: 'line', headerfile: 'line',
  section: 'line', subsection: 'line', subsubsection: 'line', paragraph: 'line',
  anchor: 'word', relates: 'word', relatesalso: 'word', related: 'word', relatedalso: 'word',
  memberof: 'word', extends: 'word', implements: 'word',
  hideinitializer: 'none', showinitializer: 'none', callgraph: 'none', callergraph: 'none',
  hidecallgraph: 'none', hidecallergraph: 'none', hiderefby: 'none', showrefby: 'none',
  hiderefs: 'none', showrefs: 'none', nosubgrouping: 'none', private: 'none', protected: 'none',
  public: 'none', privatesection: 'none', protectedsection: 'none', publicsection: 'none',
  pure: 'none', static: 'none', overload: 'none', tableofcontents: 'none',
};

/** The next `@` or `\` at or after `from`, or -1. */
function nextMark(t: string, from: number): number {
  for (let i = from; i < t.length; i++) if (t[i] === '@' || t[i] === '\\') return i;
  return -1;
}

/** A command at index `i` of `t`: `@` or `\` after white space, `*`, `!`, `/`, `(`, `[` or the start. */
function commandAt(t: string, i: number): string | undefined {
  const c = t[i];
  if (c !== '@' && c !== '\\') return undefined;
  if (i > 0 && !/[\s*!/(\[]/.test(t[i - 1]!)) return undefined;
  const m = /^(?:f[$[\](){}]|[A-Za-z]+)/.exec(t.slice(i + 1, i + 40));
  return m ? m[0] : undefined;
}

/** A hint value: a quoted string, a `{...}` list, or a number, name or path. */
const VALUE = /^(?:"[^"\n]*"|\{[^}\n]*\}|[-+]?[\w.']+(?:::[\w.']+)*)/;
const RANGE = /^(?:[[(][^\])\n]*[\])]|(?:"[^"\n]*"|\{[^}\n]*\}|[-+]?[\w.']+(?:::[\w.']+)*)(?:\s*(?:\.\.|:|,|-|\bto\b)\s*(?:"[^"\n]*"|\{[^}\n]*\}|[-+]?[\w.']+(?:::[\w.']+)*))?)/;
const BOUND = String.raw`"[^"]*"|\{[^}]*\}|[-+]?[\w']+(?:\.(?!\.)[\w']*)*(?:::[\w']+)*`;
const BOUNDS = new RegExp(String.raw`^(${BOUND})\s*(?:\.\.|\bto\b|:|,|-)\s*(${BOUND})$`);

/** Splits a range hint into its bounds. */
export function splitRange(raw: string): Pick<DocRange, 'lo' | 'hi' | 'loOpen' | 'hiOpen'> {
  let inner = raw.trim();
  const out: Pick<DocRange, 'lo' | 'hi' | 'loOpen' | 'hiOpen'> = {};
  if (/^[[(]/.test(inner) && /[\])]$/.test(inner)) {
    if (inner[0] === '(') out.loOpen = true;
    if (inner[inner.length - 1] === ')') out.hiOpen = true;
    inner = inner.slice(1, -1).trim();
  }
  const m = BOUNDS.exec(inner);
  if (m) {
    out.lo = m[1]!;
    out.hi = m[2]!;
  }
  return out;
}

const NAME = /^(?:[A-Za-z_][\w]*|\\[!-~]+)/;
const REF_NAME = /^(?:::)?[A-Za-z_]\w*(?:(?:::|\.|#)[A-Za-z_]\w*)*(?:\(\))?/;

// ---------------------------------------------------------------- parts

/** One line segment of a paragraph, or a verbatim block. */
type Part = { text: string; at: number } | { code: string; lang: string; at: number };

interface Target {
  parts: Part[];
  /** Receives the paragraph when it ends. */
  done?: (md: string, end: number) => void;
  /** Free text (details). */
  free?: true;
  /** A `@see` paragraph: its names become refs. */
  see?: true;
  /** The parameters of a `@param`/`@tparam` paragraph (for hints). */
  params?: DocParam[];
  /** The `@brief` paragraph: like free text, it describes the declaration (its hints are the declaration's). */
  brief?: true;
  start: number;
}

/** Reads a comment run (its text exactly as in the file, starting at offset `base`). */
export function parseDocComment(text: string, base = 0): DocComment {
  return new Reader(text, base).read();
}

class Reader {
  private readonly doc: DocComment = { isDoc: false, brief: '', details: '', params: [], tparams: [], retvals: [], sections: [], refs: [], tags: [] };
  private readonly lines: Line[];
  /** Free paragraphs; the first one may hold the auto brief. */
  private readonly free: Target[] = [];
  private cur: Target | null = null;
  private explicitBrief: string[] = [];
  /** True while nothing but free text has been read: the first paragraph can give the brief. */
  private autoBrief = true;
  private firstFree: Target | null = null;

  constructor(text: string, base: number) {
    const { lines, isDoc } = contentLines(text, base);
    this.lines = lines;
    this.doc.isDoc = isDoc;
  }

  read(): DocComment {
    if (!this.doc.isDoc) {
      this.doc.details = dedent(this.lines.map((l) => l.text)).join('\n');
      return this.doc;
    }
    let code: { end: RegExp; lines: string[]; lang: string; at: number; fence?: string } | null = null;
    let hidden: RegExp | null = null;
    for (const line of this.lines) {
      const t = line.text;
      if (code) {
        const m = code.end.exec(t);
        if (m) {
          if (!code.fence && m.index > 0) code.lines.push(t.slice(0, m.index));
          this.code(code.lines, code.lang, code.at);
          code = null;
          this.resume(t, line.at, m.index + m[0].length);
        } else code.lines.push(t);
        continue;
      }
      if (hidden) {
        const m = hidden.exec(t);
        if (m) {
          hidden = null;
          this.resume(t, line.at, m.index + m[0].length);
        }
        continue;
      }
      if (t.trim() === '') {
        this.endParagraph(line.at);
        continue;
      }
      const fence = /^\s*(`{3,}|~{3,})\s*\{?\.?([\w+#-]*)\}?$/.exec(t.trimEnd());
      if (fence) {
        if (this.cur?.free) this.endParagraph(line.at);
        code = { end: new RegExp(`^\\s*${fence[1]![0] === '`' ? '`' : '~'}{${fence[1]!.length},}\\s*$`), lines: [], lang: fence[2] || 'pss', at: line.at, fence: fence[1]! };
        continue;
      }
      const r = this.scan(t, line.at);
      if (r) {
        if (r.kind === 'code') code = r.block;
        else hidden = r.end;
      }
    }
    if (code) this.code(code.lines, code.lang, code.at);
    const last = this.lines[this.lines.length - 1];
    this.endParagraph(last ? last.at + last.text.length : 0);
    this.finish();
    // a name of a `@see` that is also in an inline command (`@see @ref x`) counts once
    this.doc.refs = this.doc.refs.sort((a, b) => a.start - b.start).filter((r, i, all) => r.kind !== 'see' || r.start !== all[i - 1]?.start);
    return this.doc;
  }

  /** Reads the rest of a line after a verbatim block or hidden region ends on it. */
  private resume(t: string, at: number, from: number): void {
    const rest = t.slice(from);
    const lead = rest.length - rest.trimStart().length;
    if (rest.trim()) this.scan(rest.slice(lead), at + from + lead);
  }

  /**
   * Reads one line (or the rest of one), splitting it at section commands.
   * Returns a verbatim block or hidden region that runs past this line.
   */
  private scan(t: string, at: number):
    | { kind: 'code'; block: { end: RegExp; lines: string[]; lang: string; at: number } }
    | { kind: 'hidden'; end: RegExp }
    | undefined {
    let pos = 0; // start of text not yet given to a paragraph
    /** Gives `t[a..b)` to the current paragraph; text after a command loses its leading blanks. */
    const flush = (a: number, b: number) => {
      let seg = t.slice(a, b);
      if (a > 0) {
        const lead = seg.length - seg.trimStart().length;
        seg = seg.slice(lead);
        a += lead;
      }
      this.text(seg, at + a);
    };
    for (let i = nextMark(t, 0); i >= 0; i = nextMark(t, i + 1)) {
      const name = commandAt(t, i);
      if (!name) continue;
      const after = i + 1 + name.length;
      const section = SECTION[name];
      if (section) {
        flush(pos, i);
        pos = this.section(section, t, at, i, after);
        i = pos - 1;
        continue;
      }
      const forParams = !!this.cur?.params?.length;
      // Outside a @param paragraph a hint is the declaration's, in its description only (not in @return, @note...).
      if (HINT.has(name) && (forParams || !this.cur || this.cur.free || this.cur.brief)) {
        const ws = /^[ \t]*/.exec(t.slice(after))![0].length;
        const v = (name === 'range' ? RANGE : VALUE).exec(t.slice(after + ws, after + ws + 1000));
        if (!v) continue;
        // There a range needs two bounds or brackets, so that prose (`@range is unknown`) stays prose.
        if (!forParams && name === 'range' && !/^[[(]/.test(v[0]) && !BOUNDS.test(v[0])) continue;
        flush(pos, i);
        const s = at + after + ws;
        const value: DocValue = { text: v[0], start: s, end: s + v[0].length };
        const set = (h: DocHints) => {
          if (name === 'range') h.range = { ...value, ...splitRange(v[0]) };
          else h[name as 'default' | 'min' | 'max'] = { ...value };
        };
        if (forParams) {
          for (const p of this.cur!.params!) {
            set(p);
            p.end = Math.max(p.end, value.end);
          }
        } else set((this.doc.hints ??= {}));
        pos = after + ws + v[0].length;
        i = pos - 1;
        continue;
      }
      if (name === 'code' || name === 'verbatim' || name === 'f[') {
        flush(pos, i);
        let j = after;
        let lang = name === 'code' ? 'pss' : '';
        if (name === 'code') {
          const l = /^\{\.?([\w+#-]*)\}/.exec(t.slice(j));
          if (l) {
            lang = l[1] || 'pss';
            j += l[0].length;
          }
        }
        const end = name === 'code' ? /[@\\]endcode\b/ : name === 'verbatim' ? /[@\\]endverbatim\b/ : /\\f\]/;
        const rest = t.slice(j);
        const m = end.exec(rest);
        if (m) {
          this.code([rest.slice(0, m.index).trim()], name === 'f[' ? 'math' : lang, at + i);
          pos = j + m.index + m[0].length;
          i = pos - 1;
          continue;
        }
        return { kind: 'code', block: { end, lines: rest.trim() ? [rest.trim()] : [], lang: name === 'f[' ? 'math' : lang, at: at + i } };
      }
      if (name === 'internal' || name === 'cond') {
        flush(pos, i);
        const end = name === 'internal' ? /[@\\]endinternal\b/ : /[@\\]endcond\b/;
        const m = end.exec(t.slice(after));
        if (!m) return { kind: 'hidden', end };
        pos = after + m.index + m[0].length;
        i = pos - 1;
        continue;
      }
      if (name === 'endinternal' || name === 'endcond') {
        flush(pos, i);
        pos = after;
        i = pos - 1;
        continue;
      }
      if (STRUCTURAL.has(name)) {
        flush(pos, i);
        const rest = t.slice(after).trim();
        const tag: DocTag = { tag: name, text: rest, start: at + i, end: at + t.length };
        if (name === 'file') this.doc.file = true;
        else this.doc.about = tag;
        this.doc.tags.push(tag);
        this.autoBrief = false;
        return undefined;
      }
      const meta = META[name];
      if (meta) {
        flush(pos, i);
        const m = meta === 'line' ? /^.*/.exec(t.slice(after)) : meta === 'word' ? /^[ \t]*\S*/.exec(t.slice(after)) : /^/.exec('');
        const arg = m![0];
        this.doc.tags.push({ tag: name, text: arg.trim(), start: at + i, end: at + after + arg.length });
        pos = after + arg.length;
        i = pos - 1;
        continue;
      }
      // Inline and unknown commands stay in the text.
      i = after - 1;
    }
    flush(pos, t.length);
    return undefined;
  }

  /** Starts the paragraph of a section command; returns where its text starts. */
  private section(section: string, t: string, at: number, i: number, after: number): number {
    this.endParagraph(at + i);
    this.autoBrief = false;
    const start = at + i;
    let j = after;
    const skipWs = () => {
      while (j < t.length && (t[j] === ' ' || t[j] === '\t')) j++;
    };
    switch (section) {
      case 'brief': {
        const target: Target = { parts: [], start, brief: true, done: (md) => this.explicitBrief.push(md) };
        this.cur = target;
        return j;
      }
      case 'details':
        this.cur = this.newFree(start);
        return j;
      case 'param':
      case 'tparam': {
        let direction: DocParam['direction'];
        const d = /^\[([^\]\n]*)\]/.exec(t.slice(j, j + 100));
        if (d) {
          const w = d[1]!.toLowerCase().replace(/[\s,]+/g, '');
          direction = w === 'in' ? 'in' : w === 'out' ? 'out' : w === 'inout' || w === 'outin' ? 'inout' : undefined;
          j += d[0].length;
        }
        skipWs();
        const params: DocParam[] = [];
        for (;;) {
          const m = NAME.exec(t.slice(j));
          if (!m) break;
          const p: DocParam = { name: m[0], nameStart: at + j, nameEnd: at + j + m[0].length, description: '', start, end: at + j + m[0].length };
          if (direction) p.direction = direction;
          params.push(p);
          j += m[0].length;
          if (t[j] === ',' && NAME.test(t.slice(j + 1))) j++;
          else break;
        }
        if (t[j] === ':' && params.length) j++;
        (section === 'param' ? this.doc.params : this.doc.tparams).push(...params);
        this.cur = {
          parts: [],
          start,
          params,
          done: (md, end) => {
            for (const p of params) {
              p.description = md;
              p.end = Math.max(p.end, end);
            }
          },
        };
        return j;
      }
      case 'retval': {
        skipWs();
        const m = /^\S+/.exec(t.slice(j));
        const r: DocRetval = { value: m ? m[0] : '', description: '', start, end: at + j + (m ? m[0].length : 0) };
        this.doc.retvals.push(r);
        j += m ? m[0].length : 0;
        this.cur = { parts: [], start, done: (md, end) => { r.description = md; r.end = Math.max(r.end, end); } };
        return j;
      }
      case 'return':
        this.cur = { parts: [], start, done: (md) => { this.doc.returns = this.doc.returns ? this.doc.returns + '\n\n' + md : md; } };
        return j;
      case 'deprecated':
        this.cur = {
          parts: [],
          start,
          done: (md) => { this.doc.deprecated = this.doc.deprecated ? this.doc.deprecated + '\n\n' + md : md; },
        };
        this.doc.deprecated ??= '';
        return j;
      default: {
        const sec: DocSection = { tag: section, text: '', start, end: at + after };
        let title: string | undefined;
        if (section === 'par') {
          title = t.slice(j).trim();
          j = t.length;
        } else if (section === 'throws') {
          skipWs();
          const m = /^\S+/.exec(t.slice(j));
          if (m) {
            title = m[0];
            j += m[0].length;
          }
        }
        if (title) sec.title = title;
        this.doc.sections.push(sec);
        this.cur = { parts: [], start, ...(section === 'see' ? { see: true as const } : {}), done: (md, end) => { sec.text = md; sec.end = Math.max(sec.end, end); } };
        return j;
      }
    }
  }

  private newFree(start: number): Target {
    const f: Target = { parts: [], free: true, start };
    this.free.push(f);
    return f;
  }

  /** Adds text to the current paragraph (free text when there is none). */
  private text(s: string, at: number): void {
    if (!s.trim()) return;
    if (!this.cur) {
      this.cur = this.newFree(at);
      if (this.autoBrief && !this.firstFree) this.firstFree = this.cur;
    }
    this.cur.parts.push({ text: s, at });
  }

  private code(lines: string[], lang: string, at: number): void {
    if (!this.cur) this.cur = this.newFree(at);
    this.autoBrief = false;
    this.cur.parts.push({ code: dedent(lines).join('\n'), lang, at });
  }

  private endParagraph(_at: number): void {
    const c = this.cur;
    this.cur = null;
    if (!c || c.free) return; // free paragraphs are rendered at the end (the brief comes out of the first)
    const { md, end } = this.render(c.parts, c.see === true);
    c.done?.(md, end);
  }

  /** Brief and details from the free paragraphs. */
  private finish(): void {
    const paras = this.free.filter((f) => f.parts.length);
    let first = paras[0] === this.firstFree ? paras[0] : undefined;
    if (this.explicitBrief.length) first = undefined;
    const details: string[] = [];
    for (const f of paras) {
      if (f === first) {
        const { brief, rest } = splitBrief(f.parts);
        this.doc.brief = this.render(brief, false).md;
        if (rest.length) details.push(this.render(rest, false, true).md);
      } else details.push(this.render(f.parts, false, true).md);
    }
    if (this.explicitBrief.length) this.doc.brief = this.explicitBrief.join(' ');
    this.doc.brief = this.doc.brief.replace(/(?<![ \t])[ \t]*\n[ \t]*/g, ' ');
    this.doc.details = details.filter(Boolean).join('\n\n');
  }

  /** Markdown for the parts of one paragraph; records the names it refers to. */
  private render(parts: Part[], see: boolean, keepIndent = false): { md: string; end: number } {
    const out: string[] = [];
    let end = 0;
    const texts: { text: string; at: number }[] = [];
    const lines = parts.filter((p): p is { text: string; at: number } => 'text' in p);
    const indents = keepIndent ? dedentBy(lines.map((p) => p.text)) : 0;
    for (const p of parts) {
      if ('code' in p) {
        out.push('```' + p.lang + '\n' + p.code + '\n```');
        end = Math.max(end, p.at);
        continue;
      }
      const lead = keepIndent ? Math.min(indents, p.text.length - p.text.trimStart().length) : p.text.length - p.text.trimStart().length;
      const s = p.text.slice(lead).trimEnd();
      texts.push({ text: s, at: p.at + lead });
      out.push(this.inline(s, p.at + lead));
      end = Math.max(end, p.at + lead + s.length);
    }
    if (see) for (const t of texts) this.seeNames(t.text, t.at);
    return { md: out.join('\n'), end };
  }

  /** The names of a `@see` paragraph. */
  private seeNames(s: string, at: number): void {
    for (let i = 0; i < s.length; i++) {
      const prev = i > 0 ? s[i - 1]! : ' ';
      if (/[\w@\\:#./]/.test(prev)) continue;
      const m = REF_NAME.exec(s.slice(i));
      if (!m) continue;
      const word = m[0];
      if (/^(?:and|or|also|see)$/.test(word) || s.startsWith('://', i + word.length)) {
        i += word.length - 1;
        continue;
      }
      const name = word.replace(/\(\)$/, '');
      this.doc.refs.push({ kind: 'see', name, start: at + i, end: at + i + name.length });
      i += word.length - 1;
    }
  }

  /** Inline commands to Markdown. */
  private inline(s: string, at: number): string {
    let out = '';
    let i = 0;
    if (/^[@\\](?:li|arg)\s/.test(s)) {
      out = '- ';
      i = s.indexOf(' ') + 1;
    } else if (/^-#\s/.test(s)) {
      out = '1. ';
      i = 3;
    }
    let from = i;
    const word = (j: number): { w: string; start: number } | undefined => {
      let k = j;
      while (k < s.length && (s[k] === ' ' || s[k] === '\t')) k++;
      const m = /^\S+/.exec(s.slice(k));
      return m ? { w: m[0], start: k } : undefined;
    };
    for (i = nextMark(s, i); i >= 0; i = nextMark(s, i + 1)) {
      const name = commandAt(s, i);
      if (!name) continue;
      const after = i + 1 + name.length;
      let rep: string | undefined;
      let next = after;
      switch (name) {
        case 'b':
        case 'e':
        case 'em':
        case 'a':
        case 'c':
        case 'p': {
          const w = word(after);
          if (!w) {
            rep = '';
            break;
          }
          const core = /^(.*?)((?<![.,;:!?)\]])[.,;:!?)\]]*)$/.exec(w.w)!;
          const body = core[1] || w.w;
          const tail = core[1] ? core[2]! : '';
          const mark = name === 'b' ? '**' : name === 'c' || name === 'p' ? '`' : '*';
          rep = mark + body + mark + tail;
          if ((name === 'p' || name === 'a') && NAME.test(body)) this.doc.refs.push({ kind: name, name: body, start: at + w.start, end: at + w.start + body.length });
          next = w.start + w.w.length;
          break;
        }
        case 'ref':
        case 'copydoc':
        case 'copybrief':
        case 'copydetails':
        case 'link': {
          const w = word(after);
          if (!w) {
            rep = '';
            break;
          }
          const m = REF_NAME.exec(w.w);
          const nm = m ? m[0].replace(/\(\)$/, '') : w.w;
          this.doc.refs.push({ kind: name, name: nm, start: at + w.start, end: at + w.start + nm.length });
          next = w.start + (m ? m[0].length : w.w.length);
          if (name === 'ref') {
            const q = /^[ \t]*"([^"]*)"/.exec(s.slice(next));
            if (q) {
              rep = q[1]!;
              next += q[0].length;
            } else rep = '`' + nm + '`';
          } else if (name === 'link') {
            const e = /[@\\]endlink\b/.exec(s.slice(next));
            const label = (e ? s.slice(next, next + e.index) : s.slice(next)).trim();
            rep = label || '`' + nm + '`';
            next = e ? next + e.index + e[0].length : s.length;
          } else rep = '';
          break;
        }
        case 'endlink':
          rep = '';
          break;
        case 'n':
          rep = '  \n';
          break;
        case 'f$':
        case 'f(': {
          const m = (name === 'f$' ? /[@\\]f\$/ : /[@\\]f\)/).exec(s.slice(after));
          const e = m ? after + m.index : s.length;
          rep = '`' + s.slice(after, e).trim() + '`';
          next = m ? e + 3 : s.length;
          break;
        }
        default:
          i = after - 1;
          continue;
      }
      out += s.slice(from, i) + rep;
      from = next;
      i = next - 1;
    }
    return out + s.slice(from);
  }
}

/** The first sentence of the first paragraph, and what follows it. */
function splitBrief(parts: Part[]): { brief: Part[]; rest: Part[] } {
  const brief: Part[] = [];
  for (let k = 0; k < parts.length; k++) {
    const p = parts[k]!;
    if ('code' in p || (k > 0 && /^\s*(?:#{1,6}\s|[-+*]\s|-#\s|\d+[.)]\s|>\s?|[@\\](?:li|arg)\s)/.test(p.text))) {
      return { brief, rest: parts.slice(k) };
    }
    const m = /(?<!\\)[.!?](?=\s|$)/.exec(p.text);
    if (m) {
      const cut = m.index + 1;
      brief.push({ text: p.text.slice(0, cut), at: p.at });
      const tail = p.text.slice(cut);
      const lead = tail.length - tail.trimStart().length;
      const rest: Part[] = tail.trim() ? [{ text: tail.slice(lead), at: p.at + cut + lead }] : [];
      return { brief, rest: rest.concat(parts.slice(k + 1)) };
    }
    brief.push(p);
  }
  return { brief, rest: [] };
}

function dedentBy(lines: string[]): number {
  let min = Infinity;
  for (const l of lines) if (l.trim()) min = Math.min(min, l.length - l.trimStart().length);
  return min === Infinity ? 0 : min;
}

function dedent(lines: string[]): string[] {
  const n = dedentBy(lines);
  return lines.map((l) => l.slice(Math.min(n, l.length - l.trimStart().length)));
}

/** The parsed doc comment of a declaration, if it has one. */
export function docOf(s: FileSummary, text: string, d: Decl): DocComment | undefined {
  if (!d.doc) return undefined;
  void s;
  return parseDocComment(text.slice(d.doc[0], d.doc[1]), d.doc[0]);
}

/** One line for completion lists: the brief, else the first sentence of the details. */
export function summaryLine(doc: DocComment): string {
  if (doc.brief) return doc.brief.replace(/\s*\n\s*/g, ' ');
  const m = /^[^\n]*?[.!?](?=\s|$)/.exec(doc.details);
  return (m ? m[0] : doc.details.split('\n')[0] ?? '').trim();
}
