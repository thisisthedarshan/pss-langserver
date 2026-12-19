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
 * B.6 Foreign procedural interface (LRM §20.4, §20.6, §20.10)
 */

const { commaSep1 } = require('./common');

module.exports = {
  import_function: ($) =>
    seq(
      'import',
      optional(field('platform', $.platform_qualifier)),
      optional(field('language', $.identifier)),
      choice(
        seq('function', field('name', $.type_identifier), ';'),
        seq(optional(field('modifier', 'static')), 'function', field('prototype', $.function_prototype), ';'),
      ),
    ),

  target_template_function: ($) =>
    seq(
      'target',
      field('language', $.identifier),
      optional(field('modifier', 'static')),
      'function',
      field('prototype', $.function_prototype),
      '=',
      field('template', $.string_literal),
      ';',
    ),

  import_class_decl: ($) =>
    seq(
      'import',
      'class',
      field('name', $.identifier),
      optional(field('super', $.import_class_extends)),
      field('body', $.import_class_body),
    ),

  import_class_extends: ($) => seq(':', commaSep1($.type_identifier)),

  import_class_body: ($) => seq('{', repeat($.import_class_function_decl), '}'),

  import_class_function_decl: ($) => seq(field('prototype', $.function_prototype), ';'),

  export_action: ($) =>
    seq(
      'export',
      optional(field('platform', $.platform_qualifier)),
      field('action', $.type_identifier),
      field('parameters', $.function_parameter_list_prototype),
      ';',
    ),

  export_function: ($) => seq('export', 'target', 'function', field('name', $.type_identifier), ';'),
};
