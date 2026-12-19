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
 * B.3 Struct declarations (LRM §7.8 structs, §9.3 flow objects, §9.4 resources)
 */

const { block, compileIf, annotated } = require('./common');

module.exports = {
  struct_declaration: ($) =>
    seq(
      field('kind', $.struct_kind),
      field('name', $.identifier),
      optional(field('template_parameters', $.template_param_decl_list)),
      optional(field('super', $.super_spec)),
      field('body', $.struct_body),
    ),

  // struct_kind ::= 'struct' | object_kind
  struct_kind: ($) => choice('struct', $._object_kind),

  _object_kind: (_) => choice('buffer', 'stream', 'state', 'resource'),

  struct_body: ($) => block($._struct_body_item),

  _struct_body_item: ($) =>
    choice(
      $.constraint_declaration,
      $.attr_field,
      $.typedef_declaration,
      $.generic_constraint_declaration,
      $._exec_block_stmt,
      $.attr_group,
      $.compile_assert_stmt,
      $.covergroup_declaration,
      $._covergroup_instantiation,
      alias($.struct_body_compile_if, $.compile_if),
      annotated($, $._struct_body_item),
      alias($._misplaced_in_struct, $.misplaced_declaration),
      ';',
    ),

  struct_body_compile_if: ($) =>
    compileIf($, alias(block($._struct_body_item), $.compile_if_block)),
};
