/*
 * Copyright (C) 2025 Darshan(@thisisthedarshan)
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

/**
 * @deprecated The ANTLR-based parser is being replaced by the Tree-sitter
 * grammar (src/grammar/treesitter/) and the walkers in src/walker/. This file
 * is kept as a reference until the language server has moved over.
 */

import { ErrorListener, RecognitionException, Recognizer, Token } from "antlr4";

export class PSSErrorListener implements ErrorListener<Token> {
  syntaxError(recognizer: Recognizer<Token>, offendingSymbol: Token, line: number, column: number, msg: string, e: RecognitionException | undefined): void {
    /*console.error("recognizer: ", recognizer.state.toString(), "offendingSymbol: ", offendingSymbol, "line: ", line, "column: ", column, "msg: ", msg, e?.message)*/
  }
}