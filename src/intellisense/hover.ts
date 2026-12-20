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
 * Hover: for the name under the cursor (a reference, a declaration's name,
 * or a name inside a doc comment), the declaration written out with its
 * type, modifiers and value, where it is declared, how many extensions a
 * type has, and its documentation (doc comment, @param text and hints).
 * Built-in attributes and the built-in string and collection methods have
 * hovers too.
 */

import { isBuiltin, isDecl, isPackage, type DeclSym, type FileId, type Sym } from '../index/projectIndex';
import { TYPE_KINDS } from '../index/resolver';
import { builtinMethod, deref, typeName, type Ty } from '../index/types';
import { memberMarkdown, paramMarkdown } from '../walker/docRender';
import { Mod, RefFlag, type Decl } from '../walker/summary';
import type { Engine } from './engine';
import { symbolAt } from './navigation';
import { keywordHover, numberHover } from './hoverExtras';
import type { BitLink, Hover } from './protocol';
import { paramsText } from './signature';
import { CORE_PACKAGES } from './packageDocs';

const BUILTIN_DOC: Record<string, string> = {
  comp: 'The component instance this action or monitor runs in, typed as a reference to its context component. The solver assigns it; it cannot be written (LRM 9.1.5).',
  uid: 'The unique identifier the tool gives each modeling element instance, unique across the whole model (LRM 9).',
  instance_id: 'The index of this resource object in its pool, from 0 to the pool size - 1 (LRM 9.4.1, 12.4).',
  initial: 'True for the initial state object of a state pool (LRM 9.3.3, 12.5).',
  prev: 'The state object before this one in its pool; unresolved for the initial state (LRM 9.3.3).',
};

const MOD_WORDS: [number, string][] = [
  [Mod.PUBLIC, 'public'], [Mod.PROTECTED, 'protected'], [Mod.PRIVATE, 'private'], [Mod.ABSTRACT, 'abstract'], [Mod.IMPORT, 'import'],
  [Mod.TARGET, 'target'], [Mod.SOLVE, 'solve'], [Mod.PURE, 'pure'], [Mod.STATIC, 'static'], [Mod.CONST, 'const'], [Mod.RAND, 'rand'],
  [Mod.INPUT, 'input'], [Mod.OUTPUT, 'output'], [Mod.INOUT, 'inout'], [Mod.LOCK, 'lock'], [Mod.SHARE, 'share'], [Mod.DYNAMIC, 'dynamic'],
];

const KIND_WORD: Partial<Record<Decl['kind'], string>> = {
  component: 'component', action: 'action', actionForward: 'action', overrideAction: 'override action', struct: 'struct', buffer: 'buffer',
  stream: 'stream', state: 'state', resource: 'resource', monitor: 'monitor', enum: 'enum', typedef: 'typedef', annotation: 'annotation',
  covergroup: 'covergroup', package: 'package', constraint: 'constraint', symbol: 'symbol', importClass: 'import class',
};

export function hoverAt(e: Engine, file: FileId, offset: number, link?: BitLink): Hover | undefined {
  return symbolHover(e, file, offset) ?? literalHover(e, file, offset, link);
}

function symbolHover(e: Engine, file: FileId, offset: number): Hover | undefined {
  const at = symbolAt(e, file, offset);
  if (!at) return undefined;
  if (at.syms[0]) return render(e, at.syms[0], at.range);
  // A built-in method of a string or collection.
  const i = at.ref;
  const s = e.index.file(file)!.summary;
  const refs = s.refs;
  if (i === undefined || refs.head[i] === i || refs.flags[i - 1]! & RefFlag.NS) return undefined;
  const prev = e.resolver.resolveRef(file, i - 1)[0];
  if (!prev) return undefined;
  let t = e.typer.tyOfSym(prev);
  if (refs.flags[i - 1]! & RefFlag.INDEXED) {
    const d = deref(t);
    t = d.k === 'collection' ? d.elem : t;
  }
  const m = builtinMethod(deref(t), s.strings[refs.name[i]!]!);
  if (!m) return undefined;
  const sig = `${m.name}(${m.params.map((p) => `${ty(e, p.type)} ${p.name}`).join(', ')}): ${ty(e, m.returns)}`;
  return { contents: { kind: 'markdown', value: `\`\`\`pss\n${sig}\n\`\`\`\n\n${m.doc} (LRM ${m.clause})` }, range: at.range };
}

/** A keyword or number under the cursor (in code, not in a comment or string). */
function literalHover(e: Engine, file: FileId, offset: number, link?: BitLink): Hover | undefined {
  const tree = e.typer.treeOf(file);
  if (!tree) return undefined;
  for (const at of [offset, offset - 1]) {
    if (at < 0) continue;
    const leaf = tree.rootNode.descendantForIndex(at, at);
    if (!leaf || leaf.type === 'comment' || leaf.startIndex > offset || leaf.endIndex < offset) continue;
    const h = numberHover(leaf, link) ?? keywordHover(leaf);
    if (h) return h;
  }
  return undefined;
}

function ty(e: Engine, t: Ty): string {
  return typeName(t, (d) => e.resolver.decl(d).name);
}

function render(e: Engine, sym: Sym, range: { start: number; end: number }): Hover | undefined {
  return { contents: { kind: 'markdown', value: symbolMarkdown(e, sym) }, range };
}

/** What hover shows for a symbol: its declaration, where it is, and its documentation. */
export function symbolMarkdown(e: Engine, sym: Sym): string {
  const parts: string[] = [];
  if (isPackage(sym)) {
    parts.push(code(`package ${sym.pkg}`), ...packageMarkdown(e, sym.pkg));
  } else if (isBuiltin(sym)) {
    parts.push(code(`${ty(e, e.typer.tyOfSym(sym))} ${sym.builtin}`), BUILTIN_DOC[sym.builtin] ?? '');
  } else {
    parts.push(code(signature(e, sym)));
    const where = container(e, sym);
    if (where) parts.push(`*in ${where}*`);
    const d = e.resolver.decl(sym);
    if (TYPE_KINDS.has(d.kind)) {
      const n = e.resolver.extensionsOf(sym).length;
      if (n) parts.push(`*extended in ${n} place${n === 1 ? '' : 's'}*`);
    }
    const t = e.docTable(sym.file);
    const s = e.index.file(sym.file)!.summary;
    const doc = t ? (d.kind === 'parameter' || d.kind === 'templateParam' ? paramMarkdown(t, s, sym.row) : memberMarkdown(t, s, sym.row)) : undefined;
    if (doc) parts.push(doc);
  }
  return parts.filter(Boolean).join('\n\n');
}

/** A package: what is in it (counted), and for a core library package what it is for. */
function packageMarkdown(e: Engine, pkg: string): string[] {
  const n = { types: 0, functions: 0, constants: 0 };
  for (const syms of e.index.packageMembers(pkg).values()) {
    const s = syms[0];
    if (!s || !isDecl(s)) continue;
    const d = e.resolver.decl(s);
    if (TYPE_KINDS.has(d.kind) || d.kind === 'typedef' || d.kind === 'enum') n.types++;
    else if (d.kind === 'function') n.functions++;
    else if (d.kind === 'constField' || d.mods & Mod.CONST) n.constants++;
  }
  const counts = Object.entries(n)
    .filter(([, k]) => k)
    .map(([what, k]) => `${k} ${k === 1 ? what.slice(0, -1) : what}`)
    .join(' · ');
  const doc = CORE_PACKAGES[pkg];
  if (!doc) return counts ? [`*${counts}*`] : [];
  return [
    `*built-in: PSS core library${counts ? ` · ${counts}` : ''}*`,
    doc.what,
    doc.holds.map(([label, names]) => `- **${label}**: ${names}`).join('\n'),
    `Bring its names in with \`import ${pkg}::*;\`, or name one in full: \`${pkg}::name\`.`,
    `*LRM ${doc.lrm}*`,
  ];
}

function code(text: string): string {
  return '```pss\n' + text + '\n```';
}

function mods(d: Decl): string {
  return MOD_WORDS.filter(([m]) => d.mods & m).map(([, w]) => w + ' ').join('');
}

/** The declaration written out on one line. */
export function signature(e: Engine, sym: DeclSym): string {
  const r = e.resolver;
  const d = r.decl(sym);
  const s = e.index.file(sym.file)!.summary;
  const typeText = (t: Ty) => (t.k === 'unknown' ? (d.type && d.type.k === 'category' ? d.type.text : '?') : ty(e, t));
  switch (d.kind) {
    case 'function': {
      const target = e.typer.functionTarget(sym);
      const params = paramsText(e, target);
      return `${mods(d)}function ${ty(e, target.returns)} ${d.name}(${params.join(', ')})`;
    }
    case 'enumItem': {
      const owner = s.scopes[d.scope];
      const enumName = owner && owner.decl >= 0 ? s.decls[owner.decl]!.name : r.typeOfScope(sym.file, d.scope) ? r.decl(r.typeOfScope(sym.file, d.scope)!).name : '';
      return `${enumName ? enumName + '::' : ''}${d.name}${d.value ? ` = ${d.value.text}` : ''}`;
    }
    case 'typedef':
      return `typedef ${typeText(e.typer.tyOfTypeRef(r.fromDecl(sym), d.type))} ${d.name}`;
    case 'templateParam':
      return d.type?.k === 'category' ? `${d.type.text} ${d.name}${d.defaultType ? ' = ' + typeText(e.typer.tyOfTypeRef(r.fromDecl(sym), d.defaultType)) : ''}` : `${typeText(e.typer.tyOfSym(sym))} ${d.name}${d.value ? ` = ${d.value.text}` : ''}`;
    case 'label':
      return `label ${d.name}`;
    case 'packageAlias':
      return `package ${d.name}`;
    default:
      break;
  }
  const word = KIND_WORD[d.kind];
  if (word) {
    const sup = r.supertypes(sym)[0];
    const tparams = (d.tparams ?? []).map((p) => s.decls[p]!.name);
    return `${mods(d)}${word} ${d.name}${tparams.length ? `<${tparams.join(', ')}>` : ''}${sup ? ' : ' + r.decl(sup).name : ''}`;
  }
  return `${mods(d)}${typeText(e.typer.tyOfSym(sym))} ${d.name}${d.value ? ` = ${d.value.text}` : ''}`;
}

/** The type or package a declaration belongs to, as words: `component top_c`, `package p`. */
function container(e: Engine, sym: DeclSym): string | undefined {
  const r = e.resolver;
  const d = r.decl(sym);
  const outer = r.enclosingType(sym.file, d.scope);
  if (outer && !(outer.type.file === sym.file && outer.type.row === sym.row)) {
    const od = r.decl(outer.type);
    return `${KIND_WORD[od.kind] ?? od.kind} ${od.name}`;
  }
  const pkg = e.index.file(sym.file)!.summary.scopes[d.scope]?.pkg;
  return pkg ? `package ${pkg}` : undefined;
}
