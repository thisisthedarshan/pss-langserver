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
 * B.12 Template types (LRM §10)
 */

const { closeAngle, commaSep1 } = require('./common');

module.exports = {
  template_param_decl_list: ($) => seq('<', commaSep1($._template_param_decl), closeAngle),

  _template_param_decl: ($) =>
    choice($.generic_type_param_decl, $.category_type_param_decl, $.value_param_decl),

  generic_type_param_decl: ($) =>
    seq('type', field('name', $.identifier), optional(seq('=', field('default', $.type_identifier)))),

  category_type_param_decl: ($) =>
    seq(
      field('category', $.type_category),
      field('name', $.identifier),
      optional(seq(':', field('restriction', $.type_identifier))),
      optional(seq('=', field('default', $.type_identifier))),
    ),

  // A template argument list ends at the first '>' (see closeAngle): a
  // default value that compares with '>' must be parenthesized.
  value_param_decl: ($) =>
    seq(
      field('type', $._data_type),
      field('name', $.identifier),
      optional(seq('=', field('default', $._expression))),
    ),

  template_param_value_list: ($) =>
    seq('<', optional(commaSep1($._template_param_value)), closeAngle),

  // A bare name such as `N` in `foo<N>` is read as a type; the language
  // server re-reads it as a constant when N names one.
  _template_param_value: ($) => choice(prec.dynamic(-1, $._expression), $._data_type),
};
