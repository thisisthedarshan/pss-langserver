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
 * The shapes the intellisense engine answers in. They match the Language
 * Server Protocol's (CompletionItem, SignatureHelp, Hover) field for field,
 * except that positions are UTF-16 offsets into the file: the server turns
 * them into line and character positions.
 */

/** LSP CompletionItemKind values. */
export const CompletionItemKind = {
  Text: 1, Method: 2, Function: 3, Constructor: 4, Field: 5, Variable: 6, Class: 7, Interface: 8, Module: 9,
  Property: 10, Unit: 11, Value: 12, Enum: 13, Keyword: 14, Snippet: 15, Color: 16, File: 17, Reference: 18,
  Folder: 19, EnumMember: 20, Constant: 21, Struct: 22, Event: 23, Operator: 24, TypeParameter: 25,
} as const;
export type CompletionItemKind = (typeof CompletionItemKind)[keyof typeof CompletionItemKind];

/** LSP InsertTextFormat values. */
export const InsertTextFormat = { PlainText: 1, Snippet: 2 } as const;
export type InsertTextFormat = (typeof InsertTextFormat)[keyof typeof InsertTextFormat];

export interface MarkupContent {
  kind: 'markdown' | 'plaintext';
  value: string;
}

export interface CompletionItem {
  label: string;
  kind: CompletionItemKind;
  /** The type or signature, shown next to the label. */
  detail?: string;
  documentation?: MarkupContent;
  /** Orders the list: lower sorts first. */
  sortText: string;
  filterText?: string;
  insertText?: string;
  insertTextFormat?: InsertTextFormat;
  /** Offsets of the text the item replaces (the word at the cursor). */
  replace: { start: number; end: number };
  /** The declaration the item names, for `completionItem/resolve`. */
  data?: { file: number; row: number };
}

export interface CompletionList {
  items: CompletionItem[];
  isIncomplete: boolean;
}

export interface ParameterInformation {
  /** Offsets of the parameter within the signature label. */
  label: [number, number];
  documentation?: MarkupContent;
}

export interface SignatureInformation {
  label: string;
  documentation?: MarkupContent;
  parameters: ParameterInformation[];
  activeParameter?: number;
}

export interface SignatureHelp {
  signatures: SignatureInformation[];
  activeSignature: number;
  activeParameter: number;
}

export interface Hover {
  contents: MarkupContent;
  /** Offsets of the word the hover is about. */
  range: { start: number; end: number };
  /** The contents hold command links the server made (and no text from the files). */
  links?: true;
}

/**
 * One bit of a number literal to flip: the literal (`old`, with its minus
 * when it has one) at the offsets, the bit, and the width the hover shows it
 * in. The client works out the new text.
 */
export interface BitEdit {
  start: number;
  end: number;
  old: string;
  bit: number;
  width: number;
}

/** The link target (a `command:` URI) that flips a bit. */
export type BitLink = (edit: BitEdit) => string;

export interface SemanticTokensLegend {
  tokenTypes: string[];
  tokenModifiers: string[];
}

export interface SemanticTokens {
  resultId?: string;
  data: number[];
}

export interface SemanticTokensEdit {
  start: number;
  deleteCount: number;
  data?: number[];
}

export interface SemanticTokensDelta {
  resultId: string;
  edits: SemanticTokensEdit[];
}
