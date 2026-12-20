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
 * The one module that talks to Tree-sitter. Everything else in the walker
 * uses the types re-exported here, so moving from web-tree-sitter to the
 * native `tree-sitter` addon later changes only this file.
 */

import * as fs from 'fs';
import * as path from 'path';
import { Edit, Language, Parser } from 'web-tree-sitter';
import type { Node, Point, Tree } from 'web-tree-sitter';

export type { Edit, Node, Point, Tree };

/** One text change, in UTF-16 offsets and zero-based rows and columns. */
export interface TextEdit {
  startIndex: number;
  oldEndIndex: number;
  newEndIndex: number;
  startPosition: Point;
  oldEndPosition: Point;
  newEndPosition: Point;
}

/** Applies a text change to a tree, before it is passed to {@link PssParser.parse} as `old`. */
export function editTree(tree: Tree, change: TextEdit): void {
  tree.edit(new Edit(change));
}

/** The row and UTF-16 column of an offset. */
export function pointAt(text: string, offset: number): Point {
  let row = 0;
  let last = -1;
  for (let i = text.indexOf('\n'); i >= 0 && i < offset; i = text.indexOf('\n', i + 1)) {
    row++;
    last = i;
  }
  return { row, column: offset - last - 1 };
}

/**
 * The one edit that turns `before` into `after`: what lies between their
 * common prefix and common suffix. Several changes from the client become one
 * edit spanning them all, which Tree-sitter reparses as well. Undefined when
 * the texts are equal. Never splits a surrogate pair.
 */
export function diffEdit(before: string, after: string): TextEdit | undefined {
  if (before === after) return undefined;
  const max = Math.min(before.length, after.length);
  let pre = 0;
  while (pre < max && before.charCodeAt(pre) === after.charCodeAt(pre)) pre++;
  if (pre > 0 && isHigh(before.charCodeAt(pre - 1))) pre--;
  let suf = 0;
  while (suf < max - pre && before.charCodeAt(before.length - 1 - suf) === after.charCodeAt(after.length - 1 - suf)) suf++;
  if (suf > 0 && isLow(before.charCodeAt(before.length - suf))) suf--;
  const oldEnd = before.length - suf;
  const newEnd = after.length - suf;
  return {
    startIndex: pre,
    oldEndIndex: oldEnd,
    newEndIndex: newEnd,
    startPosition: pointAt(before, pre),
    oldEndPosition: pointAt(before, oldEnd),
    newEndPosition: pointAt(after, newEnd),
  };
}

const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;

const WASM_NAME = 'tree-sitter-pss.wasm';

/**
 * Finds the compiled PSS grammar: `PSS_GRAMMAR_WASM` if set, otherwise the
 * nearest `tree-sitter-pss.wasm` (or `src/grammar/treesitter/tree-sitter-pss.wasm`)
 * in this module's folder or one above it. Run `npm run grammar:wasm` to build it.
 */
export function findGrammarWasm(): string | undefined {
  const fromEnv = process.env.PSS_GRAMMAR_WASM;
  if (fromEnv) return fs.existsSync(fromEnv) ? fromEnv : undefined;
  for (let dir = __dirname; ; dir = path.dirname(dir)) {
    for (const candidate of [path.join(dir, WASM_NAME), path.join(dir, 'src', 'grammar', 'treesitter', WASM_NAME)]) {
      if (fs.existsSync(candidate)) return candidate;
    }
    if (path.dirname(dir) === dir) return undefined;
  }
}

/** A parser for PSS source text. Create one with {@link loadPssParser}. */
export class PssParser {
  private readonly parser: Parser;

  constructor(language: Language) {
    this.parser = new Parser();
    this.parser.setLanguage(language);
  }

  /**
   * Parses `text`. With `old` (a tree already updated with `old.edit(...)`),
   * reparses only what changed. Never returns null: an unparseable text gives
   * a tree of `ERROR` nodes.
   */
  parse(text: string, old?: Tree): Tree {
    const tree = this.parser.parse(text, old ?? null);
    if (!tree) throw new Error('Tree-sitter returned no tree (no language set)');
    return tree;
  }

  delete(): void {
    this.parser.delete();
  }
}

let runtime: Promise<void> | undefined;
const languages = new Map<string, Promise<Language>>();

/** Loads the grammar (once per path) and returns a new parser for it. */
export async function loadPssParser(wasmPath?: string): Promise<PssParser> {
  const file = wasmPath ?? findGrammarWasm();
  if (!file) throw new Error(`${WASM_NAME} not found; run "npm run grammar:wasm" or set PSS_GRAMMAR_WASM`);
  runtime ??= Parser.init();
  await runtime;
  let language = languages.get(file);
  if (!language) {
    language = Language.load(file);
    languages.set(file, language);
  }
  return new PssParser(await language);
}
