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
 * B.5 Functions (LRM §20.2)
 */

const { commaSep1 } = require('./common');

/** [ platform_qualifier ] [ 'pure' ] [ 'static' ] 'function' function_prototype */
const functionHead = ($) =>
  seq(
    optional(field('platform', $.platform_qualifier)),
    optional(field('modifier', 'pure')),
    optional(field('modifier', 'static')),
    'function',
    field('prototype', $.function_prototype),
  );

module.exports = {
  procedural_function: ($) => seq(functionHead($), field('body', $.procedural_block)),

  function_decl: ($) => seq(functionHead($), ';'),

  platform_qualifier: (_) => choice('target', 'solve'),

  function_prototype: ($) =>
    seq(
      field('return_type', $._function_return_type),
      field('name', $.identifier),
      field('parameters', $.function_parameter_list_prototype),
    ),

  _function_return_type: ($) => choice(alias('void', $.void_type), $._data_type),

  //   '(' [ function_parameter { ',' function_parameter } ] ')'
  // | '(' { function_parameter ',' } varargs_parameter ')'
  function_parameter_list_prototype: ($) =>
    seq(
      '(',
      optional(
        choice(
          seq(commaSep1($.function_parameter), optional(seq(',', $.varargs_parameter))),
          $.varargs_parameter,
        ),
      ),
      ')',
    ),

  function_parameter: ($) =>
    choice(
      seq(
        optional(field('direction', choice($.function_parameter_dir, 'const'))),
        field('type', $._data_type),
        field('name', $.identifier),
        optional(seq('=', field('default', $._expression))),
      ),
      seq(
        optional(field('direction', 'const')),
        field('type', $._generic_parameter_type),
        field('name', $.identifier),
      ),
    ),

  function_parameter_dir: (_) => choice('input', 'output', 'inout'),

  varargs_parameter: ($) =>
    seq(
      field('type', choice($._data_type, $._generic_parameter_type)),
      '...',
      field('name', $.identifier),
    ),

  // 'type' | 'ref' ref_type_category | plain_type_category
  _generic_parameter_type: ($) =>
    choice(
      alias('type', $.type_category),
      alias(seq('ref', $._ref_type_category), $.ref_type_category),
      alias($._plain_type_category, $.type_category),
    ),
};
