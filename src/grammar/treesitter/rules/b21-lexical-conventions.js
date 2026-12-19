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

/**
 * B.21 Additional lexical conventions (LRM §4.1, §4.7)
 */

module.exports = {
  // SL_COMMENT ::= '//' { any_ASCII_character_except_newline } \n
  // ML_COMMENT ::= '/*' { any_ASCII_character } '*/'
  comment: (_) =>
    token(choice(seq('//', /[^\n]*/), seq('/*', /[^*]*\*+([^/*][^*]*\*+)*/, '/'))),

  // string_literal ::= QUOTED_STRING | TRIPLE_QUOTED_STRING
  string_literal: ($) => choice($.quoted_string, $.triple_quoted_string),

  // '"' { unescaped_character | escaped_character } '"'
  quoted_string: (_) => token(seq('"', repeat(choice(/[^"\\\n]/, /\\[0-7]{3}/, /\\['"?\\abfnrtv]/)), '"')),

  // '"""' { any_ASCII_character } '"""'. Only the special elements of §4.7.1
  // get structure; all other text is template_text (src/scanner.c). A run of
  // more than three quotes closes the string with its last three.
  triple_quoted_string: ($) =>
    seq('"""', repeat($._template_content), alias(token(/"*"""/), '"""')),

  _template_content: ($) =>
    choice(
      $.template_text,
      $.mustache_expression,
      $.template_comment,
      $.template_if,
      $.template_repeat,
      $.template_foreach,
      $.template_variable_declaration,
      $.template_variable_assignment,
    ),

  // ------------------------------------------------------------------------
  // §4.7.1.1 Mustache notation: {{expression}}
  // ------------------------------------------------------------------------
  mustache_expression: ($) => seq('{{', field('expression', $._expression), '}}'),

  // ------------------------------------------------------------------------
  // §4.7.1.2 Control-flow directives (Table 5). Each block ends with {%%}.
  // `{% else` is one token (src/scanner.c) so that a block's content can end
  // there without a lookahead past '{%'.
  // ------------------------------------------------------------------------
  template_if: ($) =>
    seq(
      '{%',
      'if',
      '(',
      field('condition', $._expression),
      ')',
      '%}',
      repeat($._template_content),
      repeat($.template_else_if),
      optional($.template_else),
      $._template_end,
    ),

  template_else_if: ($) =>
    seq($._template_else, 'if', '(', field('condition', $._expression), ')', '%}', repeat($._template_content)),

  template_else: ($) => seq($._template_else, '%}', repeat($._template_content)),

  _template_else: ($) => alias($._template_else_start, '{% else'),

  template_repeat: ($) =>
    seq(
      '{%',
      'repeat',
      '(',
      optional(seq(field('index', $.identifier), ':')),
      field('count', $._expression),
      ')',
      '%}',
      repeat($._template_content),
      $._template_end,
    ),

  template_foreach: ($) =>
    seq('{%', 'foreach', $._foreach_header, '%}', repeat($._template_content), $._template_end),

  _template_end: (_) => alias(token(seq('{%', /[ \t]*/, '%}')), '{%%}'),

  // {% data_type procedural_data_instantiation { , procedural_data_instantiation } ; %}
  template_variable_declaration: ($) =>
    seq('{%', field('declaration', $.procedural_data_declaration), '%}'),

  // {% identifier = expression ; %}
  template_variable_assignment: ($) =>
    seq('{%', field('left', $.identifier), '=', field('right', $._expression), ';', '%}'),

  // ------------------------------------------------------------------------
  // §4.7.1.3 Embedded comments: {# ... #} and {#} to the end of the line
  // ------------------------------------------------------------------------
  template_comment: (_) =>
    choice(token(prec(1, /\{#\}[^\n]*/)), token(seq('{#', /([^#]|#+[^#}])*/, /#+\}/))),
};
