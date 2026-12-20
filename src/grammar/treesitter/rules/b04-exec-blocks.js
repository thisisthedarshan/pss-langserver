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
 * B.4 Exec blocks (LRM §20.1, §20.5)
 */

const { block } = require('./common');

module.exports = {
  _exec_block_stmt: ($) => choice($._exec_block_only, $.exec_wrapper),

  // The Annex B exec blocks; `exec_wrapper` (not Annex B, rules/x02-exec-wrapper.js) encloses some of them.
  _exec_block_only: ($) => choice($.exec_block, $.target_code_exec_block, $.target_file_exec_block),

  exec_block: ($) => seq('exec', field('kind', $.exec_kind), field('body', $.procedural_block)),

  // Body of exec blocks and functions: '{' { procedural_stmt } '}'
  procedural_block: ($) => block($._procedural_stmt),

  exec_kind: (_) =>
    choice(
      'pre_solve',
      'post_solve',
      'pre_body',
      'body',
      'header',
      'declaration',
      'run_start',
      'run_end',
      'init_down',
      'init_up',
    ),

  exec_super_stmt: (_) => seq('super', ';'),

  target_code_exec_block: ($) =>
    seq(
      'exec',
      field('kind', $.exec_kind),
      field('language', $.identifier),
      '=',
      optional(seq(field('tag', $.exec_block_tag), ':')),
      field('code', $.string_literal),
      ';',
    ),

  target_file_exec_block: ($) =>
    seq(
      'exec',
      'file',
      field('filename', $.string_literal),
      '=',
      optional(seq(field('tag', $.exec_block_tag), ':')),
      field('code', $.string_literal),
      ';',
    ),

  exec_block_tag: ($) =>
    seq(field('type', $.type_identifier), optional(field('value', $.struct_literal))),
};
