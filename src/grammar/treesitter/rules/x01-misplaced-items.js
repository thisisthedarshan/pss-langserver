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
 * Error recovery for declarations and statements outside their scope.
 *
 * Not part of Annex B. Each body below also accepts the keyword-led
 * declarations (and, in activities and exec blocks, the statements) that the
 * LRM does not allow there. They parse completely, wrapped in a
 * `misplaced_declaration` or `misplaced_statement` node, so that the braces of
 * an out-of-scope `action A { ... }` stay matched and the code around it
 * keeps its normal tree; the language server reports the wrapper as an
 * error. Valid code never produces these nodes: their dynamic precedence is
 * the lowest of all readings.
 */

const MISPLACED = -10;

/** A misplaced_declaration choice of the given rule names. */
const misplaced = ($, names) =>
  prec.dynamic(
    MISPLACED,
    choice(
      ...names.map((n) =>
        n === '_concrete_action_declaration' ? alias($[n], $.action_declaration) : $[n],
      ),
    ),
  );

// Function and foreign-interface declarations, valid in packages and components.
const FUNCTIONS = [
  'procedural_function',
  'function_decl',
  'import_function',
  'target_template_function',
  'import_class_decl',
  'export_action',
  'export_function',
];

module.exports = {
  // A concrete action or monitor where only the abstract form is valid
  // (packages), kept apart from the abstract forms so the two never compete.
  _concrete_action_declaration: ($) =>
    seq(
      'action',
      field('name', $.identifier),
      optional(field('template_parameters', $.template_param_decl_list)),
      optional(field('super', $.super_spec)),
      field('body', $.action_body),
    ),

  _misplaced_in_package: ($) =>
    misplaced($, [
      '_concrete_action_declaration',
      'action_forward_declaration',
      'override_action_declaration',
      'monitor_declaration',
      '_exec_block_stmt',
      'activity_declaration',
      'constraint_declaration',
      'override_declaration',
      'component_pool_declaration',
      'object_bind_stmt',
      'symbol_declaration',
      'cover_stmt',
    ]),

  _misplaced_in_component: ($) =>
    misplaced($, [
      'package_declaration',
      'component_declaration',
      'activity_declaration',
      'constraint_declaration',
      'symbol_declaration',
      'annotation_declaration',
    ]),

  _misplaced_in_action: ($) =>
    misplaced($, [
      'package_declaration',
      'component_declaration',
      'action_declaration',
      'action_forward_declaration',
      'override_action_declaration',
      'struct_declaration',
      'enum_declaration',
      'monitor_declaration',
      ...FUNCTIONS,
      'typedef_declaration',
      'import_stmt',
      'extend_stmt',
      'component_pool_declaration',
      'annotation_declaration',
      'cover_stmt',
    ]),

  _misplaced_in_struct: ($) =>
    misplaced($, [
      'package_declaration',
      'component_declaration',
      'action_declaration',
      'action_forward_declaration',
      'override_action_declaration',
      'struct_declaration',
      'enum_declaration',
      'monitor_declaration',
      ...FUNCTIONS,
      'import_stmt',
      'extend_stmt',
      'activity_declaration',
      'override_declaration',
      'component_pool_declaration',
      'object_bind_stmt',
      'symbol_declaration',
      'annotation_declaration',
      'cover_stmt',
    ]),

  _misplaced_in_monitor: ($) =>
    misplaced($, [
      'package_declaration',
      'component_declaration',
      'action_declaration',
      'action_forward_declaration',
      'struct_declaration',
      'enum_declaration',
      'monitor_declaration',
      ...FUNCTIONS,
      'typedef_declaration',
      'import_stmt',
      'extend_stmt',
      '_exec_block_stmt',
      'component_pool_declaration',
      'object_bind_stmt',
      'symbol_declaration',
      'annotation_declaration',
      'cover_stmt',
    ]),

  // Procedural statements and declarations inside an activity
  _misplaced_in_activity: ($) =>
    misplaced($, [
      'procedural_assignment_stmt',
      'procedural_return_stmt',
      'procedural_break_stmt',
      'procedural_continue_stmt',
      'procedural_yield_stmt',
      'procedural_randomization_stmt',
      'action_declaration',
      'action_forward_declaration',
      'component_declaration',
      'struct_declaration',
      '_exec_block_stmt',
    ]),

  // Activity statements and declarations inside an exec block or function
  _misplaced_in_procedural: ($) =>
    misplaced($, [
      'action_type_traversal_stmt',
      'activity_parallel_stmt',
      'activity_schedule_stmt',
      'activity_select_stmt',
      'activity_replicate_stmt',
      'activity_atomic_block_stmt',
      'activity_bind_stmt',
      'action_declaration',
      'action_forward_declaration',
      'component_declaration',
      'struct_declaration',
      'constraint_declaration',
      'activity_declaration',
      '_exec_block_stmt',
    ]),
};
