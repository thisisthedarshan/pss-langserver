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
 * @file Tree-sitter grammar for the Portable Test and Stimulus Standard 3.1
 * @license GPL-3.0-or-later
 *
 * The rules follow Annex B ("Formal syntax") of the Accellera PSS 3.1 LRM.
 * Each Annex B section lives in its own file under rules/; this file merges
 * them and holds the grammar-wide settings. See README.md for the places
 * where the grammar deliberately differs from the annex.
 */

/// <reference types="tree-sitter-cli/dsl" />
// @ts-check

const SECTIONS = [
  require('./rules/b01-package-declarations'),
  require('./rules/b02-action-declarations'),
  require('./rules/b03-struct-declarations'),
  require('./rules/b04-exec-blocks'),
  require('./rules/b05-functions'),
  require('./rules/b06-foreign-procedural-interface'),
  require('./rules/b07-procedural-statements'),
  require('./rules/b08-component-declarations'),
  require('./rules/b09-activity-statements'),
  require('./rules/b10-overrides'),
  require('./rules/b11-data-declarations'),
  require('./rules/b12-template-types'),
  require('./rules/b13-data-types'),
  require('./rules/b14-constraints'),
  require('./rules/b15-data-coverage'),
  require('./rules/b16-behavioral-coverage'),
  require('./rules/b17-conditional-compilation'),
  require('./rules/b18-expressions'),
  require('./rules/b19-identifiers'),
  require('./rules/b20-numbers-and-literals'),
  require('./rules/b21-lexical-conventions'),
  // not Annex B: error recovery for out-of-scope declarations
  require('./rules/x01-misplaced-items'),
  // not PSS: a tool's tag around exec blocks
  require('./rules/x02-exec-wrapper'),
];

/** Merge the section files, refusing a rule defined twice. */
function mergeRules(sections) {
  const rules = {};
  for (const section of sections) {
    for (const [name, rule] of Object.entries(section)) {
      if (name in rules) throw new Error(`rule ${name} is defined in more than one section`);
      rules[name] = rule;
    }
  }
  return rules;
}

/** Table 3 (§4.4): reserved keywords, never lexed as identifiers. */
const KEYWORDS = [
  'abstract', 'action', 'activity', 'annotation', 'array', 'as', 'assert', 'atomic', 'bind', 'bins', 'bit',
  'body', 'bool', 'break', 'buffer', 'chandle', 'class', 'compile', 'component', 'concat', 'const',
  'constraint', 'continue', 'cover', 'covergroup', 'coverpoint', 'cross', 'declaration', 'default',
  'disable', 'dist', 'do', 'dynamic', 'else', 'enum', 'eventually', 'exec', 'export', 'extend', 'false',
  'file', 'float32', 'float64', 'forall', 'foreach', 'function', 'has', 'header', 'if', 'iff',
  'ignore_bins', 'illegal_bins', 'import', 'in', 'init_down', 'init_up', 'inout', 'input', 'instance',
  'int', 'join_branch', 'join_first', 'join_none', 'join_select', 'list', 'lock', 'map', 'match',
  'monitor', 'mutable', 'null', 'numeric', 'output', 'overlap', 'override', 'package', 'parallel', 'pool',
  'post_solve', 'pre_body', 'pre_solve', 'private', 'protected', 'public', 'pure', 'rand', 'randomize',
  'ref', 'repeat', 'replicate', 'resource', 'return', 'run_end', 'run_start', 'schedule', 'select',
  'sequence', 'set', 'share', 'soft', 'solve', 'state', 'static', 'stream', 'string', 'struct', 'super',
  'symbol', 'target', 'this', 'true', 'type', 'typedef', 'unique', 'void', 'while', 'with', 'yield',
];

module.exports = grammar({
  name: 'pss',

  word: ($) => $.identifier,

  // A keyword in the wrong place stays a keyword (an error) instead of
  // turning into an identifier, which keeps error recovery local.
  reserved: {
    global: (_) => KEYWORDS,
  },

  extras: ($) => [/\s/, $.comment],

  // src/scanner.c: the text of triple-quoted strings
  externals: ($) => [$.template_text, $._template_else_start, $._error_sentinel],

  supertypes: ($) => [$._expression, $._data_type],

  conflicts: ($) => [
    [$.type_identifier_elem, $.exec_wrapper],
    [$.action_handle_traversal_stmt, $.activity_replicate_stmt, $.member_path_elem],
    [$.action_handle_traversal_stmt, $.member_path_elem],
    [$.member_path_elem],
    [$.member_path_elem, $.type_identifier_elem],
    [$.dist_item, $.open_range_list],
    [$.generic_constraint_params, $.function_parameter_list],
    [$.component_path_elem, $.type_identifier_elem],
    [$.function_call, $.hierarchical_id],
    [$.annotation_usage],
    [$.action_handle_declaration, $._data_type, $.covergroup_type_instantiation],
    [$._data_type, $.covergroup_type_instantiation],
  ],

  rules: mergeRules(SECTIONS),
});
