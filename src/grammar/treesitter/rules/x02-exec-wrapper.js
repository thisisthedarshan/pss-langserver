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
 * Exec blocks wrapped by a tool's tag.
 *
 * Not part of PSS. Some PSS tools let exec blocks be protected (encrypted)
 * by enclosing them in a tag: `_code_shadow { exec body { ... } }`. This
 * accepts up to two names followed by braces around exec blocks, one level
 * deep, wherever exec blocks may appear; the blocks inside are the
 * enclosing type's own. The language server notes the wrapper as a tool
 * extension.
 */

module.exports = {
  exec_wrapper: ($) =>
    seq(
      optional(seq(field('tag', $.identifier), optional(field('tag', $.identifier)))),
      '{',
      repeat(field('item', $._exec_block_only)),
      '}',
    ),
};
