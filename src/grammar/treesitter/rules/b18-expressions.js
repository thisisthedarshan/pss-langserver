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
 * B.18 Expressions (LRM §8)
 */

const { PREC, commaSep, commaSep1 } = require('./common');

/** Binary operators and their Table 11 precedence (all left-associative). */
const BINARY = [
  ['||', PREC.logical_or],
  ['&&', PREC.logical_and],
  ['|', PREC.bitwise_or],
  ['^', PREC.bitwise_xor],
  ['&', PREC.bitwise_and],
  ['==', PREC.equality],
  ['!=', PREC.equality],
  ['<', PREC.relational],
  ['<=', PREC.relational],
  ['>', PREC.relational],
  ['>=', PREC.relational],
  ['<<', PREC.shift],
  ['>>', PREC.shift],
  ['+', PREC.additive],
  ['-', PREC.additive],
  ['*', PREC.multiplicative],
  ['/', PREC.multiplicative],
  ['%', PREC.multiplicative],
  ['**', PREC.power],
];

/** [ '::' ] { type_identifier_elem '::' }, see _scope in B.19 */
const staticScope = ($) => [optional($._scope)];

module.exports = {
  // constant_expression ::= expression (constness is a semantic check)
  _expression: ($) =>
    choice(
      $._primary,
      $.unary_expression,
      $.binary_expression,
      $.conditional_expression,
      $.in_expression,
    ),

  // Annex B applies unary operators to a primary only. Its unary_operator
  // (and Syntax 21, Table 11) has no '+', but Table 22 (§8.7.1) lists a
  // unary '+' among the arithmetic operators, so it is accepted as well.
  unary_expression: ($) =>
    prec(
      PREC.unary,
      seq(field('operator', choice('+', '-', '!', '~', '&', '|', '^')), field('argument', $._primary)),
    ),

  binary_expression: ($) =>
    choice(
      ...BINARY.map(([operator, precedence]) =>
        prec.left(
          precedence,
          seq(field('left', $._expression), field('operator', operator), field('right', $._expression)),
        ),
      ),
    ),

  assign_op: (_) => choice('=', '+=', '-=', '<<=', '>>=', '|=', '&='),

  // cond_predicate '?' expression ':' expression
  conditional_expression: ($) =>
    prec.right(
      PREC.conditional,
      seq(
        field('condition', $._expression),
        '?',
        field('consequence', $._expression),
        ':',
        field('alternative', $._expression),
      ),
    ),

  //   expression 'in' '[' open_range_list ']'
  // | expression 'in' collection_expression [ '[' array_slice ']' ]
  in_expression: ($) =>
    prec.left(
      PREC.relational,
      seq(
        field('left', $._expression),
        'in',
        choice(
          seq('[', field('ranges', $.open_range_list), ']'),
          seq(
            field('collection', $._expression),
            optional(seq('[', field('slice', $.array_slice), ']')),
          ),
        ),
      ),
    ),

  open_range_list: ($) => commaSep1($.open_range_value),

  open_range_value: ($) =>
    seq(field('low', $._expression), optional(seq('..', field('high', $._expression)))),

  array_slice: ($) =>
    choice(
      seq(field('low', $._expression), '..', field('high', $._expression)),
      seq(field('low', $._expression), '..'),
      seq('..', field('high', $._expression)),
    ),

  // ------------------------------------------------------------------------
  // Primaries
  // ------------------------------------------------------------------------
  _primary: ($) =>
    choice(
      $._number,
      $._aggregate_literal,
      $.bool_literal,
      $.string_literal,
      $.null_ref,
      $.paren_expression,
      $.cast_expression,
      $.ref_path,
      $.compile_has_expr,
    ),

  paren_expression: ($) => seq('(', $._expression, ')'),

  // Cast associates right to left with the precedence of the unary operators.
  // `(a) - b` reads as a subtraction, not as a cast of `-b` to type a.
  cast_expression: ($) =>
    prec.right(
      PREC.unary,
      choice(
        seq('(', field('type', $._builtin_casting_type), ')', field('value', $._expression)),
        prec.dynamic(-1, seq('(', field('type', $.type_identifier), ')', field('value', $._expression))),
      ),
    ),

  // ------------------------------------------------------------------------
  // References. Annex B:
  //   ref_path ::= static_ref_path [ '.' hierarchical_id ] [ slice ]
  //              | [ 'super' '.' ] hierarchical_id [ slice ]
  //   static_ref_path ::= [ '::' ] { type_identifier_elem '::' } member_path_elem
  // Both alternatives are a hierarchical_id with an optional prefix: the
  // `super.` keyword or a package/type scope (`pkg::`, `::`, `T<int>::`),
  // whose elements are the `scope` fields.
  // ------------------------------------------------------------------------
  // Left associative: where the context itself takes a following '[' (the
  // `in` slice, the foreach index), the bracket belongs to the context.
  ref_path: ($) =>
    prec.left(
      choice(
        seq(field('super', 'super'), '.', field('path', $.hierarchical_id), optional(field('slice', $.slice))),
        seq(...staticScope($), field('path', $.hierarchical_id), optional(field('slice', $.slice))),
        // Not in Annex B: a member of a parenthesized expression or of a
        // string literal, as in `((ref sub_C)comp).a` (Example 30, §7.12.2)
        // and `"abc".split("b")` (Example 10, §7.6.4).
        seq(
          field('object', choice($.paren_expression, $.string_literal)),
          '.',
          field('path', $.hierarchical_id),
          optional(field('slice', $.slice)),
        ),
      ),
    ),

  static_ref_path: ($) => seq(...staticScope($), field('member', $.member_path_elem)),

  // slice ::= bit_slice | string_slice
  slice: ($) =>
    seq(
      '[',
      choice(
        // bit_slice: constant_expression ':' constant_expression
        seq(field('high', $._expression), ':', field('low', $._expression)),
        // string_slice
        seq(field('low', $._expression), '..', optional(field('high', $._expression))),
        seq('..', field('high', $._expression)),
      ),
      ']',
    ),

  //   'super' '.' function_ref_path
  // | [ '::' ] { type_identifier_elem '::' } function_ref_path
  function_call: ($) =>
    seq(
      choice(seq(field('super', 'super'), '.'), seq(...staticScope($))),
      repeat(seq(field('object', $.member_path_elem), '.')),
      field('function', $.identifier),
      field('arguments', $.function_parameter_list),
    ),

  function_parameter_list: ($) => seq('(', commaSep($._expression), ')'),
};
