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
 * The intellisense engine: completion, signature help, hover and semantic tokens over the
 * project index, the resolver and the expression typer. It answers in
 * LSP-shaped objects with offsets (protocol.ts). It is not wired into the
 * server's providers yet.
 */

import { coreText, isCorePath } from '../index/coreLibrary';
import type { DeclSym, FileId, ProjectIndex } from '../index/projectIndex';
import type { Resolver } from '../index/resolver';
import type { Typer } from '../index/typer';
import { buildDocTable, type DocTable } from '../walker/docTable';
import { completionDetail } from '../walker/docRender';
import type { PssParser } from '../walker/parser';
import type { FileSummary } from '../walker/summary';
import { Completer } from './completion';
import { inCommentOrLiteral, withCursor, type Cursor } from './cursor';
import { hoverAt, symbolMarkdown } from './hover';
import { docCommentAt, docCompletion } from './docCompletion';
import { docTemplateAt, type DocTemplate } from './docTemplate';
import { definitionAt, implementationAt, referencesAt, typeDefinitionAt } from './navigation';
import type { Location } from '../index/queries';
import type { BitLink, CompletionList, Hover, SemanticTokens, SemanticTokensDelta, SemanticTokensLegend, SignatureHelp } from './protocol';
import { SemanticTokensCache } from './semanticTokens';
import { signatureAt } from './signature';

export interface EngineOptions {
  parser: PssParser;
  index: ProjectIndex;
  typer: Typer;
  /** The text the index holds for a file (open documents as edited); core library files need none. */
  textOf(file: FileId): string | undefined;
  /** Semantic tokens with only the standard LSP types (for clients that know no others). */
  standardTokenTypes?: boolean;
  /** Send keywords, literals, operators and comments as semantic tokens too. */
  lexicalTokens?: boolean;
}

export class Engine {
  readonly parser: PssParser;
  readonly index: ProjectIndex;
  readonly typer: Typer;
  readonly resolver: Resolver;
  private readonly texts: (file: FileId) => string | undefined;
  private readonly docTables = new WeakMap<FileSummary, DocTable>();
  /** The request's cursor, while one runs: its file reads as the patched text. */
  private cursor: Cursor | undefined;
  private readonly tokens: SemanticTokensCache;

  constructor(opts: EngineOptions) {
    this.parser = opts.parser;
    this.index = opts.index;
    this.typer = opts.typer;
    this.resolver = opts.typer.r;
    this.texts = opts.textOf;
    this.tokens = new SemanticTokensCache(opts.standardTokenTypes ?? false, opts.lexicalTokens ?? false);
  }

  /** The text of a file as the index holds it. */
  textOf(file: FileId): string | undefined {
    if (this.cursor && this.cursor.file === file) return this.cursor.text;
    const path = this.index.file(file)?.path;
    if (path && isCorePath(path)) return coreText(path);
    return this.texts(file);
  }

  /** The doc table of a file, built on first use and kept until its summary changes. */
  docTable(file: FileId): DocTable | undefined {
    const s = this.index.file(file)?.summary;
    if (!s) return undefined;
    let t = this.docTables.get(s);
    if (!t) {
      const text = this.textOf(file);
      if (text === undefined) return undefined;
      t = buildDocTable(s, text);
      this.docTables.set(s, t);
    }
    return t;
  }

  /** The one-line description of a declaration, from its doc comment. */
  brief(s: DeclSym): string | undefined {
    const t = this.docTable(s.file);
    return t ? completionDetail(t, s.row, this.index.file(s.file)?.summary) : undefined;
  }

  /** Completion at an offset of a file whose current text the index holds. */
  complete(file: FileId, offset: number): CompletionList {
    const text = this.textOf(file);
    if (text === undefined) return { items: [], isIncomplete: false };
    const tree = this.typer.treeOf(file);
    const doc = docCommentAt(tree, offset);
    const summary = this.index.file(file)?.summary;
    if (doc && summary) return { items: docCompletion(file, summary, text, doc, offset), isIncomplete: false };
    if (inCommentOrLiteral(tree, text, offset)) return { items: [], isIncomplete: false };
    const items = this.withCursor(file, text, offset, (c) => new Completer(this, c).run());
    return { items, isIncomplete: false };
  }

  /** Signature help for the call around an offset. */
  signatureHelp(file: FileId, offset: number): SignatureHelp | undefined {
    const text = this.textOf(file);
    if (text === undefined || inCommentOrLiteral(this.typer.treeOf(file), text, offset)) return undefined;
    return this.withCursor(file, text, offset, (c) => signatureAt(this, c, offset));
  }

  /** The documentation of a completion item's declaration (`completionItem/resolve`). */
  completionDoc(data: { file: number; row: number }): string | undefined {
    const f = this.index.file(data.file);
    if (!f || !f.summary.decls[data.row]) return undefined;
    return symbolMarkdown(this, { file: data.file, row: data.row });
  }

  /** Hover at an offset: the declaration, its type and value, and its documentation. */
  hover(file: FileId, offset: number, link?: BitLink): Hover | undefined {
    return hoverAt(this, file, offset, link);
  }

  /** A Doxygen comment to fill in for the declaration on `line` (zero-based). */
  docTemplate(file: FileId, line: number): DocTemplate {
    return docTemplateAt(this, file, line);
  }

  /** Where the name at `offset` is declared. */
  definition(file: FileId, offset: number): Location[] {
    return definitionAt(this, file, offset);
  }

  /** Where the type of the name at `offset` is declared. */
  typeDefinition(file: FileId, offset: number): Location[] {
    return typeDefinitionAt(this, file, offset);
  }

  /** The extensions and derived types of the type at `offset`. */
  implementation(file: FileId, offset: number): Location[] {
    return implementationAt(this, file, offset);
  }

  /** Every use of the name at `offset` in the project. */
  references(file: FileId, offset: number, includeDeclaration: boolean): Location[] {
    return referencesAt(this, file, offset, includeDeclaration);
  }

  /** The legend the semantic tokens are encoded with. */
  semanticTokensLegend(): SemanticTokensLegend {
    return this.tokens.legend();
  }

  /** The semantic tokens of a file. */
  semanticTokens(file: FileId): SemanticTokens {
    return this.tokens.full(this, file);
  }

  /** The semantic tokens of `[start, end)` of a file. */
  semanticTokensRange(file: FileId, start: number, end: number): SemanticTokens {
    return this.tokens.range(this, file, start, end);
  }

  /** The edits since the result `previousResultId`, or full tokens when that result is not the last one. */
  semanticTokensDelta(file: FileId, previousResultId: string): SemanticTokens | SemanticTokensDelta {
    return this.tokens.delta(this, file, previousResultId);
  }

  /** Forget what was sent for a closed file. */
  closeFile(file: FileId): void {
    this.tokens.drop(file);
  }

  private withCursor<T>(file: FileId, text: string, offset: number, fn: (c: Cursor) => T): T {
    return withCursor(this, file, text, offset, (c) => {
      this.cursor = c;
      try {
        return fn(c);
      } finally {
        this.cursor = undefined;
      }
    });
  }
}
