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
  type SignatureHelp,
  type Location,
  type SemanticTokens,
  type SemanticTokensDelta,
  type CompletionItem,
  type CompletionList,
  InsertTextFormat,
  type InitializeParams,
  type InitializeResult,
  type ServerCapabilities,
  type MarkupContent,
  type Range,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { otherHost } from './fileList';
import { asRecord, Formatting } from './formatting';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { Workspace, type Position } from './workspace';
import type { BitLink } from '../intellisense/protocol';
import { semanticTokensLegend } from '../intellisense/semanticTokens';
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
    log: (m) => connection.console.log(m),
    ...(opts.wasmPath ? { wasmPath: opts.wasmPath } : {}),
    onLists: (lists) => {
      if (initialized) void connection.sendNotification('pss/fileLists', lists);
    },
    onUpdate: (uris, interfaceChanged) => {
      for (const u of uris) pending.add(u);
      refreshTokens ||= interfaceChanged;
      flush ??= setTimeout(publish, 50);
    },
  });

  const formatting = new Formatting(connection, documents, workspace);
  let initialized = false;
  let configurable = false;
  let folders: string[] = [];

  /** Applies PSS.primaryFileList: a path, absolute or relative to the first workspace folder. */
  const primaryFromSettings = (pss: unknown): void => {
    const v = asRecord(pss).primaryFileList;
    const list = typeof v === 'string' && v.trim() !== '' ? path.resolve(folders[0] ?? '.', v.trim()) : undefined;
    workspace.setPrimaryList(list !== undefined && otherHost(list, folders) ? undefined : list);
  };
  const pullSettings = (): void => {
    if (configurable) void connection.workspace.getConfiguration({ section: 'PSS' }).then(primaryFromSettings, () => undefined);
  };
  connection.onDidChangeConfiguration((change) => {
    formatting.changed(change.settings);
    if (configurable) pullSettings();
    else primaryFromSettings(asRecord(change.settings).PSS);
  });
  connection.onRequest('pss/fileLists', async () => {
    await workspace.ready;
    return workspace.fileLists();
  });

  const publish = (): void => {
    flush = undefined;
    // Names in open files may now resolve to other kinds: ask for their tokens again.
    if (refreshTokens && tokenRefresh) void connection.languages.semanticTokens.refresh();
    refreshTokens = false;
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
  let snippets = false;
  let tokenRefresh = false;
  let refreshTokens = false;
  let bitEdits: BitEditOption | undefined;
  connection.onInitialize((params: InitializeParams): InitializeResult => {
    folders = (params.workspaceFolders ?? []).map((f) => fileURLToPath(f.uri));
    if (!folders.length && params.rootUri) folders.push(fileURLToPath(params.rootUri));
    watchDynamic = !!params.capabilities.workspace?.didChangeWatchedFiles?.dynamicRegistration;
    snippets = params.capabilities.textDocument?.completion?.completionItem?.snippetSupport ?? false;
    tokenRefresh = params.capabilities.workspace?.semanticTokens?.refreshSupport ?? false;
    workspace.standardTokenTypes = useStandardTokenTypes(params);
    workspace.lexicalTokens = (params.initializationOptions as { lexicalTokens?: unknown } | undefined)?.lexicalTokens === true;
    bitEdits = bitEditOption(params);
    formatting.initialize(params);
    configurable = !!params.capabilities.workspace?.configuration;
    opts.onInitialize?.(params);
    const legend = semanticTokensLegend(workspace.standardTokenTypes);
    workspace.start(folders).catch((e: Error) => connection.console.error(`indexing failed: ${e.stack}`));
    return {
      capabilities: {
        ...opts.extraCapabilities,
        textDocumentSync: TextDocumentSyncKind.Incremental,
        hoverProvider: true,
        completionProvider: { triggerCharacters: ['.', ':', '(', ',', ' ', '@'], resolveProvider: true },
        signatureHelpProvider: { triggerCharacters: ['(', ','], retriggerCharacters: [')'] },
        semanticTokensProvider: { legend, range: true, full: { delta: true } },
        definitionProvider: true,
        declarationProvider: true,
        typeDefinitionProvider: true,
        implementationProvider: true,
        documentFormattingProvider: true,
        referencesProvider: true,
        workspace: { workspaceFolders: { supported: true } },
      },
    };
  });

  connection.onInitialized(() => {
    if (watchDynamic) void connection.client.register(DidChangeWatchedFilesNotification.type, { watchers: [{ globPattern: '**/*.{pss,f,psf}' }] });
    formatting.initialized();
    initialized = true;
    pullSettings();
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
    if (!where) return null;
    const file = where.file;
    const link = bitEdits && bitLink(bitEdits, p.textDocument.uri, (start, end) => workspace.rangeOf(file, start, end));
    const h = workspace.engine.hover(file, where.offset, link);
    if (!h) return null;
    // only the server's own links stay live: any in text from the files (a doc comment) are made inert
    const contents = h.links ? h.contents : { ...h.contents, value: inertMarkdown(h.contents.value) };
    return { contents, range: workspace.rangeOf(file, h.range.start, h.range.end) };
  });

  connection.onCompletion(async (p): Promise<CompletionList> => {
    const where = await at(p.textDocument.uri, p.position);
    if (!where) return { isIncomplete: false, items: [] };
    const list = workspace.engine.complete(where.file, where.offset);
    const range = (r: { start: number; end: number }) => workspace.rangeOf(where.file, r.start, r.end);
    return {
      isIncomplete: list.isIncomplete,
      items: list.items.map((i): CompletionItem => {
        const snippet = i.insertTextFormat === InsertTextFormat.Snippet;
        const text = i.insertText ?? i.label;
        return {
          label: i.label,
          kind: i.kind,
          ...(i.detail !== undefined ? { detail: i.detail } : {}),
          ...(i.documentation ? { documentation: { ...i.documentation, value: inertMarkdown(i.documentation.value) } } : {}),
          sortText: i.sortText,
          ...(i.filterText !== undefined ? { filterText: i.filterText } : {}),
          ...(i.data ? { data: i.data } : {}),
          insertTextFormat: snippet && snippets ? InsertTextFormat.Snippet : InsertTextFormat.PlainText,
          textEdit: { range: range(i.replace), newText: snippet && !snippets ? plainSnippet(text) : text },
        };
      }),
    };
  });

  connection.onCompletionResolve(async (item): Promise<CompletionItem> => {
    await workspace.ready;
    const data = item.data as { file?: unknown; row?: unknown } | undefined;
    if (typeof data?.file !== 'number' || typeof data.row !== 'number') return item;
    const doc = workspace.engine.completionDoc({ file: data.file, row: data.row });
    return doc ? { ...item, documentation: { kind: 'markdown', value: inertMarkdown(doc) } } : item;
  });

  connection.onSignatureHelp(async (p): Promise<SignatureHelp | null> => {
    const where = await at(p.textDocument.uri, p.position);
    // Offsets in a signature are within its label, so they pass through as they are.
    const help = where && workspace.engine.signatureHelp(where.file, where.offset);
    if (!help) return null;
    const inert = <T extends { documentation?: string | MarkupContent }>(x: T): T =>
      typeof x.documentation === 'object' ? { ...x, documentation: { ...x.documentation, value: inertMarkdown(x.documentation.value) } } : x;
    return { ...help, signatures: help.signatures.map((sig) => ({ ...inert(sig), parameters: sig.parameters?.map(inert) })) };
  });

  const tokensOf = async (uri: string): Promise<FileId | undefined> => {
    await workspace.ready;
    return workspace.fileOf(uri);
  };
  connection.languages.semanticTokens.on(async (p): Promise<SemanticTokens> => {
    const file = await tokensOf(p.textDocument.uri);
    return file === undefined ? { data: [] } : workspace.engine.semanticTokens(file);
  });
  connection.languages.semanticTokens.onDelta(async (p): Promise<SemanticTokens | SemanticTokensDelta> => {
    const file = await tokensOf(p.textDocument.uri);
    return file === undefined ? { data: [] } : workspace.engine.semanticTokensDelta(file, p.previousResultId);
  });
  connection.languages.semanticTokens.onRange(async (p): Promise<SemanticTokens> => {
    const file = await tokensOf(p.textDocument.uri);
    if (file === undefined) return { data: [] };
    return workspace.engine.semanticTokensRange(file, workspace.offsetAt(file, p.range.start), workspace.offsetAt(file, p.range.end));
  });

  /** Offsets in the index as LSP locations; files without a URI (the built-in core library) are left out. */
  const locations = (locs: { file: FileId; start: number; end: number }[]): Location[] =>
    locs.flatMap((l) => {
      const uri = workspace.uriOf(l.file);
      return uri ? [{ uri, range: workspace.rangeOf(l.file, l.start, l.end) }] : [];
    });
  const definition = async (p: { textDocument: { uri: string }; position: Position }): Promise<Location[]> => {
    const where = await at(p.textDocument.uri, p.position);
    return where ? locations(workspace.engine.definition(where.file, where.offset)) : [];
  };
  connection.onDefinition(definition);
  // PSS has no separate declarations, but for forward action declarations, which resolve to the action.
  connection.onDeclaration(definition);
  connection.onTypeDefinition(async (p): Promise<Location[]> => {
    const where = await at(p.textDocument.uri, p.position);
    return where ? locations(workspace.engine.typeDefinition(where.file, where.offset)) : [];
  });
  connection.onImplementation(async (p): Promise<Location[]> => {
    const where = await at(p.textDocument.uri, p.position);
    return where ? locations(workspace.engine.implementation(where.file, where.offset)) : [];
  });
  connection.onReferences(async (p): Promise<Location[]> => {
    const where = await at(p.textDocument.uri, p.position);
    return where ? locations(workspace.engine.references(where.file, where.offset, p.context.includeDeclaration)) : [];
  });

  // The client's "generate doxygen comment" command: `lineNumber` is one-based, and the comment goes above that line.
  connection.onRequest('dsp/RequestDoxygenGeneration', async (p: { line: string; lineNumber: number; fileURI: string }) => {
    await workspace.ready;
    const file = workspace.fileOf(p.fileURI);
    return file === undefined ? { keyword: '', content: '' } : workspace.engine.docTemplate(file, p.lineNumber - 1);
  });

  documents.listen(connection);
  return { documents, workspace };
}

/**
 * Whether to send semantic tokens in the standard LSP types only: when the
 * client lists the types it knows and the PSS ones (component, action, ...)
 * are not among them, unless it asks for them with the initialization option
 * `semanticTokenTypes: "pss"` (VS Code's client lists only the standard
 * types, even when an extension contributes more).
 */
export function useStandardTokenTypes(params: InitializeParams): boolean {
  const opts = params.initializationOptions as { semanticTokenTypes?: string } | undefined;
  if (opts?.semanticTokenTypes === 'pss') return false;
  if (opts?.semanticTokenTypes === 'standard') return true;
  const known = params.capabilities.textDocument?.semanticTokens?.tokenTypes;
  return known !== undefined && !known.includes('component');
}

/**
 * The initialization option `numberBitEdits: { command, token }`: the client
 * runs `command` to flip a bit of a number literal (it works out the new
 * text), and the number hover puts a link to it on each bit. The token, which only the client and the
 * server know, goes with every link, so a link written anywhere else (in a
 * doc comment, say) is refused by the command.
 */
export interface BitEditOption {
  command: string;
  token: string;
}

export function bitEditOption(params: InitializeParams): BitEditOption | undefined {
  const o = (params.initializationOptions as { numberBitEdits?: { command?: unknown; token?: unknown } } | undefined)?.numberBitEdits;
  if (typeof o?.command !== 'string' || typeof o.token !== 'string') return undefined;
  if (!/^[A-Za-z][\w.]*$/.test(o.command) || o.token.length < 16) return undefined;
  return { command: o.command, token: o.token };
}

/** The `command:` link for a bit flip: its one argument has the document, the literal's range and text, the bit, the width and the token. */
export function bitLink(o: BitEditOption, uri: string, rangeOf: (start: number, end: number) => Range): BitLink {
  return (e) => {
    const arg = { uri, range: rangeOf(e.start, e.end), old: e.old, bit: e.bit, width: e.width, token: o.token };
    // parentheses and quotes would end the Markdown link early
    const q = encodeURIComponent(JSON.stringify([arg])).replace(/[()'!*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
    return `command:${o.command}?${q}`;
  };
}

/** A character as Markdown or HTML may write it: itself, `&#99;` or `&#x63;`. */
const written = (c: string): string => {
  const codes = [...new Set([c.toLowerCase(), c.toUpperCase()])].map((x) => x.charCodeAt(0));
  return `(?:${c}|&#0*(?:${codes.join('|')})(?!\\d);?|&#x0*(?:${codes.map((x) => x.toString(16)).join('|')})(?![\\da-f]);?)`;
};
/** Tabs and line breaks, which a URL reader drops, between the letters of `command:`; the colon may be escaped. */
const DROPPED = '(?:[\\t\\r\\n]|&tab;|&newline;|&#0*(?:9|10|13)(?!\\d);?|&#x0*[9ad](?![\\da-f]);?)*';
const COMMAND = new RegExp([...'command'].map(written).join(DROPPED) + DROPPED + `(\\\\?(?:${written(':')}|&colon;))`, 'gi');

/**
 * Markdown from the files, with a zero-width space where it would start a
 * `command:` link (a link in a doc comment must not run a command when the
 * editor trusts the server's own links) or an image (which the editor would
 * fetch as soon as the hover opens). Letters may be written as entities.
 */
export function inertMarkdown(md: string): string {
  return md.replace(COMMAND, (m, colon: string) => m.slice(0, -colon.length) + '\u200b' + colon).replace(/!(?=\[)|<(?=img\b)/gi, '$&\u200b');
}

/** A snippet as plain text, for clients without snippet support: placeholders keep their default text. */
export function plainSnippet(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '\\' && i + 1 < text.length) {
      out += text[++i];
    } else if (c === '$') {
      const m = /^\$(?:(\d+)|\{(\d+)(?::((?:\\.|[^}\\])*))?\}|\{(\d+)\|([^|,}]*)[^}]*\})/.exec(text.slice(i));
      if (m) {
        out += m[3]?.replace(/\\(.)/g, '$1') ?? m[5] ?? '';
        i += m[0].length - 1;
      } else out += c;
    } else out += c;
  }
  return out;
}
