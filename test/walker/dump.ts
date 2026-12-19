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
 * A complete, readable dump of a summary. The golden tests compare it with
 * hand-checked expected output, so it prints every field the walker fills:
 * scopes with ranges, declarations with name positions, ranges, modifiers,
 * types, values and docs, every reference row with its role and flags,
 * imports, extensions, assignments, conditions and diagnostics.
 *
 * Positions are `line:column`, both 1-based, columns in UTF-16 units.
 */

import { typeText } from '../../src/walker/interfaceHash';
import { FileSummary, Mod, RefFlag, Role, Value } from '../../src/walker/summary';

const MODS = Object.entries(Mod) as [string, number][];

function v(x: Value | undefined): string {
  if (!x) return '';
  const c = x.const === undefined ? '' : ` (= ${typeof x.const === 'bigint' ? `${x.const}n` : JSON.stringify(x.const)})`;
  return `\`${x.text.replace(/\s+/g, ' ')}\`${x.truncated ? '...' : ''}${c}`;
}

export function dump(s: FileSummary, text: string): string {
  const out: string[] = [];
  const pos = (o: number) => {
    let line = 0;
    while (line + 1 < s.lineStarts.length && s.lineStarts[line + 1]! <= o) line++;
    return `${line + 1}:${o - s.lineStarts[line]! + 1}`;
  };
  const range = (a: number, b: number) => `[${pos(a)}-${pos(b)}]`;

  const rowsOf = new Map<number, number[]>();
  for (let i = 0; i < s.refs.length; i++) rowsOf.set(s.refs.head[i]!, [...(rowsOf.get(s.refs.head[i]!) ?? []), i]);
  const chain = (h: number) => {
    const rows = rowsOf.get(h)!;
    const f = s.refs.flags[h]!;
    const all = rows.reduce((a, r) => a | s.refs.flags[r]!, 0);
    const flags = [
      f & RefFlag.GLOBAL && 'global', f & RefFlag.SUPER && 'super', all & RefFlag.THIS && 'this',
      all & RefFlag.TEMPLATE && 'template', all & RefFlag.CONSTRAINT && 'constraint',
    ].filter(Boolean).join(',');
    const name = rows.map((r, i) => {
      const fl = s.refs.flags[r]!;
      const sep = i === 0 ? (f & RefFlag.GLOBAL ? '::' : '') : s.refs.flags[rows[i - 1]!]! & RefFlag.NS ? '::' : '.';
      return sep + s.strings[s.refs.name[r]!] + (fl & RefFlag.INDEXED ? '[]' : '') + (fl & RefFlag.CALLED ? '()' : '');
    }).join('');
    const steps = rows.slice(0, -1).filter((r) => s.refs.role[r] !== Role.STEP);
    const odd = steps.length ? ` ODD-STEP-ROLES` : '';
    return `${name} ${Role[s.refs.role[rows[rows.length - 1]!]!]}${flags ? ` {${flags}}` : ''} @${rows.map((r) => pos(s.refs.start[r]!)).join(',')}${odd}`;
  };

  const children = new Map<number, number[]>();
  s.scopes.forEach((sc, i) => { if (i) children.set(sc.parent, [...(children.get(sc.parent) ?? []), i]); });
  const declsIn = new Map<number, number[]>();
  s.decls.forEach((d, i) => declsIn.set(d.scope, [...(declsIn.get(d.scope) ?? []), i]));
  const refsIn = new Map<number, number[]>();
  for (const h of rowsOf.keys()) refsIn.set(s.refs.scope[h]!, [...(refsIn.get(s.refs.scope[h]!) ?? []), h]);

  const walk = (scope: number, indent: string) => {
    const sc = s.scopes[scope]!;
    const owner = sc.decl >= 0 ? ` of ${s.decls[sc.decl]!.kind} ${s.decls[sc.decl]!.name}` : '';
    out.push(`${indent}scope ${sc.kind}${sc.detail ? `(${sc.detail})` : ''}${owner}${sc.pkg ? ` pkg=${sc.pkg}` : ''}${sc.cond >= 0 ? ` if#${sc.cond}=${sc.branch}` : ''} ${range(sc.start, sc.end)}`);
    const items: [number, number, string][] = [];
    for (const d of declsIn.get(scope) ?? []) {
      const x = s.decls[d]!;
      const mods = MODS.filter(([, m]) => x.mods & m).map(([k]) => k.toLowerCase()).join(' ');
      const parts = [
        `${x.kind} ${x.name || '<missing>'} @${pos(x.nameStart)}`,
        mods && `{${mods}}`,
        x.detail && `(${x.detail})`,
        x.type && `: ${typeText(x.type)}`,
        x.super && `super ${typeText(x.super)}`,
        x.tparams && `tparams<${x.tparams.map((t) => s.decls[t]!.name).join(',')}>`,
        x.params && `params(${x.params.map((t) => s.decls[t]!.name).join(',')})`,
        x.defaultType && `default ${typeText(x.defaultType)}`,
        x.dims && `dims ${x.dims.map(v).join(' ')}`,
        x.value && `= ${v(x.value)}`,
        x.iface < 0 ? 'local' : `iface#${x.iface}`,
        x.cond >= 0 && `if#${x.cond}=${x.branch}`,
        x.doc && `doc ${range(x.doc[0], x.doc[1])}`,
        x.annotations && `@${x.annotations.map(typeText).join(' @')}`,
        x.misplaced && 'MISPLACED',
        range(x.start, x.end),
      ].filter(Boolean);
      items.push([x.start, 0, `${indent}  ${parts.join(' ')}`]);
    }
    for (const r of refsIn.get(scope) ?? []) items.push([s.refs.start[r]!, 1, `${indent}  ref ${chain(r)}`]);
    for (const c of children.get(scope) ?? []) items.push([s.scopes[c]!.start, 2, `#${c}`]);
    items.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [, kind, line] of items) {
      if (kind === 2) walk(Number(line.slice(1)), indent + '  ');
      else out.push(line);
    }
  };
  walk(0, '');
  for (const i of s.imports) out.push(`import ${i.kind} ${i.global ? '::' : ''}${i.path.map((p) => p.name).join('::')}${i.alias ? ` as ${i.alias}` : ''} in ${s.scopes[i.scope]!.kind}${i.cond >= 0 ? ` if#${i.cond}=${i.branch}` : ''} ${range(i.start, i.end)}`);
  for (const e of s.extensions) out.push(`extension ${e.kind} ${typeText(e.target)} pkg=${e.pkg || '(global)'} body#${e.scope}${e.cond >= 0 ? ` if#${e.cond}=${e.branch}` : ''} ${range(e.start, e.end)}`);
  for (const a of s.assignments) out.push(`assign ${s.strings[s.refs.name[a.ref]!]}@${pos(s.refs.start[a.ref]!)} ${a.op}${a.value ? ' ' + v(a.value) : ''} in ${s.scopes[a.scope]!.kind}`);
  s.conditions.forEach((c, i) => out.push(`condition #${i}${c.parent >= 0 ? ` in #${c.parent}=${c.parentBranch}` : ''}${c.iface ? '' : ' local'} ${JSON.stringify(c.expr, (_, x) => (typeof x === 'bigint' ? `${x}n` : x))} ${range(c.start, c.end)}`));
  for (const d of s.diagnostics) out.push(`diagnostic ${d.severity === 1 ? 'error' : 'warning'} ${d.code} ${range(d.start, d.end)}: ${d.message}`);
  return out.join('\n') + '\n';
}
