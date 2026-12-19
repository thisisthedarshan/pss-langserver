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
