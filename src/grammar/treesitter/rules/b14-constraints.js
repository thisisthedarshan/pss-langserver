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
 * B.14 Constraints (LRM §13.1)
 */

const { commaSep, commaSep1, block, compileIf, annotated } = require('./common');

module.exports = {
  //   'constraint' constraint_set
  // | [ 'dynamic' ] 'constraint' identifier constraint_block
  // | generic_constraint_declaration  (listed separately in every body)
  constraint_declaration: ($) =>
    choice(
      seq('constraint', field('body', $._constraint_set)),
      seq(optional(field('modifier', 'dynamic')), 'constraint', field('name', $.identifier), field('body', $.constraint_block)),
    ),

  _constraint_set: ($) => choice($._constraint_body_item, $.constraint_block),

  // An empty '{}' here is a block, not an empty aggregate literal.
  constraint_block: ($) => prec(1, block($._constraint_body_item)),

  // Annex B writes `annotation_usage constraint_body_item3`; Syntax 57 (§13.1.1.1)
  // writes constraint_body_item, which is used here.
  _constraint_body_item: ($) =>
    choice(
      $.expression_constraint_item,
      $.foreach_constraint_item,
      $.forall_constraint_item,
      $.if_constraint_item,
      $.implication_constraint_item,
      $.unique_constraint_item,
      $.default_constraint_item,
      $.default_disable_constraint_item,
      $.dist_directive,
      alias($.constraint_body_compile_if, $.compile_if),
      $.soft_constraint_item,
      annotated($, $._constraint_body_item),
      ';',
    ),

  expression_constraint_item: ($) => seq(field('expression', $._expression), ';'),

  foreach_constraint_item: ($) =>
    seq('foreach', $._foreach_header, field('body', $._constraint_set)),

  forall_constraint_item: ($) =>
    seq(
      'forall',
      '(',
      field('iterator', $.identifier),
      ':',
      field('type', $.type_identifier),
      optional(seq('in', field('scope', $.ref_path))),
      ')',
      field('body', $._constraint_set),
    ),

  if_constraint_item: ($) =>
    prec.right(
      seq(
        'if',
        '(',
        field('condition', $._expression),
        ')',
        field('consequence', $._constraint_set),
        optional(seq('else', field('alternative', $._constraint_set))),
      ),
    ),

  implication_constraint_item: ($) =>
    seq(field('condition', $._expression), '->', field('consequence', $._constraint_set)),

  soft_constraint_item: ($) => seq('soft', field('expression', $._expression), ';'),

  // 'default' hierarchical_id '==' constant_expression ';'
  default_constraint_item: ($) =>
    seq('default', field('field', $.hierarchical_id), '==', field('value', $._expression), ';'),

  // 'default' 'disable' hierarchical_id ';'
  default_disable_constraint_item: ($) =>
    seq('default', 'disable', field('field', $.hierarchical_id), ';'),

  // Annex B repeats ';' after the brace-list alternative; Syntax 64 (§13.1.10.1)
  // and Example 151 use one.
  unique_constraint_item: ($) =>
    seq(
      'unique',
      choice(
        seq(field('field', $.hierarchical_id), optional(seq('[', field('slice', $.array_slice), ']'))),
        seq('{', commaSep1(field('field', $.hierarchical_id)), '}'),
      ),
      ';',
    ),

  dist_directive: ($) =>
    seq('dist', field('expression', $._expression), 'in', '[', commaSep1($.dist_item), ']', ';'),

  dist_item: ($) => seq(field('range', $.open_range_value), optional(field('weight', $.dist_weight))),

  dist_weight: ($) => seq(field('operator', choice(':=', ':/')), field('value', $._expression)),

  constraint_body_compile_if: ($) =>
    compileIf($, alias(block($._constraint_body_item), $.compile_if_block)),

  // ------------------------------------------------------------------------
  // Generic (parameterized) constraints (§13.1.2)
  // ------------------------------------------------------------------------
  generic_constraint_declaration: ($) =>
    choice(
      // generic_constraint_bool
      seq(
        optional(field('modifier', 'static')),
        'constraint',
        field('name', $.identifier),
        field('parameters', $.generic_constraint_params),
        field('body', $._constraint_set),
      ),
      // generic_constraint_value
      seq(
        optional(field('modifier', 'static')),
        'constraint',
        field('type', $._generic_constraint_data_type),
        field('name', $.identifier),
        field('parameters', $.generic_constraint_params),
        field('body', $.expression_constraint_item),
      ),
    ),

  generic_constraint_params: ($) => seq('(', commaSep($.generic_constraint_param), ')'),

  generic_constraint_param: ($) =>
    seq(
      optional(field('modifier', 'const')),
      field('type', $._generic_constraint_data_type),
      field('name', $.identifier),
    ),

  _generic_constraint_data_type: ($) => choice(alias('numeric', $.type_category), $._data_type),
};
