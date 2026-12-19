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
 * The interface hash: a digest of everything other files can see in a file
 * (declarations outside bodies, imports, extensions, `compile if` conditions),
 * without offsets. Edits inside function, exec and constraint bodies, comment
 * changes and moved text leave it unchanged, so they never trigger work in
 * other files.
 */

import { createHash } from 'crypto';
import type { SummaryBuilder } from './builder';
import type { RangeValue, TypeRef, Value } from './summary';

function value(v: Value | undefined): string {
  return v ? v.text.replace(/\s+/g, ' ') : '';
}

function ranges(r: RangeValue[] | undefined): string {
  return r ? ` in[${r.map((x) => `${value(x.low)}${x.range ? '..' : ''}${value(x.high)}`).join(',')}]` : '';
}

/** A type as offset-free text. */
export function typeText(t: TypeRef | undefined): string {
  if (!t) return '';
  switch (t.k) {
    case 'int':
    case 'bit':
      return `${t.k}${t.width ? `[${value(t.width)}]` : ''}${ranges(t.domain)}`;
    case 'string':
      return t.domain ? `string in[${t.domain.map((d) => JSON.stringify(d)).join(',')}]` : 'string';
    case 'collection':
      return `${t.kind}<${t.key ? typeText(t.key) + ',' : ''}${typeText(t.element)}${t.size ? ',' + value(t.size) : ''}>`;
    case 'ref':
      return `ref ${typeText(t.target)}`;
    case 'named':
      return (
        (t.global ? '::' : '') +
        t.path
          .map((p) => p.name + (p.args ? `<${p.args.map((a) => ('type' in a ? typeText(a.type) : value(a.value))).join(',')}>` : ''))
          .join('::') +
        ranges(t.domain)
      );
    case 'category':
      return t.text;
    default:
      return t.k;
  }
}

export function interfaceHash(b: SummaryBuilder): string {
  // Lines are collected and hashed once: one native call instead of one per line.
  const lines: string[] = [];
  const h = { update: (line: string) => lines.push(line) };
  const scopePath: string[] = [];
  for (const s of b.scopes) {
    const owner = s.decl >= 0 ? b.decls[s.decl]! : undefined;
    scopePath.push(`${s.parent >= 0 ? scopePath[s.parent] : ''}/${s.kind}:${owner ? owner.name : ''}:${s.detail ?? ''}`);
  }
  // Conditions are named by their ordinal among interface conditions, so a
  // `compile if` added inside a body does not renumber the others.
  const condId = new Map<number, number>([[-1, -1]]);
  b.conditions.forEach((c, i) => { if (c.iface) condId.set(i, condId.size - 1); });
  const cond = (c: number) => condId.get(c) ?? 'body';
  for (const d of b.decls) {
    if (d.iface < 0) continue;
    h.update(
      [
        'D', d.kind, d.name, scopePath[d.scope], d.mods, d.detail ?? '', typeText(d.type), typeText(d.super), typeText(d.defaultType),
        value(d.value), (d.dims ?? []).map(value).join(','), (d.annotations ?? []).map(typeText).join(','),
        `${cond(d.cond)}:${d.branch}`, d.misplaced ? 'm' : '',
      ].join('\u0001') + '\n',
    );
  }
  for (const i of b.imports) {
    h.update(['I', i.kind, i.global, i.path.map((p) => p.name).join('::'), i.alias ?? '', scopePath[i.scope], `${cond(i.cond)}:${i.branch}`].join('\u0001') + '\n');
  }
  for (const e of b.extensions) {
    h.update(['E', e.kind, typeText(e.target), e.pkg, scopePath[e.scope], `${cond(e.cond)}:${e.branch}`].join('\u0001') + '\n');
  }
  for (const c of b.conditions) {
    if (!c.iface) continue;
    h.update(['C', cond(c.parent), c.parentBranch, JSON.stringify(c.expr, (_, v) => (typeof v === 'bigint' ? `${v}n` : v))].join('\u0001') + '\n');
  }
  return createHash('sha256').update(lines.join('')).digest('hex');
}
