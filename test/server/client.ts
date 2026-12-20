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
 * An LSP client for tests: the server runs in this process on in-memory
 * streams, and the client speaks JSON-RPC to it as an editor would.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PassThrough } from 'stream';
import { pathToFileURL } from 'url';
import { createMessageConnection, StreamMessageReader, StreamMessageWriter, type MessageConnection } from 'vscode-jsonrpc/node';
import { createConnection } from 'vscode-languageserver/node';
import type { PublishDiagnosticsParams } from 'vscode-languageserver/node';
import { startServer, type Server } from '../../src/server/server';
import { findGrammarWasm } from '../../src/walker/parser';

export interface Client {
  rpc: MessageConnection;
  server: Server;
  root: string;
  uri(rel: string): string;
  /** The latest diagnostics per URI. */
  diagnostics: Map<string, PublishDiagnosticsParams['diagnostics']>;
  /** Waits until the diagnostics of `uri` satisfy `ok`. */
  waitDiagnostics(uri: string, ok?: (d: PublishDiagnosticsParams['diagnostics']) => boolean): Promise<PublishDiagnosticsParams['diagnostics']>;
  open(rel: string, text: string): Promise<string>;
  change(rel: string, text: string, version: number): void;
  /** Waits for pending diagnostics, then stops the server and removes the folder. */
  close(): Promise<void>;
}

/** Writes `files` to a fresh folder, starts the server on it and initializes. */
export async function startClient(files: Record<string, string>, capabilities: object = {}, initializationOptions?: object): Promise<Client> {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pss-ls-')));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  const toServer = new PassThrough();
  const toClient = new PassThrough();
  const conn = createConnection(new StreamMessageReader(toServer), new StreamMessageWriter(toClient));
  const server = startServer(conn, { wasmPath: findGrammarWasm()! });
  conn.listen();
  const rpc = createMessageConnection(new StreamMessageReader(toClient), new StreamMessageWriter(toServer));
  const diagnostics = new Map<string, PublishDiagnosticsParams['diagnostics']>();
  const waiters: (() => void)[] = [];
  rpc.onNotification('textDocument/publishDiagnostics', (p: PublishDiagnosticsParams) => {
    diagnostics.set(p.uri, p.diagnostics);
    for (const w of waiters.splice(0)) w();
  });
  rpc.onRequest('client/registerCapability', () => null);
  rpc.onNotification('window/logMessage', () => undefined);
  rpc.listen();
  const rootUri = pathToFileURL(root).href;
  await rpc.sendRequest('initialize', { processId: null, rootUri, capabilities, initializationOptions, workspaceFolders: [{ uri: rootUri, name: 'w' }] });
  await rpc.sendNotification('initialized', {});
  await server.workspace.ready;
  const uri = (rel: string) => pathToFileURL(path.join(root, rel)).href;
  return {
    rpc,
    server,
    root,
    uri,
    diagnostics,
    waitDiagnostics(u, ok = () => true) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`no diagnostics for ${u}: ${JSON.stringify(diagnostics.get(u))}`)), 5000);
        const check = () => {
          const d = diagnostics.get(u);
          if (d && ok(d)) {
            clearTimeout(timer);
            resolve(d);
          } else waiters.push(check);
        };
        check();
      });
    },
    async open(rel, text) {
      await rpc.sendNotification('textDocument/didOpen', { textDocument: { uri: uri(rel), languageId: 'pss', version: 1, text } });
      return uri(rel);
    },
    change(rel, text, version) {
      void rpc.sendNotification('textDocument/didChange', { textDocument: { uri: uri(rel), version }, contentChanges: [{ text }] });
    },
    async close() {
      await new Promise((r) => setTimeout(r, 120));
      rpc.dispose();
      conn.dispose();
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}
