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
 * B.15 Data coverage specification (LRM §15)
 */

const { commaSep1, block, compileIf, annotated } = require('./common');

module.exports = {
  covergroup_declaration: ($) =>
    seq(
      'covergroup',
      field('name', $.identifier),
      '(',
      commaSep1($.covergroup_port),
      ')',
      field('body', $.covergroup_body),
    ),

  covergroup_port: ($) => seq(field('type', $._data_type), field('name', $.identifier)),

  covergroup_body: ($) => block($._covergroup_body_item),

  _covergroup_body_item: ($) =>
    choice(
      $.covergroup_option,
      $.covergroup_coverpoint,
      $.covergroup_cross,
      alias($.covergroup_body_compile_if, $.compile_if),
      annotated($, $._covergroup_body_item),
      ';',
    ),

  covergroup_body_compile_if: ($) =>
    compileIf($, alias(block($._covergroup_body_item), $.compile_if_block)),

  // `option` is not a reserved word; it is only a keyword here.
  covergroup_option: ($) =>
    seq('option', '.', field('name', $.identifier), '=', field('value', $._expression), ';'),

  // ------------------------------------------------------------------------
  // Instantiation
  // ------------------------------------------------------------------------
  _covergroup_instantiation: ($) => choice($.covergroup_type_instantiation, $.inline_covergroup),

  inline_covergroup: ($) =>
    seq('covergroup', field('body', $.covergroup_body), field('name', $.identifier), ';'),

  covergroup_type_instantiation: ($) =>
    seq(
      field('type', $.type_identifier),
      field('name', $.identifier),
      '(',
      field('ports', $.covergroup_portmap_list),
      ')',
      choice(seq('with', '{', repeat($.covergroup_option), '}'), ';'),
    ),

  covergroup_portmap_list: ($) =>
    choice(commaSep1($.covergroup_portmap), commaSep1($.hierarchical_id)),

  covergroup_portmap: ($) =>
    seq('.', field('port', $.identifier), '(', field('value', $.hierarchical_id), ')'),

  // ------------------------------------------------------------------------
  // Coverpoints
  // ------------------------------------------------------------------------
  covergroup_coverpoint: ($) =>
    seq(
      optional(seq(optional(field('type', $._data_type)), field('name', $.identifier), ':')),
      'coverpoint',
      field('expression', $._expression),
      optional(seq('iff', '(', field('condition', $._expression), ')')),
      choice(field('body', $.coverpoint_body), ';'),
    ),

  coverpoint_body: ($) =>
    seq('{', repeat(choice($.covergroup_option, $.covergroup_coverpoint_binspec)), '}'),

  covergroup_coverpoint_binspec: ($) =>
    seq(
      field('kind', $.bins_keyword),
      field('name', $.identifier),
      optional(seq('[', optional(field('count', $._expression)), ']')),
      '=',
      field('bins', $.coverpoint_bins),
    ),

  coverpoint_bins: ($) =>
    choice(
      seq(
        '[',
        commaSep1($.covergroup_value_range),
        ']',
        optional(seq('with', '(', field('filter', $._expression), ')')),
        ';',
      ),
      seq(field('coverpoint', $.identifier), 'with', '(', field('filter', $._expression), ')', ';'),
      seq('default', ';'),
    ),

  //   expression
  // | expression '..' [ expression ]
  // | [ expression ] '..' expression
  covergroup_value_range: ($) =>
    choice(
      field('low', $._expression),
      seq(field('low', $._expression), '..', optional(field('high', $._expression))),
      seq('..', field('high', $._expression)),
    ),

  bins_keyword: (_) => choice('bins', 'illegal_bins', 'ignore_bins'),

  // ------------------------------------------------------------------------
  // Crosses
  // ------------------------------------------------------------------------
  covergroup_cross: ($) =>
    seq(
      field('name', $.identifier),
      ':',
      'cross',
      commaSep1(field('coverpoint', $.identifier)),
      optional(seq('iff', '(', field('condition', $._expression), ')')),
      choice(field('body', $.cross_body), ';'),
    ),

  cross_body: ($) => seq('{', repeat(choice($.covergroup_option, $.covergroup_cross_binspec)), '}'),

  covergroup_cross_binspec: ($) =>
    seq(
      field('kind', $.bins_keyword),
      field('name', $.identifier),
      '=',
      field('cross', $.identifier),
      'with',
      '(',
      field('filter', $._expression),
      ')',
      // Not in Annex B or Syntax 73; Example 210 (§15.4.3) adds `iff (...)`.
      optional(seq('iff', '(', field('condition', $._expression), ')')),
      ';',
    ),
};
