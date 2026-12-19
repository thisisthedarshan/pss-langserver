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
 * B.16 Behavioral coverage specification (LRM §16)
 *
 * Monitor handle declarations and monitor traversals have the same syntax as
 * action handle declarations and action traversals, so monitor activities
 * reuse action_handle_declaration, action_handle_traversal_stmt and
 * action_type_traversal_stmt; the language server tells them apart by type.
 * Monitor constraints reuse the constraint rules of B.14.
 */

const { block, compileIf, annotated } = require('./common');

/** monitor_declaration, optionally preceded by `abstract`. */
const monitorDeclaration = ($, abstract) =>
  seq(
    ...(abstract ? [field('modifier', 'abstract')] : []),
    'monitor',
    field('name', $.identifier),
    optional(field('template_parameters', $.template_param_decl_list)),
    optional(field('super', $.super_spec)),
    field('body', $.monitor_body),
  );

module.exports = {
  cover_stmt: ($) =>
    seq(
      optional(seq(field('label', $.identifier), ':')),
      'cover',
      choice(seq(field('type', $.type_identifier), ';'), field('body', $.monitor_body)),
    ),

  monitor_declaration: ($) => monitorDeclaration($, false),

  abstract_monitor_declaration: ($) => monitorDeclaration($, true),

  monitor_body: ($) => block($._monitor_body_item),

  _monitor_body_item: ($) =>
    choice(
      $.monitor_activity_declaration,
      $.override_declaration,
      $.monitor_constraint_declaration,
      $._monitor_field_declaration,
      $.covergroup_declaration,
      $.attr_group,
      $.compile_assert_stmt,
      $._covergroup_instantiation,
      alias($.monitor_body_compile_if, $.compile_if),
      annotated($, $._monitor_body_item),
      alias($._misplaced_in_monitor, $.misplaced_declaration),
      ';',
    ),

  monitor_body_compile_if: ($) =>
    compileIf($, alias(block($._monitor_body_item), $.compile_if_block)),

  // const_field_declaration | action_handle_declaration | monitor_handle_declaration
  _monitor_field_declaration: ($) => choice($.const_field_declaration, $.action_handle_declaration),

  // ------------------------------------------------------------------------
  // Monitor activities
  // ------------------------------------------------------------------------
  monitor_activity_declaration: ($) => seq('activity', field('body', $.monitor_activity_body)),

  monitor_activity_body: ($) => block($._monitor_activity_stmt),

  _monitor_activity_stmt: ($) =>
    choice(
      $.labeled_monitor_activity_stmt,
      $._labeled_monitor_activity_stmt,
      $._activity_action_traversal_stmt,
      $.action_handle_declaration,
      $.monitor_activity_constraint_stmt,
      annotated($, $._monitor_activity_stmt),
      ';',
    ),

  labeled_monitor_activity_stmt: ($) =>
    seq(field('label', $.identifier), ':', field('body', $._labeled_monitor_activity_stmt)),

  _labeled_monitor_activity_stmt: ($) =>
    choice(
      $.monitor_activity_sequence_block_stmt,
      $.monitor_activity_concat_stmt,
      $.monitor_activity_eventually_stmt,
      $.monitor_activity_overlap_stmt,
      $.monitor_activity_schedule_stmt,
      $.monitor_activity_select_stmt,
      $.activity_super_stmt,
    ),

  monitor_activity_sequence_block_stmt: ($) =>
    seq(optional('sequence'), block($._monitor_activity_stmt)),

  monitor_activity_concat_stmt: ($) => seq('concat', block($._monitor_activity_stmt)),

  // Syntax 79 and Annex B end this production with ';', but the LRM's own
  // examples (§16.3.4) write `eventually r;` and `eventually {}`. The ';' is
  // left out here, so both parse; the Annex B form still does too, as its
  // trailing ';' reads as a stmt_terminator.
  monitor_activity_eventually_stmt: ($) =>
    seq('eventually', field('body', $._monitor_activity_stmt)),

  monitor_activity_overlap_stmt: ($) => seq('overlap', block($._monitor_activity_stmt)),

  monitor_activity_select_stmt: ($) =>
    seq('select', '{', $._monitor_activity_stmt, repeat1($._monitor_activity_stmt), '}'),

  monitor_activity_schedule_stmt: ($) => seq('schedule', block($._monitor_activity_stmt)),

  monitor_activity_constraint_stmt: ($) => seq('constraint', field('constraints', $._constraint_set)),

  // 'constraint' monitor_constraint_set | 'constraint' identifier monitor_constraint_block
  monitor_constraint_declaration: ($) =>
    choice(
      seq('constraint', field('body', $._constraint_set)),
      seq('constraint', field('name', $.identifier), field('body', $.constraint_block)),
    ),
};
