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
 * B.7 Procedural statements (LRM §20.7)
 */

const { commaSep1, block, compileIf, annotated } = require('./common');

module.exports = {
  _procedural_stmt: ($) =>
    choice(
      $.procedural_sequence_block_stmt,
      $.procedural_data_declaration,
      $.procedural_assignment_stmt,
      $.procedural_void_function_call_stmt,
      $.procedural_return_stmt,
      $.procedural_repeat_stmt,
      $.procedural_foreach_stmt,
      $.procedural_if_else_stmt,
      $.procedural_match_stmt,
      $.procedural_break_stmt,
      $.procedural_continue_stmt,
      $.procedural_randomization_stmt,
      alias($.procedural_compile_if, $.compile_if),
      $.procedural_yield_stmt,
      $.exec_super_stmt,
      annotated($, $._procedural_stmt),
      alias($._misplaced_in_procedural, $.misplaced_statement),
      ';',
    ),

  procedural_sequence_block_stmt: ($) => seq(optional('sequence'), block($._procedural_stmt)),

  procedural_data_declaration: ($) =>
    seq(field('type', $._data_type), commaSep1(field('variable', $.procedural_data_instantiation)), ';'),

  procedural_data_instantiation: ($) =>
    seq(
      field('name', $.identifier),
      repeat($.array_dim),
      optional(seq('=', field('value', $._expression))),
    ),

  procedural_assignment_stmt: ($) =>
    seq(field('left', $.ref_path), field('operator', $.assign_op), field('right', $._expression), ';'),

  procedural_void_function_call_stmt: ($) =>
    seq(optional(seq('(', 'void', ')')), field('call', $.function_call), ';'),

  procedural_return_stmt: ($) => seq('return', optional(field('value', $._expression)), ';'),

  procedural_repeat_stmt: ($) =>
    choice(
      seq(
        'repeat',
        '(',
        optional(seq(field('index', $.identifier), ':')),
        field('count', $._expression),
        ')',
        field('body', $._procedural_stmt),
      ),
      seq('repeat', field('body', $._procedural_stmt), 'while', '(', field('condition', $._expression), ')', ';'),
      seq('while', '(', field('condition', $._expression), ')', field('body', $._procedural_stmt)),
    ),

  procedural_foreach_stmt: ($) =>
    seq('foreach', $._foreach_header, field('body', $._procedural_stmt)),

  // '(' [ iterator_identifier ':' ] expression [ '[' index_identifier ']' ] ')'
  // shared by procedural, activity and constraint foreach.
  _foreach_header: ($) =>
    seq(
      '(',
      optional(seq(field('iterator', $.identifier), ':')),
      field('collection', $._expression),
      // `(v : arr[i])` declares the index variable i rather than indexing arr
      optional(prec.dynamic(1, seq('[', field('index', $.identifier), ']'))),
      ')',
    ),

  procedural_if_else_stmt: ($) =>
    prec.right(
      seq(
        'if',
        '(',
        field('condition', $._expression),
        ')',
        field('consequence', $._procedural_stmt),
        optional(seq('else', field('alternative', $._procedural_stmt))),
      ),
    ),

  procedural_match_stmt: ($) =>
    seq('match', '(', field('subject', $._expression), ')', '{', repeat1($.procedural_match_choice), '}'),

  procedural_match_choice: ($) =>
    seq(
      choice(seq('[', field('ranges', $.open_range_list), ']'), 'default'),
      ':',
      field('body', $._procedural_stmt),
    ),

  procedural_break_stmt: (_) => seq('break', ';'),

  procedural_continue_stmt: (_) => seq('continue', ';'),

  procedural_randomization_stmt: ($) =>
    seq(
      'randomize',
      commaSep1(field('target', $.hierarchical_id)),
      choice(seq('with', field('constraints', $._constraint_set)), ';'),
    ),

  procedural_compile_if: ($) =>
    compileIf($, alias(block($._procedural_stmt), $.compile_if_block)),

  procedural_yield_stmt: (_) => seq('yield', ';'),
};
