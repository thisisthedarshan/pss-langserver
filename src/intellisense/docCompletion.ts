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
 * Completion inside a doc comment: Doxygen commands after `@` or `\`, and
 * after `@param`/`@tparam` the names of what the comment documents (the
 * parameters of a function, the fields of a type) not yet documented.
 * Elsewhere in a comment nothing is offered.
 */

import type { FileId } from '../index/projectIndex';
import type { Node, Tree } from '../walker/parser';
import type { Decl, DeclKind, FileSummary } from '../walker/summary';
import { CompletionItemKind, type CompletionItem } from './protocol';

/** Doxygen commands, with what each is for. */
const COMMANDS: [string, string][] = [
  ['brief', 'A one-line summary.'],
  ['details', 'The longer description.'],
  ['param', 'A parameter (or, on a type, a field): @param name description.'],
  ['tparam', 'A template parameter: @tparam name description.'],
  ['return', 'What the function returns.'],
  ['retval', 'One return value and its meaning: @retval value meaning.'],
  ['default', 'Value hint: the usual value. Completion suggests it; constants are checked against it.'],
  ['range', 'Value hint: the allowed values, 1..16, [0..32) or 1-20. Constants outside it are warned about.'],
  ['min', 'Value hint: the smallest allowed value.'],
  ['max', 'Value hint: the largest allowed value.'],
  ['note', 'A note, shown apart.'],
  ['warning', 'A warning, shown apart.'],
  ['see', 'A reference to related declarations.'],
  ['deprecated', 'Marks the declaration deprecated, with what to use instead.'],
  ['pre', 'A precondition.'],
  ['post', 'A postcondition.'],
  ['throws', 'An error condition.'],
  ['since', 'The version it appeared in.'],
  ['author', 'The author.'],
  ['todo', 'Work still to do.'],
  ['code', 'Starts a code block (ends with @endcode).'],
  ['endcode', 'Ends a code block.'],
  ['ref', 'A link to a declaration: @ref name.'],
  ['c', 'The next word in code font.'],
  ['p', 'The next word as a parameter name.'],
  ['b', 'The next word in bold.'],
  ['e', 'The next word in italics.'],
];

const TYPE_KINDS = new Set<DeclKind>(['component', 'action', 'struct', 'buffer', 'stream', 'state', 'resource', 'monitor', 'covergroup']);
const FIELD_KINDS = new Set<DeclKind>(['field', 'constField', 'componentField', 'flowRef', 'resourceRef', 'actionHandle', 'pool']);

/** The doc comment around an offset, or undefined (not in a comment, or a plain one). */
export function docCommentAt(tree: Tree | undefined, offset: number): Node | undefined {
  if (!tree) return undefined;
  const at = Math.max(0, offset - 1);
  let n: Node | null = tree.rootNode.descendantForIndex(at, at);
  while (n && n.type !== 'comment') n = n.parent;
  if (!n) return undefined;
  if (!(offset > n.startIndex && (offset < n.endIndex || (offset === n.endIndex && n.text.startsWith('//'))))) return undefined;
  return /^(\/\*\*(?!\/)|\/\*!|\/\/\/|\/\/!)/.test(n.text) ? n : undefined;
  return undefined;
}

/** The declaration a doc comment documents: the next one after it, or (for `///<`, `/**<`) the one it trails. */
function documented(s: FileSummary, text: string, comment: Node): Decl | undefined {
  const trailing = /^(\/\*\*<|\/\/\/<|\/\/!<)/.test(comment.text);
  if (trailing) {
    let best: Decl | undefined;
    for (const d of s.decls) if (d.end <= comment.startIndex && d.nameEnd > d.nameStart && (!best || d.end > best.end)) best = d;
    return best;
  }
  let best: Decl | undefined;
  for (const d of s.decls) {
    if (d.start < comment.endIndex || d.nameEnd <= d.nameStart) continue;
    if (!best || d.start < best.start) best = d;
  }
  // Only blank lines and other comments may lie between.
  if (best && /\S/.test(text.slice(comment.endIndex, best.start).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ''))) return undefined;
  return best;
}

export function docCompletion(file: FileId, s: FileSummary, text: string, comment: Node, offset: number): CompletionItem[] {
  void file;
  const lineStart = text.lastIndexOf('\n', offset - 1) + 1;
  const before = text.slice(lineStart, offset);
  const word = /(?<![A-Za-z0-9_])[A-Za-z0-9_]*$/.exec(before)![0];
  const replace = { start: offset - word.length, end: offset + (/^[A-Za-z0-9_]*/.exec(text.slice(offset))![0].length) };
  const items: CompletionItem[] = [];
  const named = /[@\\](param|arg|tparam)(?:\s*\[[^\]@\\]*\])?\s+[A-Za-z0-9_]*$/.exec(before);
  if (named) {
    const d = documented(s, text, comment);
    if (!d) return [];
    const body = comment.text;
    const done = new Set([...body.matchAll(/[@\\](?:param|arg|tparam)(?:\s*\[[^\]@\\]*\])?\s+([A-Za-z_]\w*)/g)].map((m) => m[1]!));
    const names: { name: string; detail: string }[] = [];
    if (named[1] === 'tparam') {
      for (const r of d.tparams ?? []) names.push({ name: s.decls[r]!.name, detail: 'template parameter' });
    } else if (d.params?.length || !TYPE_KINDS.has(d.kind)) {
      for (const r of d.params ?? []) names.push({ name: s.decls[r]!.name, detail: `parameter of ${d.name}` });
    } else if (d.body >= 0) {
      for (const f of s.decls) if (f.scope === d.body && FIELD_KINDS.has(f.kind) && f.name) names.push({ name: f.name, detail: `field of ${d.name}` });
    }
    names.forEach((n, i) => {
      if (done.has(n.name) && n.name !== word) return;
      items.push({ label: n.name, kind: CompletionItemKind.Variable, detail: n.detail, sortText: String(i).padStart(5, '0'), replace });
    });
    return items;
  }
  if (/[@\\][A-Za-z]*$/.test(before)) {
    COMMANDS.forEach(([name, doc], i) => {
      items.push({ label: name, kind: CompletionItemKind.Keyword, detail: '@' + name, documentation: { kind: 'markdown', value: doc }, sortText: String(i).padStart(5, '0'), replace });
    });
  }
  return items;
}
