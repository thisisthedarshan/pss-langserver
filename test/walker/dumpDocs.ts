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

/* A readable dump of a doc table, for the golden tests. */

import type { DocParam } from '../../src/walker/doxygen';
import type { DocTable } from '../../src/walker/docTable';
import { docMarkdown, paramMarkdown } from '../../src/walker/docRender';
import type { FileSummary } from '../../src/walker/summary';

export function dumpDocs(t: DocTable, s: FileSummary, text: string): string {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  const pos = (o: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= o) lo = mid;
      else hi = mid - 1;
    }
    return `${lo + 1}:${o - starts[lo]! + 1}`;
  };
  const name = (row: number) => (row < 0 ? 'UNLINKED' : `${s.decls[row]!.kind} ${s.decls[row]!.name}@${pos(s.decls[row]!.nameStart)}`);
  const q = (x: string) => JSON.stringify(x);
  const out: string[] = [];
  t.entries.forEach((e, i) => {
    const what = e.doc.file ? 'file' : e.doc.about ? `about ${e.doc.about.tag} ${q(e.doc.about.text)}` : e.decls.map(name).join(', ');
    out.push(`entry ${i} [${pos(e.start)}-${pos(e.end)}] ${e.doc.isDoc ? 'doc' : 'plain'} -> ${what}`);
    if (e.doc.brief) out.push(`  brief ${q(e.doc.brief)}`);
    if (e.doc.details) out.push(`  details ${q(e.doc.details)}`);
    const param = (word: string, p: DocParam, row: number) => {
      const hints = (['default', 'range', 'min', 'max'] as const)
        .filter((h) => p[h])
        .map((h) => {
          const v = p[h]!;
          const r = h === 'range' && p.range ? ` [${p.range.lo ?? '?'}${p.range.loOpen ? ' open' : ''}, ${p.range.hi ?? '?'}${p.range.hiOpen ? ' open' : ''}]` : '';
          return ` ${h} \`${v.text}\`@${pos(v.start)}${r}`;
        })
        .join('');
      out.push(`  ${word} ${p.name}@${pos(p.nameStart)}${p.direction ? ` (${p.direction})` : ''} -> ${name(row)} ${q(p.description)}${hints}`);
    };
    e.doc.params.forEach((p, k) => param('param', p, e.paramDecls[k]!));
    e.doc.tparams.forEach((p, k) => param('tparam', p, e.tparamDecls[k]!));
    if (e.doc.returns !== undefined) out.push(`  returns ${q(e.doc.returns)}`);
    for (const r of e.doc.retvals) out.push(`  retval ${r.value} ${q(r.description)}`);
    for (const sec of e.doc.sections) out.push(`  section ${sec.tag}${sec.title ? `(${q(sec.title)})` : ''} ${q(sec.text)}`);
    if (e.doc.deprecated !== undefined) out.push(`  deprecated ${q(e.doc.deprecated)}`);
    for (const r of e.doc.refs) out.push(`  ref ${r.kind} ${r.name}@${pos(r.start)}`);
    for (const g of e.doc.tags) out.push(`  tag ${g.tag} ${q(g.text)}`);
    const md = docMarkdown(e.doc);
    if (md) out.push('  hover | ' + md.split('\n').join('\n        | '));
  });
  const params = s.decls.map((_, row) => row).filter((row) => paramMarkdown(t, s, row) !== undefined);
  if (params.length) out.push('parameter hovers');
  for (const row of params) out.push(`  ${name(row)} | ` + paramMarkdown(t, s, row)!.split('\n').join('\n    | '));
  if (t.problems.length) out.push('problems');
  for (const p of t.problems) out.push(`  ${pos(p.start)}-${pos(p.end)} ${p.severity === 2 ? 'warning' : p.severity} ${p.code}: ${p.message}`);
  return out.join('\n') + '\n';
}
