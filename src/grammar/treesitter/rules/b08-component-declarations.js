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
 * B.8 Component declarations (LRM §9.1 components, §12 pools)
 */

const { commaSep1, block, compileIf, annotated } = require('./common');

module.exports = {
  component_declaration: ($) =>
    seq(
      optional(field('modifier', 'pure')),
      'component',
      field('name', $.identifier),
      optional(field('template_parameters', $.template_param_decl_list)),
      optional(field('super', $.super_spec)),
      field('body', $.component_body),
    ),

  component_body: ($) => block($._component_body_item),

  _component_body_item: ($) =>
    choice(
      $.override_declaration,
      $.component_data_declaration,
      $.component_pool_declaration,
      $.action_declaration,
      $.action_forward_declaration,
      $.override_action_declaration,
      $.generic_constraint_declaration,
      $.object_bind_stmt,
      // exec_block in Annex B and Syntax 25; Example 309 (§20.5.4.3) puts a
      // target-template `exec file` in a component, so all exec forms are
      // accepted.
      $._exec_block_stmt,
      $.struct_declaration,
      $.enum_declaration,
      $.covergroup_declaration,
      $.function_decl,
      $.import_class_decl,
      $.procedural_function,
      $.import_function,
      $.export_function,
      $.target_template_function,
      $.export_action,
      $.typedef_declaration,
      $.import_stmt,
      $.extend_stmt,
      $.compile_assert_stmt,
      $.attr_group,
      alias($.component_body_compile_if, $.compile_if),
      $.monitor_declaration,
      $.cover_stmt,
      annotated($, $._component_body_item),
      alias($._misplaced_in_component, $.misplaced_declaration),
      ';',
    ),

  component_body_compile_if: ($) =>
    compileIf($, alias(block($._component_body_item), $.compile_if_block)),

  component_data_declaration: ($) =>
    seq(
      optional(field('access', $.access_modifier)),
      optional(field('qualifier', $.component_data_decl_qualifier)),
      field('declaration', $.data_declaration),
    ),

  component_data_decl_qualifier: (_) => choice(seq('static', 'const'), 'mutable', 'instance'),

  component_pool_declaration: ($) =>
    seq(
      'pool',
      optional(seq('[', field('size', $._expression), ']')),
      field('type', $.type_identifier),
      // One name in Annex B and Syntax 55; Example 193 (§14.2) declares two.
      commaSep1(field('name', $.identifier)),
      ';',
    ),

  // ------------------------------------------------------------------------
  // Pool binding
  // ------------------------------------------------------------------------
  object_bind_stmt: ($) =>
    seq('bind', field('pool', $.hierarchical_id), $._object_bind_item_or_list, ';'),

  _object_bind_item_or_list: ($) =>
    choice(
      field('target', $.object_bind_item_path),
      seq('{', commaSep1(field('target', $.object_bind_item_path)), '}'),
    ),

  // { component_path_elem '.' } object_bind_item
  object_bind_item_path: ($) =>
    seq(repeat(seq(field('component', $.component_path_elem), '.')), $._object_bind_item),

  component_path_elem: ($) =>
    seq(field('name', $.identifier), repeat(seq('[', $.domain_open_range_list, ']'))),

  //   action_type_identifier '.' identifier { '[' domain_open_range_list ']' }
  // | '*'
  _object_bind_item: ($) =>
    choice(
      seq(
        field('action', $.type_identifier),
        '.',
        field('field', $.identifier),
        repeat(seq('[', $.domain_open_range_list, ']')),
      ),
      field('wildcard', '*'),
    ),
};
