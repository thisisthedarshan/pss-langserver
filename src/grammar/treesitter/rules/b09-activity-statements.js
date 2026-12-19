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
 * B.9 Activity statements (LRM §11)
 */

const { commaSep1, block, annotated } = require('./common');

module.exports = {
  _activity_stmt: ($) =>
    choice(
      $.labeled_activity_stmt,
      $._labeled_activity_stmt,
      $._activity_action_traversal_stmt,
      $.activity_data_field,
      $.activity_bind_stmt,
      $.action_handle_declaration,
      $.activity_constraint_stmt,
      $.activity_super_stmt,
      $.activity_scheduling_constraint,
      annotated($, $._activity_stmt),
      alias($._misplaced_in_activity, $.misplaced_statement),
      ';',
    ),

  // [ label_identifier ':' ] labeled_activity_stmt, with the label present
  labeled_activity_stmt: ($) =>
    seq(field('label', $.identifier), ':', field('body', $._labeled_activity_stmt)),

  _labeled_activity_stmt: ($) =>
    choice(
      $.activity_sequence_block_stmt,
      $.activity_parallel_stmt,
      $.activity_schedule_stmt,
      $.activity_repeat_stmt,
      $.activity_foreach_stmt,
      $.activity_select_stmt,
      $.activity_if_else_stmt,
      $.activity_match_stmt,
      $.activity_replicate_stmt,
      $.activity_atomic_block_stmt,
      $.symbol_call,
    ),

  // ------------------------------------------------------------------------
  // Traversals. In monitor activities the same syntax traverses monitors
  // (monitor_handle_traversal_stmt, monitor_type_traversal_stmt in B.16).
  // ------------------------------------------------------------------------
  _activity_action_traversal_stmt: ($) =>
    choice($.action_handle_traversal_stmt, $.action_type_traversal_stmt),

  // Annex B gives handle traversals no label; Example 94 (§11.3.6.2) writes
  // `L5: b;`, so one is accepted, as for action_type_traversal_stmt.
  action_handle_traversal_stmt: ($) =>
    seq(
      optional(seq(field('label', $.identifier), ':')),
      field('handle', $.identifier),
      repeat(seq('[', field('index', $._expression), ']')),
      optional(field('initializer', $.action_initializer_list)),
      $._inline_constraints_or_empty,
    ),

  action_type_traversal_stmt: ($) =>
    seq(
      optional(seq(field('label', $.identifier), ':')),
      'do',
      field('type', $.type_identifier),
      optional(field('initializer', $.action_initializer_list)),
      $._inline_constraints_or_empty,
    ),

  _inline_constraints_or_empty: ($) =>
    choice(seq('with', field('constraints', $._constraint_set)), ';'),

  // ------------------------------------------------------------------------
  // Blocks
  // ------------------------------------------------------------------------
  activity_sequence_block_stmt: ($) => seq(optional('sequence'), block($._activity_stmt)),

  activity_parallel_stmt: ($) =>
    seq('parallel', optional(field('join', $.activity_join_spec)), block($._activity_stmt)),

  activity_schedule_stmt: ($) =>
    seq('schedule', optional(field('join', $.activity_join_spec)), block($._activity_stmt)),

  activity_join_spec: ($) =>
    choice(
      seq(field('kind', 'join_branch'), '(', commaSep1(field('label', $.identifier)), ')'),
      seq(field('kind', 'join_select'), '(', field('count', $._expression), ')'),
      field('kind', 'join_none'),
      seq(field('kind', 'join_first'), '(', field('count', $._expression), ')'),
    ),

  activity_atomic_block_stmt: ($) => seq('atomic', block($._activity_stmt)),

  // ------------------------------------------------------------------------
  // Control flow
  // ------------------------------------------------------------------------
  activity_repeat_stmt: ($) =>
    choice(
      seq(
        'repeat',
        '(',
        optional(seq(field('index', $.identifier), ':')),
        field('count', $._expression),
        ')',
        field('body', $._activity_stmt),
      ),
      seq('repeat', field('body', $._activity_stmt), 'while', '(', field('condition', $._expression), ')', ';'),
    ),

  activity_foreach_stmt: ($) => seq('foreach', $._foreach_header, field('body', $._activity_stmt)),

  activity_select_stmt: ($) => seq('select', '{', $.select_branch, repeat1($.select_branch), '}'),

  // [ [ '(' expression ')' ] [ '[' expression ']' ] ':' ] activity_stmt
  select_branch: ($) =>
    seq(
      optional(
        seq(
          choice(
            seq('(', field('guard', $._expression), ')', optional(seq('[', field('weight', $._expression), ']'))),
            seq('[', field('weight', $._expression), ']'),
          ),
          ':',
        ),
      ),
      field('body', $._activity_stmt),
    ),

  activity_if_else_stmt: ($) =>
    prec.right(
      seq(
        'if',
        '(',
        field('condition', $._expression),
        ')',
        field('consequence', $._activity_stmt),
        optional(seq('else', field('alternative', $._activity_stmt))),
      ),
    ),

  activity_match_stmt: ($) =>
    seq('match', '(', field('subject', $._expression), ')', '{', repeat1($.match_choice), '}'),

  match_choice: ($) =>
    seq(
      choice(seq('[', field('ranges', $.open_range_list), ']'), 'default'),
      ':',
      field('body', $._activity_stmt),
    ),

  activity_replicate_stmt: ($) =>
    seq(
      'replicate',
      '(',
      optional(seq(field('index', $.identifier), ':')),
      field('count', $._expression),
      ')',
      optional(seq(field('label', $.identifier), '[', ']', ':')),
      // labeled_activity_stmt in Annex B and Syntax 52; Examples 24 and 113
      // replicate a traversal, so any activity statement is accepted.
      field('body', $._activity_stmt),
    ),

  // ------------------------------------------------------------------------
  // Other statements
  // ------------------------------------------------------------------------
  activity_super_stmt: (_) => seq('super', ';'),

  activity_bind_stmt: ($) =>
    seq(
      'bind',
      field('source', $.hierarchical_id),
      choice(field('target', $.hierarchical_id), seq('{', commaSep1(field('target', $.hierarchical_id)), '}')),
      ';',
    ),

  activity_constraint_stmt: ($) => seq('constraint', field('constraints', $._constraint_set)),

  // ------------------------------------------------------------------------
  // Symbols (§11.7)
  // ------------------------------------------------------------------------
  symbol_declaration: ($) =>
    seq(
      'symbol',
      field('name', $.identifier),
      optional(seq('(', optional(commaSep1($.symbol_param)), ')')),
      field('body', $.activity_body),
    ),

  symbol_param: ($) => seq(field('type', $._data_type), field('name', $.identifier)),

  symbol_call: ($) => seq(field('name', $.identifier), field('arguments', $.function_parameter_list), ';'),
};
