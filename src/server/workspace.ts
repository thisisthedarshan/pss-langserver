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
 * The workspace as the language server sees it: every PSS file of the
 * workspace folders summarized into one project index, open documents parsed
 * and kept up to date as they are edited, and the intellisense engine and
 * checks on top. Positions are LSP positions (UTF-16), turned into offsets
 * through each summary's line starts.
 *
 * Projects come from the workspace folders (design 6, source 2), or, for a
 * file opened outside them, its directory (source 3, marked partial: names
 * that do not resolve are hints there). File lists (`.f`, `.psf`), the disk
 * cache and indexing workers are not built yet.
 */

import { isFileList, readFileList } from './fileList';
import { readText } from '../readText';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { addCoreLibrary } from '../index/coreLibrary';
import { checkFile, type IndexProblem } from '../index/checks';
import { ProjectIndex, type FileId } from '../index/projectIndex';
import { Resolver } from '../index/resolver';
import { checkSemantics } from '../index/semanticChecks';
import { checkHintValues } from '../index/hintChecks';
import { checkTypes } from '../index/typeChecks';
import { Typer } from '../index/typer';
import { Engine } from '../intellisense/engine';
import { diffEdit, editTree, loadPssParser, type PssParser, type Tree } from '../walker/parser';
import { summarizeWithRecovery } from '../walker/recovery';
import { lineCol, type FileSummary } from '../walker/summary';

export interface Position {
  line: number;
  character: number;
}

export interface Range {
  start: Position;
  end: Position;
}

export interface Problem {
  range: Range;
  severity: 1 | 2 | 3 | 4;
  code: string;
  message: string;
}

/** Directories never scanned. */
const SKIP_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', 'build', 'dist', 'out', '.vscode', '.idea', '__pycache__']);
/** Caps for the directory project of a file outside the workspace (design 6). */
const DIR_DEPTH = 5;
const DIR_FILES = 2000;
/** Edits wait this long before the summary is rebuilt, for files of this size and more (design 13). */
const DEBOUNCE_MS = 150;
const DEBOUNCE_FROM = 50 * 1024;

interface OpenDoc {
  uri: string;
  path: string;
  text: string;
  version: number;
  tree?: Tree;
  /** The text the summary and tree were built from. */
  indexed?: string;
  timer?: NodeJS.Timeout;
}

export interface WorkspaceOptions {
  /**
   * Called after a summary changed: the files whose diagnostics should be sent
   * again, and whether declarations other files can see changed.
   */
  onUpdate?: (uris: string[], interfaceChanged: boolean) => void;
  /** A message for the server log (file-list problems). */
  log?: (message: string) => void;
  /** Called when the file lists that can be the project, or the one chosen, change. */
  onLists?: (lists: FileLists) => void;
  /** Grammar file, for tests. */
  wasmPath?: string;
}

/** The file lists no other list includes, and the one chosen as the project (PSS.primaryFileList). */
export interface FileLists {
  lists: string[];
  primary?: string;
}

export class Workspace {
  parser!: PssParser;
  index = new ProjectIndex();
  typer!: Typer;
  engine!: Engine;
  private readonly docs = new Map<string, OpenDoc>();
  private readonly uriOfPath = new Map<string, string>();
  private readonly partialPaths = new Set<string>();
  private readonly roots: string[] = [];
  private readonly diskText = new Map<string, string>();
  private readyPromise: Promise<void> | undefined;
  /** How many reparses reused an old tree (for tests). */
  reparses = 0;
  /** Semantic tokens in the standard LSP types only; set before start. */
  standardTokenTypes = false;
  lexicalTokens = false;

  constructor(private readonly opts: WorkspaceOptions = {}) {}

  /** Loads the grammar and indexes the folders; requests wait for it. */
  start(folders: string[]): Promise<void> {
    this.readyPromise ??= this.load(folders);
    return this.readyPromise;
  }

  get ready(): Promise<void> {
    return this.readyPromise ?? Promise.reject(new Error('workspace not started'));
  }

  private async load(folders: string[]): Promise<void> {
    this.parser = await loadPssParser(this.opts.wasmPath);
    this.typer = new Typer(new Resolver(this.index));
    this.engine = new Engine({ parser: this.parser, index: this.index, typer: this.typer, textOf: (f) => this.textOf(f), standardTokenTypes: this.standardTokenTypes, lexicalTokens: this.lexicalTokens });
    addCoreLibrary(this.index, this.parser);
    for (const f of folders) this.roots.push(realPath(f));
    const files: string[] = [];
    const lists: string[] = [];
    for (const root of this.roots) scan(root, files, Infinity, Infinity, lists);
    this.listFiles = lists;
    this.loaded = true;
    await this.indexFiles([...files, ...this.readLists()], false);
  }

  /** The file lists found in the workspace folders. */
  private listFiles: string[] = [];

  /**
   * Reads every file list into the project scope (design 6, source 1) and
   * returns the files they name, which may lie outside the folders.
   */
  private readLists(): string[] {
    const named: string[] = [];
    for (const list of [...this.index.scope.allLists().keys()]) this.index.scope.removeList(list);
    const read = new Map<string, { files: string[]; problems: string[]; includes: string[] }>();
    for (const list of this.listFiles) {
      const l = readFileList(list, (p) => {
        try {
          return readText(p);
        } catch {
          return undefined;
        }
      });
      const files = l.files.map(realPath);
      if (!files.length) continue; // a Fortran source, or a list for another tool
      read.set(list, { files, problems: l.problems.map((pr) => `${path.basename(pr.list)}: ${pr.message}`), includes: l.lists.slice(1).map(realPath) });
    }
    const included = new Set([...read.values()].flatMap((r) => r.includes));
    const top = [...read.keys()].filter((l) => !included.has(l)).sort();
    const primary = this.primaryList !== undefined && top.includes(this.primaryList) ? this.primaryList : undefined;
    for (const [list, r] of read) {
      // With a primary list, it alone (with the lists it includes) is the project.
      if (primary !== undefined && list !== primary) continue;
      this.index.scope.setList(list, r.files);
      named.push(...r.files);
      for (const m of r.problems) this.opts.log?.(m);
    }
    this.index.scopeChanged();
    const lists: FileLists = { lists: top, primary };
    if (JSON.stringify(lists) !== JSON.stringify(this.lists)) {
      this.lists = lists;
      this.opts.onLists?.(lists);
    }
    return named;
  }

  /** The list chosen as the project, or undefined for every list. */
  private primaryList: string | undefined;
  private lists: FileLists = { lists: [] };
  private loaded = false;

  /** The file lists that can be the project, and the one that is. */
  fileLists(): FileLists {
    return this.lists;
  }

  /** Makes `list` (absolute) the project, or every list when undefined or not one of {@link fileLists}. */
  setPrimaryList(list: string | undefined): void {
    const p = list === undefined ? undefined : realPath(list);
    if (p === this.primaryList) return;
    this.primaryList = p;
    if (!this.loaded) return; // load() reads the lists with it
    for (const f of this.readLists()) if (this.index.fileId(f) === undefined && !this.docByPath(f)) this.indexDisk(f);
    this.opts.onUpdate?.(this.openUris(), true);
  }

  /** Summarizes files from disk, yielding to the event loop between chunks. */
  private async indexFiles(files: string[], partial: boolean): Promise<void> {
    for (let i = 0; i < files.length; i++) {
      const p = files[i]!;
      if (partial) this.partialPaths.add(p);
      if (this.index.fileId(p) !== undefined || this.docByPath(p)) continue;
      this.indexDisk(p);
      if (i % 25 === 24) await new Promise<void>((r) => setImmediate(r));
    }
  }

  private indexDisk(p: string): void {
    let text: string | undefined;
    try {
      text = readText(p);
    } catch {
      this.index.removeFile(p);
      return;
    }
    if (text === undefined) return; // too large (design 6 indexes those for declarations only; not built yet), or not a file
    const tree = this.parser.parse(text);
    try {
      this.index.setFile(p, summarizeWithRecovery(this.parser, tree, text));
    } catch (e) {
      this.opts.log?.(`${p} is skipped: ${(e as Error).message}`); // one file must not keep the others from loading
    } finally {
      tree.delete();
    }
    this.diskText.delete(p);
  }

  // ------------------------------------------------------------ documents

  async open(uri: string, text: string, version = 0): Promise<void> {
    const p = uriToPath(uri);
    const doc: OpenDoc = { uri, path: p, text, version };
    this.docs.set(uri, doc);
    this.uriOfPath.set(p, uri);
    await this.ready; // edits made meanwhile are in doc.text
    if (this.docs.get(uri) !== doc) return; // closed meanwhile
    if (!this.roots.some((r) => isInside(p, r)) && !this.partialPaths.has(p)) {
      // Outside the workspace: its directory is the project (design 6, source 3).
      const files: string[] = [];
      scan(path.dirname(p), files, DIR_DEPTH, DIR_FILES);
      this.partialPaths.add(p);
      this.update(doc);
      await this.indexFiles(files, true);
      this.opts.onUpdate?.(this.openUris(), true);
      return;
    }
    this.update(doc);
  }

  /** A new text for an open document; the summary follows after a short pause for large files. */
  change(uri: string, text: string, version = 0): void {
    const doc = this.docs.get(uri);
    if (!doc) return;
    doc.text = text;
    doc.version = version;
    clearTimeout(doc.timer);
    if (text.length < DEBOUNCE_FROM) this.update(doc);
    else doc.timer = setTimeout(() => this.update(doc), DEBOUNCE_MS);
  }

  close(uri: string): void {
    const doc = this.docs.get(uri);
    if (!doc) return;
    clearTimeout(doc.timer);
    this.docs.delete(uri);
    if (!this.parser) return;
    const id = this.index.fileId(doc.path);
    if (id !== undefined) this.typer.dropTree(id);
    doc.tree?.delete();
    // The disk version is what other files see again (design 7).
    if (fs.existsSync(doc.path)) this.indexDisk(doc.path);
    else this.index.removeFile(doc.path);
    this.engine.closeFile(id ?? -1);
    this.opts.onUpdate?.(this.openUris(), true);
  }

  /** Files changed on disk (watched files): closed ones are summarized again, deleted ones removed. */
  filesChanged(changes: { uri: string; deleted: boolean }[]): void {
    let any = false;
    let lists = false;
    for (const c of changes) {
      const p = uriToPath(c.uri);
      if (isFileList(p)) {
        if (c.deleted) this.listFiles = this.listFiles.filter((l) => l !== p);
        else if (!this.listFiles.includes(p)) this.listFiles.push(p);
        lists = any = true;
        continue;
      }
      if (!p.endsWith('.pss') || this.docByPath(p)) continue;
      if (c.deleted) this.index.removeFile(p);
      else this.indexDisk(p);
      any = true;
    }
    if (lists) for (const p of this.readLists()) if (this.index.fileId(p) === undefined && !this.docByPath(p)) this.indexDisk(p);
    if (any) this.opts.onUpdate?.(this.openUris(), true);
  }

  private update(doc: OpenDoc): void {
    if (!this.parser) return; // still loading: open() indexes the text once ready
    clearTimeout(doc.timer);
    doc.timer = undefined;
    if (doc.indexed === doc.text && doc.tree) return;
    // Incremental: the old tree, told what changed since it was parsed, lets
    // Tree-sitter reuse every subtree outside the change (design 7).
    let old: Tree | undefined;
    const edit = doc.tree && doc.indexed !== undefined ? diffEdit(doc.indexed, doc.text) : undefined;
    if (doc.tree && edit) {
      old = doc.tree;
      editTree(old, edit);
    }
    const tree = this.parser.parse(doc.text, old);
    this.reparses += old ? 1 : 0;
    const summary = summarizeWithRecovery(this.parser, tree, doc.text);
    const before = this.index.generation;
    const id = this.index.setFile(doc.path, summary);
    doc.tree?.delete();
    doc.tree = tree;
    doc.indexed = doc.text;
    this.typer.setTree(id, tree);
    // A changed interface can change what every open file resolves to.
    const changed = this.index.generation !== before;
    this.opts.onUpdate?.(changed ? this.openUris() : [doc.uri], changed);
  }

  /** The file of an open document, its summary brought up to date first; undefined for unknown documents. */
  fileOf(uri: string): FileId | undefined {
    if (!this.parser) return undefined;
    const doc = this.docs.get(uri);
    if (doc) {
      if (doc.indexed !== doc.text) this.update(doc);
      return this.index.fileId(doc.path);
    }
    return this.index.fileId(uriToPath(uri));
  }

  openUris(): string[] {
    return [...this.docs.keys()];
  }

  /** The URI of a file, as the client named it when it is open. */
  uriOf(file: FileId): string | undefined {
    const p = this.index.file(file)?.path;
    if (!p) return undefined;
    if (!path.isAbsolute(p)) return undefined; // core library files have no URI
    return this.uriOfPath.get(p) && this.docs.has(this.uriOfPath.get(p)!) ? this.uriOfPath.get(p) : pathToFileURL(p).href;
  }

  /** The text the index holds for a file: the open document's, else the disk's (cached until it changes). */
  textOf(file: FileId): string | undefined {
    const f = this.index.file(file);
    if (!f) return undefined;
    const doc = this.docByPath(f.path);
    if (doc) return doc.indexed ?? doc.text;
    let t = this.diskText.get(f.path);
    if (t === undefined && path.isAbsolute(f.path)) {
      try {
        t = fs.readFileSync(f.path, 'utf8');
      } catch {
        return undefined;
      }
      if (this.diskText.size > 64) this.diskText.clear();
      this.diskText.set(f.path, t);
    }
    return t;
  }

  private docByPath(p: string): OpenDoc | undefined {
    const uri = this.uriOfPath.get(p);
    return uri ? this.docs.get(uri) : undefined;
  }

  isPartial(file: FileId): boolean {
    const p = this.index.file(file)?.path;
    return p !== undefined && this.partialPaths.has(p);
  }

  // ------------------------------------------------------------ positions

  offsetAt(file: FileId, pos: Position): number {
    const s = this.index.file(file)!.summary;
    const starts = s.lineStarts;
    if (pos.line >= starts.length) return this.textOf(file)?.length ?? 0;
    const lineEnd = pos.line + 1 < starts.length ? starts[pos.line + 1]! : (this.textOf(file)?.length ?? starts[pos.line]!);
    return Math.min(starts[pos.line]! + pos.character, lineEnd);
  }

  positionAt(file: FileId, offset: number): Position {
    return lineCol(this.index.file(file)!.summary, offset);
  }

  rangeOf(file: FileId, start: number, end: number): Range {
    const s: FileSummary = this.index.file(file)!.summary;
    return { start: lineCol(s, start), end: lineCol(s, end) };
  }

  // ------------------------------------------------------------ diagnostics

  /** Syntax errors, name, type, semantic and doc-comment problems of an open file. */
  diagnostics(uri: string): Problem[] {
    const file = this.fileOf(uri);
    if (file === undefined) return [];
    const s = this.index.file(file)!.summary;
    const opts = { partial: this.isPartial(file) };
    const all: { start: number; end: number; severity: 1 | 2 | 3 | 4; code: string; message: string }[] = [
      ...s.diagnostics,
      ...unlessTooDeep(() => checkFile(this.typer.r, file, opts)),
      ...unlessTooDeep(() => checkTypes(this.typer, file, opts)),
      ...unlessTooDeep(() => checkSemantics(this.typer, file, opts)),
      ...unlessTooDeep(() => this.engine.docTable(file)?.problems ?? []),
      ...unlessTooDeep(() => checkHintValues(this.typer, file, this.textOf(file) ?? '', (f) => this.engine.docTable(f))),
    ];
    const seen = new Set<string>();
    const out: Problem[] = [];
    for (const p of all.sort((a, b) => a.start - b.start)) {
      const key = `${p.start}:${p.end}:${p.message}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ range: this.rangeOf(file, p.start, p.end), severity: p.severity, code: p.code, message: p.message });
    }
    return out;
  }
}

export type { IndexProblem };

/** What a check finds, or nothing when code is nested too deep for it: the other checks still report. */
function unlessTooDeep<T>(check: () => T[]): T[] {
  try {
    return check();
  } catch (e) {
    if (e instanceof RangeError) return [];
    throw e;
  }
}

/** A `file:` URI as a real path (symlinks and case variants collapse to one file, design 6). */
export function uriToPath(uri: string): string {
  return realPath(uri.startsWith('file:') ? fileURLToPath(uri) : uri);
}

function realPath(p: string): string {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
}

function isInside(p: string, root: string): boolean {
  const rel = path.relative(root, p);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/** Every `.pss` file under a directory (and, given `lists`, every file list), skipping build and VCS directories. */
function scan(dir: string, out: string[], depth: number, cap: number, lists?: string[]): void {
  if (depth < 0 || out.length >= cap) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (out.length >= cap) return;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) scan(p, out, depth - 1, cap, lists);
    } else if (e.isFile() && e.name.endsWith('.pss')) out.push(realPath(p));
    else if (lists && e.isFile() && isFileList(e.name)) lists.push(realPath(p));
  }
}
