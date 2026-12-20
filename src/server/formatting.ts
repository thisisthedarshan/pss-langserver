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
 * Document formatting for the editor: reads the PSS.* settings of the file,
 * runs the formatter (src/format/) and answers with the one edit that turns
 * the text into the result, or none when the formatter left it unchanged.
 */

import {
  DidChangeConfigurationNotification,
  TextEdit,
  type Connection,
  type InitializeParams,
  type TextDocuments,
} from 'vscode-languageserver/node';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import { fileURLToPath } from 'url';
import { formatText } from '../format/formatter';
import { updateHeader } from '../format/header';
import { FormatOptions, normalizeOptions } from '../format/options';
import { diffEdit } from '../walker/parser';
import type { Workspace } from './workspace';

export class Formatting {
  private configurable = false;
  private pushed: Record<string, unknown> = {};
  private readonly settings = new Map<string, Promise<FormatOptions>>();

  constructor(private readonly connection: Connection, private readonly documents: TextDocuments<TextDocument>, private readonly workspace: Workspace) {
    documents.onDidClose((e) => this.settings.delete(e.document.uri));
    connection.onDocumentFormatting((p) => this.format(p.textDocument.uri));
  }

  /** The PSS settings changed: `settings` is what the client pushed, if it pushes them. */
  changed(settings: unknown): void {
    this.settings.clear();
    if (!this.configurable) this.pushed = asRecord(asRecord(settings).PSS);
  }

  initialize(params: InitializeParams): void {
    this.configurable = !!params.capabilities.workspace?.configuration;
  }

  initialized(): void {
    if (this.configurable) void this.connection.client.register(DidChangeConfigurationNotification.type, undefined);
  }

  private options(uri: string): Promise<FormatOptions> {
    if (!this.configurable) return Promise.resolve(normalizeOptions(this.pushed));
    let o = this.settings.get(uri);
    if (!o) {
      o = this.connection.workspace.getConfiguration({ scopeUri: uri, section: 'PSS' }).then((v) => normalizeOptions(asRecord(v)));
      this.settings.set(uri, o);
    }
    return o;
  }

  private async format(uri: string): Promise<TextEdit[]> {
    const doc = this.documents.get(uri);
    if (!doc) return [];
    await this.workspace.ready;
    const o = await this.options(uri);
    const text = doc.getText();
    const input = o.autoFormatHeader && uri.startsWith('file:') ? updateHeader(text, fileURLToPath(uri), o.fileAuthor) : text;
    const r = formatText(input, (t) => this.workspace.parser.parse(t), o);
    if (r.refused) {
      this.connection.console.warn(`formatting ${uri}: left unchanged, ${r.refused}`);
      return [];
    }
    const e = diffEdit(text, r.text);
    if (!e) return [];
    return [TextEdit.replace({ start: doc.positionAt(e.startIndex), end: doc.positionAt(e.oldEndIndex) }, r.text.slice(e.startIndex, e.newEndIndex))];
  }
}

export const asRecord = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
