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
 * Structural audit of a summary against its tree. Every identifier outside
 * an ERROR subtree must be a declaration name, a reference row, or sit in a
 * position listed in IGNORED with the reason it is not a name use.
 */

import type { Node, Tree } from '../../src/walker/parser';
import type { FileSummary } from '../../src/walker/summary';

/** `parent.field` positions whose identifiers are not names of PSS entities. */
export const IGNORED: Record<string, string> = {
  'target_code_exec_block.language': 'a foreign language name (`C`, `SV`)',
  'exec_wrapper.tag': "a tool's tag around exec blocks (`_code_shadow { ... }`), not a name",
  'import_function.language': 'a foreign language name',
  'target_template_function.language': 'a foreign language name',
  'covergroup_option.name': 'a built-in option name (`weight`, `goal`)',
};

export interface Problem {
  kind: string;
  detail: string;
}

export function audit(tree: Tree, text: string, s: FileSummary): Problem[] {
  const problems: Problem[] = [];
  const accounted = new Set<number>();
  const pkgRanges: [number, number][] = [];
  for (const d of s.decls) {
    accounted.add(d.nameStart);
    if (d.kind === 'package') pkgRanges.push([d.nameStart, d.nameEnd]);
    const slice = text.slice(d.nameStart, d.nameEnd);
    const expected = d.kind === 'package' ? slice.replace(/\s+/g, '') : slice;
    if (expected !== d.name) problems.push({ kind: 'decl-name-slice', detail: `${d.kind} '${d.name}' slices to '${slice}'` });
    const sc = s.scopes[d.scope];
    if (!sc) problems.push({ kind: 'decl-scope', detail: `${d.kind} '${d.name}' has no scope ${d.scope}` });
    else if (d.start < sc.start || d.end > sc.end) problems.push({ kind: 'decl-outside-scope', detail: `${d.kind} '${d.name}' [${d.start},${d.end}] outside ${sc.kind} [${sc.start},${sc.end}]` });
    if (d.body >= 0 && s.scopes[d.body]?.decl !== s.decls.indexOf(d)) problems.push({ kind: 'decl-body', detail: `${d.kind} '${d.name}' body scope does not point back` });
  }
  for (let i = 0; i < s.refs.length; i++) {
    accounted.add(s.refs.start[i]!);
    const sc = s.scopes[s.refs.scope[i]!];
    const name = s.strings[s.refs.name[i]!]!;
    if (text.slice(s.refs.start[i]!, s.refs.end[i]!) !== name) problems.push({ kind: 'ref-slice', detail: `ref '${name}'` });
    if (!sc || s.refs.start[i]! < sc.start || s.refs.end[i]! > sc.end) problems.push({ kind: 'ref-outside-scope', detail: `ref '${name}' at ${s.refs.start[i]}` });
    const head = s.refs.head[i]!;
    if (head > i || s.refs.head[head] !== head) problems.push({ kind: 'ref-head', detail: `ref '${name}' head ${head}` });
  }
  s.scopes.forEach((sc, i) => {
    if (i === 0) return;
    const p = s.scopes[sc.parent];
    if (!p || sc.parent >= i || sc.start < p.start || sc.end > p.end) problems.push({ kind: 'scope-nesting', detail: `${sc.kind} ${i} in ${sc.parent}` });
  });
  for (const a of s.assignments) {
    if (a.ref < 0 || a.ref >= s.refs.length) problems.push({ kind: 'assignment-ref', detail: `${a.op} ref ${a.ref}` });
  }

  const unaccounted = (n: Node): void => {
    if (n.isError || n.isMissing) return;
    if (n.type === 'identifier') {
      if (accounted.has(n.startIndex) || pkgRanges.some(([a, b]) => n.startIndex >= a && n.endIndex <= b)) return;
      const parent = n.parent;
      let field = '';
      if (parent) {
        for (let i = 0; i < parent.childCount; i++) {
          if (parent.child(i)?.startIndex === n.startIndex && parent.child(i)?.type === 'identifier') {
            field = parent.fieldNameForChild(i) ?? '';
            break;
          }
        }
      }
      const key = `${parent?.type}.${field}`;
      if (!(key in IGNORED)) {
        const line = text.slice(0, n.startIndex).split('\n').length;
        problems.push({ kind: 'unaccounted', detail: `${key} '${text.slice(n.startIndex, n.endIndex)}' line ${line}` });
      }
      return;
    }
    for (const c of n.namedChildren) unaccounted(c);
  };
  unaccounted(tree.rootNode);
  return problems;
}
