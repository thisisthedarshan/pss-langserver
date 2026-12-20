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
 * The language server: initialization, document sync, and the features of
 * the new walker, index and intellisense engine. The entry point
 * (pss-langserver.ts) creates the connection and calls startServer.
 */

import {
  DiagnosticSeverity,
  DidChangeWatchedFilesNotification,
  FileChangeType,
  TextDocuments,
  TextDocumentSyncKind,
  type Connection,
  type Diagnostic,
  type Hover,
  type InitializeParams,
  type InitializeResult,
  type ServerCapabilities,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { fileURLToPath } from 'url';
import { Workspace, type Position } from './workspace';
import type { FileId } from '../index/projectIndex';

export interface ServerOptions {
  /** Grammar file, for tests. */
  wasmPath?: string;
  /** Capabilities still served by older code, merged into the result of initialize. */
  extraCapabilities?: ServerCapabilities;
  /** Hooks for older code. */
  onInitialize?: (params: InitializeParams) => void;
  onInitialized?: () => void;
}

export interface Server {
  documents: TextDocuments<TextDocument>;
  workspace: Workspace;
}

const SEVERITY: Record<number, DiagnosticSeverity> = {
  1: DiagnosticSeverity.Error,
  2: DiagnosticSeverity.Warning,
  3: DiagnosticSeverity.Information,
  4: DiagnosticSeverity.Hint,
};

export function startServer(connection: Connection, opts: ServerOptions = {}): Server {
  const documents = new TextDocuments(TextDocument);
  const pending = new Set<string>();
  let flush: NodeJS.Timeout | undefined;
  const workspace = new Workspace({
    ...(opts.wasmPath ? { wasmPath: opts.wasmPath } : {}),
    onUpdate: (uris) => {
      for (const u of uris) pending.add(u);
      flush ??= setTimeout(publish, 50);
    },
  });

  const publish = (): void => {
    flush = undefined;
    for (const uri of pending) {
      if (!documents.get(uri)) continue;
      try {
        const diagnostics: Diagnostic[] = workspace.diagnostics(uri).map((p) => ({ range: p.range, severity: SEVERITY[p.severity], code: p.code, source: 'pss', message: p.message }));
        void connection.sendDiagnostics({ uri, diagnostics });
      } catch (e) {
        connection.console.error(`diagnostics for ${uri}: ${(e as Error).stack}`);
      }
    }
    pending.clear();
  };

  let watchDynamic = false;
  connection.onInitialize((params: InitializeParams): InitializeResult => {
    const folders = (params.workspaceFolders ?? []).map((f) => fileURLToPath(f.uri));
    if (!folders.length && params.rootUri) folders.push(fileURLToPath(params.rootUri));
    watchDynamic = !!params.capabilities.workspace?.didChangeWatchedFiles?.dynamicRegistration;
    opts.onInitialize?.(params);
    workspace.start(folders).catch((e: Error) => connection.console.error(`indexing failed: ${e.stack}`));
    return {
      capabilities: {
        ...opts.extraCapabilities,
        textDocumentSync: TextDocumentSyncKind.Incremental,
        hoverProvider: true,
        workspace: { workspaceFolders: { supported: true } },
      },
    };
  });

  connection.onInitialized(() => {
    if (watchDynamic) void connection.client.register(DidChangeWatchedFilesNotification.type, { watchers: [{ globPattern: '**/*.pss' }] });
    opts.onInitialized?.();
  });

  documents.onDidOpen((e) => {
    workspace.open(e.document.uri, e.document.getText(), e.document.version).catch((err: Error) => connection.console.error(`open ${e.document.uri}: ${err.stack}`));
  });
  documents.onDidChangeContent((e) => workspace.change(e.document.uri, e.document.getText(), e.document.version));
  documents.onDidClose((e) => {
    workspace.close(e.document.uri);
    void connection.sendDiagnostics({ uri: e.document.uri, diagnostics: [] });
  });
  connection.onDidChangeWatchedFiles((p) => workspace.filesChanged(p.changes.map((c) => ({ uri: c.uri, deleted: c.type === FileChangeType.Deleted }))));

  /** The file and offset of a position in an open document, once the index is ready. */
  const at = async (uri: string, pos: Position): Promise<{ file: FileId; offset: number } | undefined> => {
    await workspace.ready;
    const file = workspace.fileOf(uri);
    return file === undefined ? undefined : { file, offset: workspace.offsetAt(file, pos) };
  };

  connection.onHover(async (p): Promise<Hover | null> => {
    const where = await at(p.textDocument.uri, p.position);
    const h = where && workspace.engine.hover(where.file, where.offset);
    return h ? { contents: h.contents, range: workspace.rangeOf(where.file, h.range.start, h.range.end) } : null;
  });

  documents.listen(connection);
  return { documents, workspace };
}
