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
 * Shared helpers for the PSS 3.1 Tree-sitter grammar.
 *
 * Each `bNN-*.js` file next to this one holds the rules of one section of
 * Annex B ("Formal syntax") of the PSS 3.1 LRM, in the order the annex lists
 * them. Rule names follow the annex where a rule becomes a node; choice-only
 * productions (`package_body_item`, `activity_stmt`, ...) are hidden (`_name`).
 */

/** Operator precedence, Table 11 of the LRM (higher binds tighter). */
const PREC = {
  conditional: 1, //  ?:            right
  logical_or: 2, //   ||
  logical_and: 3, //  &&
  bitwise_or: 4, //   |  (binary)
  bitwise_xor: 5, //  ^  (binary)
  bitwise_and: 6, //  &  (binary)
  equality: 7, //     == !=
  relational: 8, //   < <= > >= in
  shift: 9, //        << >>
  additive: 10, //    + -  (binary)
  multiplicative: 11, // * / %
  power: 12, //       **
  unary: 13, //       - ! ~ & | ^  (unary), cast
  postfix: 14, //     () []
};

/**
 * The '>' that closes a template or collection type argument list. Its
 * lexical precedence beats the longer '>>' and '>=' tokens wherever a close
 * is valid, so `list<array<int,2>>` closes twice (as in C++11); a comparison
 * inside the arguments must be parenthesized.
 */
const closeAngle = alias(token(prec(1, '>')), '>');

/** `rule { ',' rule }` */
const commaSep1 = (rule) => seq(rule, repeat(seq(',', rule)));

/** `[ rule { ',' rule } ]` */
const commaSep = (rule) => optional(commaSep1(rule));

/**
 * `'{' { item } '}'` as a named block node. Every declaration body gets one so
 * that the language server can treat it as a scope.
 */
const block = (item) => seq('{', repeat(item), '}');

/**
 * `'compile' 'if' '(' constant_expression ')' item [ 'else' item ]` (B.17).
 * Annex B repeats this production for each scope; all of them become one
 * `compile_if` node whose branches are `compile_if_block` nodes.
 */
const compileIf = ($, body) =>
  prec.right(
    seq(
      'compile',
      'if',
      '(',
      field('condition', $._expression),
      ')',
      field('consequence', body),
      optional(seq('else', field('alternative', body))),
    ),
  );

/**
 * Each scope's annotated item: `annotation_usage item` (B.1). The annotation
 * stays a sibling that precedes the item it applies to.
 */
const annotated = ($, item) => seq($.annotation_usage, item);

module.exports = { PREC, closeAngle, commaSep, commaSep1, block, compileIf, annotated };
