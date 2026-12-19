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
 * The doxygen walker: reads the comment run the PSS walker attached to a
 * declaration (`Decl.doc`) into its parts, for hover, completion details and
 * signature help.
 *
 * Accepted forms: block comments opened with `/**` or `/*!`, line comments
 * starting `///` or `//!`, the trailing `///<` and `//!<` (doc comments), and
 * plain block and `//` comments (kept, with `isDoc` false).
 * Tags start a line, with `@` or `\`. `@default` and `@range` right after a
 * `@param` describe that parameter. Text inside `@code` ... `@endcode` is
 * kept verbatim. Without `@brief`, the first paragraph is the brief.
 */

import type { Decl, FileSummary } from './summary';

export interface DocParam {
  name: string;
  direction?: 'in' | 'out' | 'inout';
  description: string;
  default?: string;
  range?: string;
  /** Offsets of the name in the file (with the `base` given). */
  nameStart: number;
  nameEnd: number;
}

export interface DocTag {
  /** Without `@` or `\`, lower case. */
  tag: string;
  text: string;
  start: number;
  end: number;
}

export interface DocComment {
  /** True for the doxygen forms, false for plain comments. */
  isDoc: boolean;
  brief: string;
  details: string;
  params: DocParam[];
  tparams: DocParam[];
  returns?: string;
  see: string[];
  deprecated?: string;
  /** Every other tag (author, date, note, warning, retval, todo, unknown ones...). */
  tags: DocTag[];
}

interface Line {
  text: string;
  /** Offset of `text[0]` in the file. */
  at: number;
}

const TAG = /^[@\\]([A-Za-z]+)(\[[^\]\n]*\])?/;

/** Splits a comment run into content lines without comment markers. */
function contentLines(text: string, base: number): { lines: Line[]; isDoc: boolean } {
  const lines: Line[] = [];
  let isDoc = false;
  let inBlock = false;
  const re = /\r\n|\r|\n/g;
  let start = 0;
  for (let m = re.exec(text); ; m = re.exec(text)) {
    const end = m ? m.index : text.length;
    let a = start;
    let b = end;
    while (a < b && (text[a] === ' ' || text[a] === '\t')) a++;
    if (!inBlock) {
      if (text.startsWith('/*', a)) {
        inBlock = true;
        if ((text.startsWith('/**', a) && !text.startsWith('/**/', a)) || text.startsWith('/*!', a)) {
          isDoc = true;
          a += 3;
          if (text[a] === '<') a++;
        } else a += 2;
      } else if (text.startsWith('//', a)) {
        if ((text.startsWith('///', a) && !text.startsWith('////', a)) || text.startsWith('//!', a)) {
          isDoc = true;
          a += 3;
          if (text[a] === '<') a++;
        } else a += 2;
      }
    } else {
      // A middle line of a block comment: drop the leading `*` (not `*/`).
      if (text[a] === '*' && text[a + 1] !== '/') a++;
    }
    if (inBlock) {
      const close = text.lastIndexOf('*/', b);
      if (close >= a && close < b) {
        b = close;
        inBlock = false;
        while (b > a && text[b - 1] === '*') b--;
      }
    }
    if (text[a] === ' ') a++;
    while (b > a && (text[b - 1] === ' ' || text[b - 1] === '\t')) b--;
    lines.push({ text: text.slice(a, b), at: base + a });
    if (!m) break;
    start = m.index + m[0].length;
  }
  while (lines.length && lines[0]!.text.trim() === '') lines.shift();
  while (lines.length && lines[lines.length - 1]!.text.trim() === '') lines.pop();
  return { lines, isDoc };
}

const DIRECTIONS: Record<string, DocParam['direction']> = { '[in]': 'in', '[out]': 'out', '[in,out]': 'inout', '[inout]': 'inout', '[in, out]': 'inout' };

/** Reads a comment run (its text exactly as in the file, starting at offset `base`). */
export function parseDocComment(text: string, base = 0): DocComment {
  const { lines, isDoc } = contentLines(text, base);
  const doc: DocComment = { isDoc, brief: '', details: '', params: [], tparams: [], see: [], tags: [] };
  const free: string[][] = [[]]; // untagged paragraphs
  let hasBrief = false;
  // What continuation lines extend: a setter for the current section, or null for free text.
  let extend: ((more: string) => void) | null = null;
  let lastParam: DocParam | null = null;
  let inCode = false;
  let code: string[] = [];

  const paragraph = () => { if (free[free.length - 1]!.length) free.push([]); };

  for (const line of lines) {
    const t = line.text;
    if (inCode) {
      if (/^[@\\]endcode\b/.test(t.trim())) {
        inCode = false;
        doc.details += (doc.details ? '\n\n' : '') + '```\n' + code.join('\n') + '\n```';
        code = [];
      } else code.push(t);
      continue;
    }
    if (t.trim() === '') {
      extend = null;
      lastParam = null;
      paragraph();
      continue;
    }
    const m = TAG.exec(t.trimStart());
    if (!m) {
      if (extend) extend(t.trim());
      else free[free.length - 1]!.push(t.trim());
      continue;
    }
    const lead = t.length - t.trimStart().length;
    const tag = m[1]!.toLowerCase();
    const option = m[2];
    const restAt = lead + m[0].length;
    const rest = t.slice(restAt).trim();
    const restStart = line.at + restAt + (t.slice(restAt).length - t.slice(restAt).trimStart().length);
    const wasParam: DocParam | null = lastParam;
    lastParam = null;
    switch (tag) {
      case 'brief':
      case 'short':
        hasBrief = true;
        doc.brief = rest;
        extend = (more) => { doc.brief += ' ' + more; };
        break;
      case 'details':
        paragraph();
        free[free.length - 1]!.push(rest);
        extend = null;
        hasBrief = hasBrief || doc.brief !== '';
        break;
      case 'param':
      case 'tparam': {
        const nm = /^(\S+)/.exec(rest);
        const name = nm ? nm[1]!.replace(/[,.:]$/, '') : '';
        const p: DocParam = {
          name,
          description: nm ? rest.slice(nm[0].length).trim() : '',
          nameStart: restStart,
          nameEnd: restStart + name.length,
        };
        const dir = option ? DIRECTIONS[option.replace(/\s+/g, ' ').toLowerCase()] : undefined;
        if (dir) p.direction = dir;
        (tag === 'param' ? doc.params : doc.tparams).push(p);
        extend = (more) => { p.description += (p.description ? ' ' : '') + more; };
        lastParam = p;
        break;
      }
      case 'default':
      case 'range':
        if (wasParam) {
          wasParam[tag] = rest;
          lastParam = wasParam;
          extend = (more) => { wasParam[tag] += ' ' + more; };
          break;
        }
        doc.tags.push({ tag, text: rest, start: line.at + lead, end: line.at + t.length });
        extend = null;
        break;
      case 'return':
      case 'returns':
      case 'result':
        doc.returns = rest;
        extend = (more) => { doc.returns += ' ' + more; };
        break;
      case 'see':
      case 'sa': {
        const i = doc.see.push(rest) - 1;
        extend = (more) => { doc.see[i] += ' ' + more; };
        break;
      }
      case 'deprecated':
        doc.deprecated = rest;
        extend = (more) => { doc.deprecated += ' ' + more; };
        break;
      case 'code':
        inCode = true;
        extend = null;
        break;
      default: {
        const entry: DocTag = { tag, text: rest, start: line.at + lead, end: line.at + t.length };
        doc.tags.push(entry);
        extend = (more) => { entry.text += (entry.text ? ' ' : '') + more; entry.end = entry.start + entry.text.length; };
      }
    }
  }
  if (inCode && code.length) doc.details += (doc.details ? '\n\n' : '') + '```\n' + code.join('\n') + '\n```';
  const paras = free.filter((p) => p.length).map((p) => p.join(' '));
  if (!hasBrief && paras.length) doc.brief = paras.shift()!;
  const text2 = paras.join('\n\n');
  doc.details = [text2, doc.details].filter(Boolean).join('\n\n');
  return doc;
}

/** The parsed doc comment of a declaration, if it has one. */
export function docOf(s: FileSummary, text: string, d: Decl): DocComment | undefined {
  if (!d.doc) return undefined;
  void s;
  return parseDocComment(text.slice(d.doc[0], d.doc[1]), d.doc[0]);
}
