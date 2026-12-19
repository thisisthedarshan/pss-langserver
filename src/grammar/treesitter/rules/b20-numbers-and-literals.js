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
 * B.20 Numbers and literals (LRM §4.6, §4.8)
 */

const { commaSep1 } = require('./common');

const BIN = /[01][01_]*/.source;
const OCT = /[0-7][0-7_]*/.source;
const DEC = /[0-9][0-9_]*/.source;
const HEX = /[0-9a-fA-F][0-9a-fA-F_]*/.source;

module.exports = {
  // number ::= integer_number | floating_point_number
  _number: ($) => choice($.integer_number, $.based_number, $.floating_point_number),

  // bin_number | oct_number | dec_number | hex_number
  integer_number: (_) =>
    token(
      choice(
        new RegExp(`0[bB]${BIN}`),
        new RegExp(`0[xX]${HEX}`),
        /0[0-7_]*/,
        /[1-9][0-9_]*/,
      ),
    ),

  // [ dec_number ] BASED_*_LITERAL, e.g. 8'hFF, 'sb1010, 4'd9
  based_number: ($) =>
    seq(optional(field('size', $.integer_number)), field('value', $.based_literal)),

  based_literal: (_) =>
    token(
      choice(
        new RegExp(`'[sS]?[bB]${BIN}`),
        new RegExp(`'[sS]?[oO]${OCT}`),
        new RegExp(`'[sS]?[dD]${DEC}`),
        new RegExp(`'[sS]?[hH]${HEX}`),
      ),
    ),

  // floating_point_dec_number | floating_point_sci_number
  floating_point_number: (_) =>
    token(
      choice(
        new RegExp(`${DEC}\\.${DEC}`),
        new RegExp(`${DEC}(\\.${DEC})?[eE][+-]?${DEC}`),
      ),
    ),

  // ------------------------------------------------------------------------
  // Aggregate literals (§4.8)
  // ------------------------------------------------------------------------
  _aggregate_literal: ($) =>
    choice($.empty_aggregate_literal, $.value_list_literal, $.map_literal, $.struct_literal),

  empty_aggregate_literal: (_) => seq('{', '}'),

  value_list_literal: ($) => seq('{', commaSep1($._expression), '}'),

  map_literal: ($) => seq('{', commaSep1($.map_literal_item), '}'),

  map_literal_item: ($) => seq(field('key', $._expression), ':', field('value', $._expression)),

  struct_literal: ($) => seq('{', commaSep1($.struct_literal_item), '}'),

  struct_literal_item: ($) =>
    seq('.', field('name', $.identifier), '=', field('value', $._expression)),

  bool_literal: (_) => choice('true', 'false'),

  null_ref: (_) => 'null',
};
