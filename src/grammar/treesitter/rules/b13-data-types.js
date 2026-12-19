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
 * B.13 Data types (LRM §7)
 */

const { closeAngle, commaSep1 } = require('./common');

module.exports = {
  // data_type ::= scalar_data_type | collection_type | reference_type | type_identifier
  // scalar_data_type ::= chandle_type | integer_type | string_type | bool_type
  //                    | enum_type | float_type
  // A bare enum_type_identifier is indistinguishable from type_identifier,
  // so enum_type only appears when it has an `in [...]` domain.
  _data_type: ($) =>
    choice(
      $.chandle_type,
      $.integer_type,
      $.string_type,
      $.bool_type,
      $.enum_type,
      $.float_type,
      $.collection_type,
      $.reference_type,
      $.type_identifier,
    ),

  // casting_type without type_identifier (see cast_expression): no chandle,
  // string or collection types.
  _builtin_casting_type: ($) =>
    choice($.integer_type, $.bool_type, $.enum_type, $.float_type, $.reference_type),

  chandle_type: (_) => 'chandle',

  integer_type: ($) =>
    prec.right(
      seq(
        field('kind', choice('int', 'bit')),
        optional(seq('[', field('width', $._expression), ']')),
        optional(seq('in', '[', field('domain', $.domain_open_range_list), ']')),
      ),
    ),

  domain_open_range_list: ($) => commaSep1($.domain_open_range_value),

  //   constant_expression [ '..' constant_expression ]
  // | constant_expression '..'
  // | '..' constant_expression
  domain_open_range_value: ($) =>
    choice(
      seq(field('low', $._expression), optional(seq('..', field('high', $._expression)))),
      seq(field('low', $._expression), '..'),
      seq('..', field('high', $._expression)),
    ),

  string_type: ($) =>
    prec.right(
      seq('string', optional(seq('in', '[', commaSep1(field('domain', $.string_literal)), ']'))),
    ),

  bool_type: (_) => 'bool',

  enum_declaration: ($) =>
    seq(
      'enum',
      field('name', $.identifier),
      optional(seq(':', field('base', $._data_type))),
      field('body', $.enum_body),
    ),

  enum_body: ($) => seq('{', optional(commaSep1($.enum_item)), '}'),

  enum_item: ($) => seq(field('name', $.identifier), optional(seq('=', field('value', $._expression)))),

  enum_type: ($) =>
    seq(field('type', $.type_identifier), 'in', '[', field('domain', $.domain_open_range_list), ']'),

  float_type: (_) => choice('float32', 'float64'),

  collection_type: ($) =>
    choice(
      seq(field('kind', 'array'), '<', field('element', $._data_type), ',', field('size', $._expression), closeAngle),
      seq(field('kind', 'list'), '<', field('element', $._data_type), closeAngle),
      seq(field('kind', 'map'), '<', field('key', $._data_type), ',', field('element', $._data_type), closeAngle),
      seq(field('kind', 'set'), '<', field('element', $._data_type), closeAngle),
    ),

  reference_type: ($) => seq('ref', field('type', $.type_identifier)),

  typedef_declaration: ($) =>
    seq('typedef', field('type', $._data_type), field('name', $.identifier), ';'),

  // ref_type_category ::= 'action' | 'monitor' | 'component' | object_kind
  _ref_type_category: ($) => choice('action', 'monitor', 'component', $._object_kind),

  // plain_type_category ::= 'struct' | 'numeric'
  _plain_type_category: (_) => choice('struct', 'numeric'),

  // type_category ::= ref_type_category | plain_type_category
  type_category: ($) => choice($._ref_type_category, $._plain_type_category),
};
