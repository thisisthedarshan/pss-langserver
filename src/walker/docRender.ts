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
 * Markdown for hover, signature help and completion details, from the doc
 * table. The code signature itself is the caller's: these render the comment.
 */

import type { DocComment, DocHints, DocParam } from './doxygen';
import { summaryLine } from './doxygen';
import { docEntryOf, paramDocOf, type DocTable } from './docTable';
import type { FileSummary } from './summary';

const LABEL: Record<string, string> = {
  note: 'Note', warning: 'Warning', attention: 'Attention', important: 'Important', remark: 'Remark',
  pre: 'Precondition', post: 'Postcondition', invariant: 'Invariant', since: 'Since', version: 'Version',
  author: 'Author', date: 'Date', copyright: 'Copyright', todo: 'To do', bug: 'Bug', test: 'Test',
  throws: 'Throws', see: 'See also',
};

/** `Default: 64 · Range: [1..4096] · Min: 1 · Max: 16`, or '' when the parameter has no hints. */
export function hintsLine(p: DocHints): string {
  const out: string[] = [];
  if (p.default) out.push(`Default: \`${p.default.text}\``);
  if (p.range) out.push(`Range: \`${p.range.text}\``);
  if (p.min) out.push(`Min: \`${p.min.text}\``);
  if (p.max) out.push(`Max: \`${p.max.text}\``);
  return out.join(' · ');
}

const DIR = { in: 'in', out: 'out', inout: 'in, out' } as const;

/** One parameter: `` `len` *(in, out)* — number of bytes `` and its hints. */
export function paramLine(p: DocParam): string {
  const head = '`' + p.name + '`' + (p.direction ? ` *(${DIR[p.direction]})*` : '');
  const hints = hintsLine(p);
  return [head + (p.description ? ' — ' + p.description.replace(/\n/g, ' ') : ''), hints].filter(Boolean).join(' · ');
}

/** The whole comment as Markdown. */
export function docMarkdown(doc: DocComment, opts: { params?: boolean } = {}): string {
  if (!doc.isDoc) return doc.details;
  const out: string[] = [];
  if (doc.deprecated !== undefined) out.push('**Deprecated**' + (doc.deprecated ? ' ' + doc.deprecated : ''));
  if (doc.brief) out.push(doc.brief);
  if (doc.details) out.push(doc.details);
  if (doc.hints) out.push(hintsLine(doc.hints));
  if (opts.params !== false) {
    if (doc.tparams.length) out.push('**Template parameters**\n' + doc.tparams.map((p) => '- ' + paramLine(p)).join('\n'));
    if (doc.params.length) out.push('**Parameters**\n' + doc.params.map((p) => '- ' + paramLine(p)).join('\n'));
  }
  if (doc.returns) out.push('**Returns** ' + doc.returns);
  if (doc.retvals.length) out.push('**Return values**\n' + doc.retvals.map((r) => '- `' + r.value + '`' + (r.description ? ' — ' + r.description : '')).join('\n'));
  for (const s of doc.sections) {
    const label = s.tag === 'par' ? s.title ?? '' : LABEL[s.tag] ?? s.tag;
    const title = s.tag === 'throws' && s.title ? ' `' + s.title + '`' : '';
    out.push((label ? '**' + label + '**' + title + ' ' : '') + s.text);
  }
  return out.join('\n\n');
}

/** The doc of a declaration as Markdown, or undefined. */
export function declMarkdown(t: DocTable, row: number): string | undefined {
  const e = docEntryOf(t, row);
  return e ? docMarkdown(e.doc) || undefined : undefined;
}

/** A declaration's doc as Markdown: its own comment, then (for a field) what its type's `@param` says about it. */
export function memberMarkdown(t: DocTable, s: FileSummary, row: number): string | undefined {
  const own = declMarkdown(t, row);
  const p = paramDocOf(t, s, row)?.param;
  if (!p) return own;
  const out = own ? [own] : [];
  if (p.description) out.push(p.description);
  const hints = hintsLine(p);
  if (hints) out.push(hints);
  return out.join('\n\n') || undefined;
}

/** What is documented about a parameter, as Markdown (its `@param` and its own comment). */
export function paramMarkdown(t: DocTable, s: FileSummary, row: number): string | undefined {
  const pd = paramDocOf(t, s, row);
  if (!pd) return undefined;
  const out: string[] = [];
  if (pd.param) {
    const p = pd.param;
    const dir = p.direction ? `*(${DIR[p.direction]})* ` : '';
    if (dir || p.description) out.push(dir + p.description);
    const hints = hintsLine(p);
    if (hints) out.push(hints);
  }
  if (pd.own) {
    const md = docMarkdown(pd.own.doc);
    if (md) out.push(md);
  }
  return out.join('\n\n') || undefined;
}

export interface SignatureDocs {
  /** The function's comment without its parameters. */
  documentation?: string;
  /** For each parameter in declaration order. */
  params: (string | undefined)[];
}

/** Documentation for signature help of a function (or anything with a parameter list). */
export function signatureDocs(t: DocTable, s: FileSummary, row: number): SignatureDocs {
  const e = docEntryOf(t, row);
  const d = s.decls[row];
  const documentation = e ? docMarkdown(e.doc, { params: false }) : '';
  return {
    ...(documentation ? { documentation } : {}),
    params: (d?.params ?? []).map((p) => paramMarkdown(t, s, p)),
  };
}

/** One line for a completion item: the brief, or the first sentence (for a field without its own, its type's `@param`). */
export function completionDetail(t: DocTable, row: number, s?: FileSummary): string | undefined {
  const e = docEntryOf(t, row);
  const own = e ? summaryLine(e.doc) || undefined : undefined;
  return own ?? (s ? paramDocOf(t, s, row)?.param?.description || undefined : undefined);
}
