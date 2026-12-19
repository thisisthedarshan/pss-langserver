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
 * B.19 Identifiers (LRM §4.2, §4.3)
 */

module.exports = {
  // identifier ::= ID | ESCAPED_ID
  // ESCAPED_ID: a backslash, then printable non-whitespace characters, ended
  // by whitespace or end of file (§4.3, §B.21).
  identifier: (_) => token(choice(/[a-zA-Z_][a-zA-Z0-9_]*/, /\\[\x21-\x7E]+/)),

  hierarchical_id: ($) => seq($.member_path_elem, repeat(seq('.', $.member_path_elem))),

  // member_path_elem ::= identifier [ function_parameter_list ] { '[' expression ']' }
  // `this` (reserved in Table 3, used as `this.comp`, e.g. Example 243 in §17.1) is not
  // derived by Annex B; it is accepted here as a path element.
  member_path_elem: ($) =>
    seq(
      field('name', choice($.identifier, $.this)),
      optional(field('arguments', $.function_parameter_list)),
      repeat(seq('[', field('index', $._expression), ']')),
    ),

  this: (_) => 'this',

  // type_identifier ::= [ '::' ] type_identifier_elem { '::' type_identifier_elem }
  // written as [ scope ] type_identifier_elem so that types, references
  // (static_ref_path) and function calls share one scope prefix rule.
  // Right associative: in `@a ::b c;` the '::' continues the annotation name.
  type_identifier: ($) => prec.right(seq(optional($._scope), field('name', $.type_identifier_elem))),

  // A non-empty `[ '::' ] { type_identifier_elem '::' }` prefix. Left
  // recursion lets the token after each identifier decide whether it is one
  // more scope element.
  _scope: ($) =>
    choice(
      field('global', '::'),
      seq(field('scope', $.type_identifier_elem), '::'),
      seq($._scope, field('scope', $.type_identifier_elem), '::'),
    ),

  type_identifier_elem: ($) =>
    seq(field('name', $.identifier), optional(field('arguments', $.template_param_value_list))),
};
