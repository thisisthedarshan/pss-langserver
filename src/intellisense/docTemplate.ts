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
 * Doc comment templates: for the declaration on a line, a Doxygen comment to
 * fill in, in the form the doc reader parses (@brief, @tparam, @param,
 * @return). Serves the client's "generate doxygen comment" command.
 */

import type { FileId } from '../index/projectIndex';
import type { Decl, DeclKind } from '../walker/summary';
import type { Engine } from './engine';

export interface DocTemplate {
  /** The name documented, or '' when the line declares nothing. */
  keyword: string;
  content: string;
}

/** Declarations a template is offered for: types, functions, and the fields and constants other code reads. */
const DOCUMENTED = new Set<DeclKind>([
  'package', 'component', 'action', 'actionForward', 'overrideAction', 'monitor', 'struct', 'buffer', 'stream', 'state',
  'resource', 'enum', 'enumItem', 'typedef', 'importClass', 'annotation', 'annotationField', 'covergroup', 'coverpoint',
  'cross', 'function', 'symbol', 'field', 'constField', 'componentField', 'actionHandle', 'pool', 'flowRef', 'resourceRef',
  'covergroupInstance', 'constraint',
]);

/** The template for the first documentable declaration whose name is on `line` (zero-based). */
export function docTemplateAt(e: Engine, file: FileId, line: number): DocTemplate {
  const s = e.index.file(file)?.summary;
  if (!s || line < 0 || line >= s.lineStarts.length) return { keyword: '', content: '' };
  const from = s.lineStarts[line]!;
  const to = line + 1 < s.lineStarts.length ? s.lineStarts[line + 1]! : Infinity;
  const d = s.decls.find((x) => x.nameStart >= from && x.nameStart < to && x.nameEnd > x.nameStart && DOCUMENTED.has(x.kind));
  if (!d) return { keyword: '', content: '' };
  const lines = [`@brief ${d.name}`];
  const name = (row: number) => s.decls[row]!.name;
  for (const r of d.tparams ?? []) lines.push(`@tparam ${name(r)}`);
  for (const r of d.params ?? []) lines.push(`@param ${name(r)}`);
  if ((d.kind === 'function' || d.kind === 'symbol') && returnsValue(d)) lines.push('@return');
  if (lines.length === 1) return { keyword: d.name, content: `/** ${lines[0]} */` };
  return { keyword: d.name, content: ['/**', ...lines.map((l) => ` * ${l}`), ' */'].join('\n') };
}

const returnsValue = (d: Decl): boolean => d.type !== undefined && d.type.k !== 'void';
