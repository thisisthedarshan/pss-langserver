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
 * B.1 Package declarations (LRM §18.1 packages, §7.13 annotations, §17.2 type extension)
 */

const { commaSep1, block, compileIf, annotated } = require('./common');

module.exports = {
  // ------------------------------------------------------------------------
  // Model ::= { portable_stimulus_description }
  // portable_stimulus_description adds nothing beyond package_body_item.
  // ------------------------------------------------------------------------
  source_file: ($) => repeat($._package_body_item),

  // ------------------------------------------------------------------------
  // Packages
  // ------------------------------------------------------------------------
  package_declaration: ($) =>
    seq('package', field('name', $.package_id_path), field('body', $.package_body)),

  package_body: ($) => block($._package_body_item),

  package_id_path: ($) => seq($.identifier, repeat(seq('::', $.identifier))),

  _package_body_item: ($) =>
    choice(
      alias($.abstract_action_declaration, $.action_declaration),
      alias($.abstract_monitor_declaration, $.monitor_declaration),
      $.struct_declaration,
      $.enum_declaration,
      $.covergroup_declaration,
      $.generic_constraint_declaration,
      $.function_decl,
      $.import_class_decl,
      $.procedural_function,
      $.import_function,
      $.target_template_function,
      $.export_action,
      $.typedef_declaration,
      $.import_stmt,
      $.extend_stmt,
      $.const_field_declaration,
      $.component_declaration,
      $.package_declaration,
      $.compile_assert_stmt,
      alias($.package_body_compile_if, $.compile_if),
      $.annotation_declaration,
      annotated($, $._package_body_item),
      $.export_function,
      alias($._misplaced_in_package, $.misplaced_declaration),
      ';',
    ),

  // ------------------------------------------------------------------------
  // Imports
  // ------------------------------------------------------------------------
  import_stmt: ($) =>
    seq(
      'import',
      field('package', $.type_identifier),
      optional(choice($.package_import_wildcard, $.package_import_alias)),
      ';',
    ),

  // '::' '*' is one token, so the parser need not decide at '::' whether a
  // scope element or the wildcard follows.
  package_import_wildcard: (_) => token(seq('::', /[ \t]*/, '*')),

  package_import_alias: ($) => seq('as', field('alias', $.identifier)),

  // ------------------------------------------------------------------------
  // Type extension. `extend monitor` comes from Syntax 85 (§17.2.1); Annex B
  // omits it.
  // ------------------------------------------------------------------------
  extend_stmt: ($) =>
    seq(
      'extend',
      choice(
        seq(field('kind', 'action'), field('type', $.type_identifier), field('body', $.action_body)),
        seq(field('kind', 'component'), field('type', $.type_identifier), field('body', $.component_body)),
        seq(field('kind', $.struct_kind), field('type', $.type_identifier), field('body', $.struct_body)),
        seq(field('kind', 'enum'), field('type', $.type_identifier), field('body', $.enum_body)),
        seq(field('kind', 'annotation'), field('type', $.type_identifier), field('body', $.annotation_body)),
        seq(field('kind', 'monitor'), field('type', $.type_identifier), field('body', $.monitor_body)),
      ),
    ),

  const_field_declaration: ($) =>
    seq(optional('static'), 'const', field('declaration', $.data_declaration)),

  // stmt_terminator ::= ';' is inlined as ';' in every body.

  // ------------------------------------------------------------------------
  // Annotations
  // ------------------------------------------------------------------------
  annotation_declaration: ($) =>
    seq(
      'annotation',
      field('name', $.identifier),
      optional(field('template_parameters', $.template_param_decl_list)),
      optional(field('super', $.super_spec)),
      field('body', $.annotation_body),
    ),

  annotation_body: ($) => block($._annotation_body_item),

  _annotation_body_item: ($) =>
    choice(
      $.annotation_attr_field,
      $.compile_assert_stmt,
      alias($.annotation_body_compile_if, $.compile_if),
      annotated($, $._annotation_body_item),
      ';',
    ),

  annotation_attr_field: ($) =>
    seq(optional(seq('static', 'const')), field('declaration', $.data_declaration)),

  package_body_compile_if: ($) =>
    compileIf($, alias(block($._package_body_item), $.compile_if_block)),

  annotation_body_compile_if: ($) =>
    compileIf($, alias(block($._annotation_body_item), $.compile_if_block)),

  annotation_usage: ($) =>
    seq('@', field('type', $.type_identifier), optional(field('parameters', $.annotation_params_list))),

  annotation_params_list: ($) => seq('{', commaSep1($.annotation_param_item), '}'),

  annotation_param_item: ($) =>
    seq('.', field('name', $.identifier), '=', field('value', $._expression)),

  // ------------------------------------------------------------------------
  // `: type_identifier` super specification, shared by action, struct,
  // component, monitor and annotation declarations.
  // ------------------------------------------------------------------------
  super_spec: ($) => seq(':', $.type_identifier),
};
