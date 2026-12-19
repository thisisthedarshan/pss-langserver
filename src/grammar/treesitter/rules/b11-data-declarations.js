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
 * B.11 Data declarations (LRM §7, §17.4 access protection)
 */

const { commaSep1 } = require('./common');

module.exports = {
  data_declaration: ($) =>
    seq(field('type', $._data_type), commaSep1(field('variable', $.data_instantiation)), ';'),

  data_instantiation: ($) =>
    seq(
      field('name', $.identifier),
      repeat($.array_dim),
      optional(seq('=', field('value', $._expression))),
    ),

  array_dim: ($) => seq('[', field('size', $._expression), ']'),

  // [ access_modifier ] [ 'rand' | 'static' 'const' ] data_declaration
  attr_field: ($) =>
    seq(
      optional(field('access', $.access_modifier)),
      optional(field('qualifier', choice('rand', alias(seq('static', 'const'), $.static_const)))),
      field('declaration', $.data_declaration),
    ),

  access_modifier: (_) => choice('public', 'protected', 'private'),

  attr_group: ($) => seq(field('access', $.access_modifier), ':'),
};
