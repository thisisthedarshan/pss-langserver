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
 * Signature help: the call whose argument list holds the cursor, its
 * parameters with their types, directions and defaults, the one being typed,
 * and the documentation of the function and of each parameter (@param and
 * the parameter's own comment). Built-in string and collection methods
 * (7.6.3, 7.9) have signatures too.
 */

import { isDecl } from '../index/projectIndex';
import { typeName, type Ty } from '../index/types';
import type { CallParam, CallTarget } from '../index/typer';
import { buildDocTable } from '../walker/docTable';
import { signatureDocs } from '../walker/docRender';
import type { Node } from '../walker/parser';
import type { Cursor } from './cursor';
import type { Engine } from './engine';
import type { ParameterInformation, SignatureHelp } from './protocol';

/**
 * A parameter as written: direction, type, name and default. The last
 * parameter of a varargs function shows its generic type (`type... args`).
 */
export function paramText(e: Engine, p: CallParam, varargs: boolean): string {
  const name = (t: Ty) => typeName(t, (d) => e.resolver.decl(d).name);
  if (varargs) {
    const declared = p.sym ? e.resolver.decl(p.sym).type : undefined;
    const t = declared?.k === 'category' ? declared.text : p.type.k === 'unknown' ? 'type' : name(p.type);
    return `${t}... ${p.name}`;
  }
  return `${p.dir !== 'input' ? p.dir + ' ' : ''}${name(p.type)} ${p.name}${p.default ? ` = ${p.default}` : ''}`;
}

/** A call target's parameter list as written. */
export function paramsText(e: Engine, t: CallTarget): string[] {
  return t.params.map((p, i) => paramText(e, p, t.varargs && i === t.params.length - 1));
}

/** The innermost call whose parentheses hold `pos`, and its argument list. */
function callAround(root: Node, pos: number): { call: Node; list: Node } | undefined {
  for (let n: Node | null = root.descendantForIndex(pos, pos); n; n = n.parent) {
    const list = n.childForFieldName('arguments');
    if (!list || list.type !== 'function_parameter_list') continue;
    const close = list.lastChild;
    const closed = close?.type === ')' && !close.isMissing;
    if (pos > list.startIndex && (!closed || pos < list.endIndex)) return { call: n, list };
  }
  return undefined;
}

/** How many arguments come before `pos`: the top-level commas of the list before it. */
function activeArgument(list: Node, pos: number): number {
  let i = 0;
  for (const c of list.children) {
    if (c.startIndex >= pos) break;
    if (c.type === ',') i++;
  }
  return i;
}

export function signatureAt(e: Engine, c: Cursor, _offset: number): SignatureHelp | undefined {
  const found = callAround(c.tree.rootNode, c.start);
  if (!found) return undefined;
  const target = e.typer.callTarget(c.file, found.call);
  if (!target) return undefined;
  const name = (t: Ty) => typeName(t, (d) => e.resolver.decl(d).name);
  const fname = target.fn ? e.resolver.decl(target.fn).name : target.builtin?.name ?? '';
  let label = `${fname}(`;
  const parameters: ParameterInformation[] = [];
  let docs: { documentation?: string; params: (string | undefined)[] } = { params: [] };
  if (target.fn && isDecl(target.fn)) {
    const s = e.index.file(target.fn.file)?.summary;
    const text = e.textOf(target.fn.file);
    if (s && text !== undefined) docs = signatureDocs(target.fn.file === c.file ? buildDocTable(s, text) : e.docTable(target.fn.file)!, s, target.fn.row);
  } else if (target.builtin) {
    docs = { documentation: `${target.builtin.doc} (LRM ${target.builtin.clause})`, params: [] };
  }
  paramsText(e, target).forEach((text, i) => {
    if (i) label += ', ';
    const doc = docs.params[i];
    parameters.push({ label: [label.length, label.length + text.length], ...(doc ? { documentation: { kind: 'markdown', value: doc } } : {}) });
    label += text;
  });
  label += `): ${name(target.returns)}`;
  let active = activeArgument(found.list, c.start);
  // Past the last parameter: the varargs one takes every further argument (and an extra argument keeps the last in view).
  if (active >= target.params.length) active = Math.max(0, target.params.length - 1);
  return {
    signatures: [{ label, parameters, activeParameter: active, ...(docs.documentation ? { documentation: { kind: 'markdown', value: docs.documentation } } : {}) }],
    activeSignature: 0,
    activeParameter: active,
  };
}
