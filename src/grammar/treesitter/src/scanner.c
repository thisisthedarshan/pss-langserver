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
 * External scanner for the PSS 3.1 Tree-sitter grammar.
 *
 * Inside triple-quoted strings (LRM §4.7) it produces:
 *  - template_text: plain text, up to the next special element ({{, {%, {#,
 *    see §4.7.1) or the closing """, so the grammar parses mustache
 *    expressions, control-flow directives and embedded comments and keeps
 *    everything else as opaque text;
 *  - the `{% else` that opens an else or else-if directive (Table 5), checked
 *    as a whole word so that `{% else_count = 1; %}` stays an assignment.
 */

#include "tree_sitter/parser.h"

enum TokenType {
  TEMPLATE_TEXT,
  TEMPLATE_ELSE_START,
  ERROR_SENTINEL, // valid only while the parser recovers from an error
};

void *tree_sitter_pss_external_scanner_create(void) { return NULL; }

void tree_sitter_pss_external_scanner_destroy(void *payload) { (void)payload; }

unsigned tree_sitter_pss_external_scanner_serialize(void *payload, char *buffer) {
  (void)payload;
  (void)buffer;
  return 0;
}

void tree_sitter_pss_external_scanner_deserialize(void *payload, const char *buffer, unsigned length) {
  (void)payload;
  (void)buffer;
  (void)length;
}

static bool is_word_char(int32_t c) {
  return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_';
}

// Called after '{%': matches [ \t]* 'else' not followed by a word character.
static bool scan_else_rest(TSLexer *lexer) {
  while (lexer->lookahead == ' ' || lexer->lookahead == '\t') lexer->advance(lexer, false);
  for (const char *k = "else"; *k; k++) {
    if (lexer->lookahead != *k) return false;
    lexer->advance(lexer, false);
  }
  return !is_word_char(lexer->lookahead);
}

bool tree_sitter_pss_external_scanner_scan(void *payload, TSLexer *lexer, const bool *valid_symbols) {
  (void)payload;
  if (valid_symbols[ERROR_SENTINEL]) return false;
  if (!valid_symbols[TEMPLATE_TEXT] && !valid_symbols[TEMPLATE_ELSE_START]) return false;

  bool has_text = false;
  for (;;) {
    if (lexer->eof(lexer)) {
      lexer->mark_end(lexer);
      break;
    }
    int32_t c = lexer->lookahead;
    if (c == '"') {
      // Fewer than three quotes are text. Three or more close the string;
      // the grammar's closing token takes the whole run of quotes.
      lexer->mark_end(lexer);
      int quotes = 0;
      while (lexer->lookahead == '"') {
        lexer->advance(lexer, false);
        quotes++;
      }
      if (quotes >= 3) break;
      has_text = true;
      continue;
    }
    if (c == '{') {
      // {{, {% and {# start a special element; any other brace is text.
      lexer->mark_end(lexer);
      lexer->advance(lexer, false);
      c = lexer->lookahead;
      if (c == '%' && !has_text && valid_symbols[TEMPLATE_ELSE_START]) {
        lexer->advance(lexer, false);
        if (scan_else_rest(lexer)) {
          lexer->mark_end(lexer);
          lexer->result_symbol = TEMPLATE_ELSE_START;
          return true;
        }
        return false;
      }
      if (c == '{' || c == '%' || c == '#') break;
      has_text = true;
      continue;
    }
    lexer->advance(lexer, false);
    has_text = true;
  }

  if (!has_text || !valid_symbols[TEMPLATE_TEXT]) return false;
  lexer->result_symbol = TEMPLATE_TEXT;
  return true;
}
