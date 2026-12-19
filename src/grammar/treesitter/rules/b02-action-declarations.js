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
 * B.2 Action declarations (LRM §9.2 actions, §11.1 activities, §13.2 scheduling constraints)
 */

const { commaSep1, block, compileIf, annotated } = require('./common');

/** action_declaration, optionally preceded by `abstract` (B.2). */
const actionDeclaration = ($, abstract) =>
  seq(
    abstract ? field('modifier', 'abstract') : optional(field('modifier', 'abstract')),
    'action',
    field('name', $.identifier),
    optional(field('template_parameters', $.template_param_decl_list)),
    optional(field('super', $.super_spec)),
    field('body', $.action_body),
  );

module.exports = {
  // ------------------------------------------------------------------------
  // Declarations. Packages admit only the abstract form; components admit
  // both (abstract_action_declaration ::= 'abstract' action_declaration).
  // ------------------------------------------------------------------------
  action_declaration: ($) => actionDeclaration($, false),

  abstract_action_declaration: ($) => actionDeclaration($, true),

  // Not in Annex B, which has no forward declarations. Example 222 (§16.3.4)
  // declares `action start;` with no body. It gets a node of its own so a
  // walker can tell it from a full declaration: it is valid only where an
  // extension elsewhere gives the action a body.
  action_forward_declaration: ($) => seq('action', field('name', $.identifier), ';'),

  override_action_declaration: ($) =>
    seq('override', 'action', field('name', $.identifier), field('body', $.action_body)),

  action_body: ($) => block($._action_body_item),

  _action_body_item: ($) =>
    choice(
      $.activity_declaration,
      $.override_declaration,
      $.constraint_declaration,
      $._action_field_declaration,
      $.symbol_declaration,
      $.covergroup_declaration,
      $.generic_constraint_declaration,
      $._exec_block_stmt,
      $.activity_scheduling_constraint,
      // Not in Annex B or Syntax 28; Examples 158 and 159 (§13.1.11.2) bind
      // flow-object references in the action body.
      $.activity_bind_stmt,
      $.attr_group,
      $.compile_assert_stmt,
      $._covergroup_instantiation,
      alias($.action_body_compile_if, $.compile_if),
      annotated($, $._action_body_item),
      alias($._misplaced_in_action, $.misplaced_declaration),
      ';',
    ),

  action_body_compile_if: ($) =>
    compileIf($, alias(block($._action_body_item), $.compile_if_block)),

  activity_declaration: ($) => seq('activity', field('body', $.activity_body)),

  activity_body: ($) => block($._activity_stmt),

  // ------------------------------------------------------------------------
  // Fields
  // ------------------------------------------------------------------------
  _action_field_declaration: ($) =>
    choice(
      $.attr_field,
      $.activity_data_field,
      $.action_handle_declaration,
      $.flow_ref_field_declaration,
      $.resource_ref_field_declaration,
    ),

  flow_ref_field_declaration: ($) =>
    seq(
      field('direction', choice('input', 'output')),
      field('type', $.type_identifier),
      commaSep1(field('field', $.object_ref_field)),
      ';',
    ),

  resource_ref_field_declaration: ($) =>
    seq(
      field('claim', choice('lock', 'share')),
      field('type', $.type_identifier),
      commaSep1(field('field', $.object_ref_field)),
      ';',
    ),

  object_ref_field: ($) => seq(field('name', $.identifier), repeat($.array_dim)),

  // action_handle_declaration ::= action_type_identifier action_instantiation ';'
  // (Annex B also ends action_instantiation with ';'; the LRM examples use one.)
  // In monitors the same syntax declares monitor handles (B.16).
  // In an action body `T x;` is either this or an attr_field, depending on
  // what T is; it parses as a handle declaration, and `rand T x;` (or any
  // other qualifier) as a field. The language server corrects it by type.
  action_handle_declaration: ($) =>
    prec.dynamic(
      1,
      seq(field('type', $.type_identifier), commaSep1(field('handle', $.action_handle_instance)), ';'),
    ),

  // action_handle_array_instance | action_handle_single_instance
  action_handle_instance: ($) =>
    seq(
      field('name', $.identifier),
      choice(repeat1($.array_dim), optional(field('initializer', $.action_initializer_list))),
    ),

  action_initializer_list: ($) => seq('{', commaSep1($.action_initializer), '}'),

  action_initializer: ($) =>
    seq('.', field('field', $.hierarchical_id), '=', field('value', $._expression)),

  activity_data_field: ($) => seq('action', field('declaration', $.data_declaration)),

  // ------------------------------------------------------------------------
  // Scheduling constraints (§13.2)
  // ------------------------------------------------------------------------
  activity_scheduling_constraint: ($) =>
    seq(
      'constraint',
      field('kind', choice('parallel', 'sequence')),
      '{',
      $.hierarchical_id,
      ',',
      commaSep1($.hierarchical_id),
      '}',
      ';',
    ),
};
