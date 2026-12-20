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

/* Syntax diagnostics from `ERROR` and `MISSING` nodes. */

import type { Node } from './parser';
import type { SyntaxDiagnostic } from './summary';

/** Diagnostics past this many in one file are dropped; the first ones matter. */
export const MAX_SYNTAX_DIAGNOSTICS = 100;

/** Adds a diagnostic for each `ERROR` and `MISSING` node, descending only where `hasError` says to. */
export function collectDiagnostics(root: Node, text: string, out: SyntaxDiagnostic[]): void {
  const go = (n: Node): void => {
    if (out.length >= MAX_SYNTAX_DIAGNOSTICS) return;
    if (n.isMissing) {
      const what = n.type.length === 1 || /^[^a-z]/.test(n.type) ? `'${n.type}'` : n.type.replace(/_/g, ' ');
      out.push({ start: n.startIndex, end: n.endIndex, severity: 1, code: 'missing', message: `Missing ${what}` });
      return;
    }
    if (n.isError) {
      const known = explain(n, text);
      if (known) {
        out.push(known);
        return;
      }
      const near = text.slice(n.startIndex, Math.min(n.endIndex, n.startIndex + 40)).split(/\r?\n/)[0]!.trim();
      out.push({ start: n.startIndex, end: n.endIndex, severity: 1, code: 'syntax', message: near ? `Syntax error near '${near}'` : 'Syntax error' });
      for (const c of n.children) if (c.isMissing) go(c);
      return;
    }
    if (!n.hasError) return;
    for (const c of n.children) go(c);
  };
  go(root);
  out.sort((a, b) => a.start - b.start);
}

/**
 * A clearer message for errors the grammar cannot name: `rand` on a component
 * field (`component c { rand int x; }`), which the component grammar has no
 * place for.
 */
function explain(n: Node, text: string): SyntaxDiagnostic | undefined {
  const body = n.parent?.type === 'component_data_declaration' ? n.parent.parent : n.parent;
  if (body?.type !== 'component_body') return undefined;
  const next = n.nextNamedSibling;
  if (next?.type !== 'component_data_declaration' && next?.type !== 'data_declaration') return undefined;
  const words = text.slice(n.startIndex, n.endIndex);
  const at = /\brand\b/.exec(words);
  if (!at || /[^\s\w]/.test(words)) return undefined;
  const start = n.startIndex + at.index;
  return {
    start,
    end: start + 4,
    severity: 1,
    code: 'misplaced',
    message: "'rand' is not allowed on a component field: component fields are not random (LRM 9.1.4.1 a). Remove 'rand'; a value that must be randomized belongs in an action or a struct.",
  };
}
