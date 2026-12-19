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
 * B.17 Conditional compilation (LRM §19)
 *
 * The per-scope `*_compile_if` productions live with the scope they belong to
 * (B.1, B.2, B.3, B.7, B.8, B.10, B.14, B.15, B.16); all of them are aliased
 * to `compile_if` with `compile_if_block` branches (see common.js).
 */

module.exports = {
  compile_has_expr: ($) => seq('compile', 'has', '(', field('path', $.static_ref_path), ')'),

  compile_assert_stmt: ($) =>
    seq(
      'compile',
      'assert',
      '(',
      field('condition', $._expression),
      optional(seq(',', field('message', $.string_literal))),
      ')',
      ';',
    ),
};
