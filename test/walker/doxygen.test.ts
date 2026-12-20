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

/*
 * Tests of the doxygen reader (src/walker/doxygen.ts), one rule each: the
 * Doxygen manual's, and the doc-comment rules of the vscode-pss highlighter
 * (brief, parameter hints), so hover agrees with what the editor shows.
 */

import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { decl, summarizeText } from './helpers';
import { docOf, parseDocComment, splitRange, summaryLine, type DocComment } from '../../src/walker/doxygen';

const BASE = 1000;
/** Parses `text` as if it started at offset BASE, and checks every recorded name against the text. */
function parse(text: string): DocComment {
  const d = parseDocComment(text, BASE);
  const at = (a: number, b: number) => text.slice(a - BASE, b - BASE);
  for (const p of [...d.params, ...d.tparams]) {
    assert.equal(at(p.nameStart, p.nameEnd), p.name, `name of ${p.name}`);
    for (const h of [p.default, p.range, p.min, p.max]) if (h) assert.equal(at(h.start, h.end), h.text, `hint of ${p.name}`);
    assert.ok(p.start <= p.nameStart && p.end >= p.nameEnd);
  }
  for (const r of d.refs) assert.equal(at(r.start, r.end), r.name, `ref ${r.kind} ${r.name}`);
  for (let i = 1; i < d.refs.length; i++) assert.ok(d.refs[i - 1]!.start < d.refs[i]!.start, 'refs by position');
  return d;
}

// ------------------------------------------------------------ comment forms

test('doc forms: /** and /*! blocks, /// and //! lines, the < member forms', () => {
  for (const t of ['/** Doc. */', '/*! Doc. */', '/// Doc.', '//! Doc.', '/**< Doc. */', '/*!< Doc. */', '///< Doc.', '//!< Doc.']) {
    const d = parse(t);
    assert.equal(d.isDoc, true, t);
    assert.equal(d.brief, 'Doc.', t);
  }
});

test('plain forms: /* */, //, /**/, ////, and /*** with text after the stars', () => {
  for (const t of ['/* Plain. */', '// Plain.', '//// Plain.', '/*** Plain. ***/', '/*!* Plain. */']) {
    const d = parse(t);
    assert.equal(d.isDoc, false, t);
    assert.equal(d.brief, '', t);
    assert.equal(d.details, 'Plain.', t);
  }
  assert.equal(parse('/**/').isDoc, false);
});

test('a banner block (/***** alone on its line) is a doc comment', () => {
  const d = parse('/*****************\n * Banner brief. More.\n *****************/');
  assert.equal(d.isDoc, true);
  assert.equal(d.brief, 'Banner brief.');
  assert.equal(d.details, 'More.');
});

test('plain comments keep their text and read no commands', () => {
  const d = parse('// first line @param x not a command\n//   indented second');
  assert.equal(d.isDoc, false);
  assert.deepEqual(d.params, []);
  assert.equal(d.details, 'first line @param x not a command\n  indented second');
});

test('a run mixing plain and doc comments keeps only the doc comments', () => {
  const d = parse('// ---- section banner ----\n/// Brief of the next one.');
  assert.equal(d.isDoc, true);
  assert.equal(d.brief, 'Brief of the next one.');
  assert.equal(d.details, '');
});

test('separate doc blocks are separate paragraphs', () => {
  const d = parse('/** First block. */\n/** Second block. */');
  assert.equal(d.brief, 'First block.');
  assert.equal(d.details, 'Second block.');
});

test('CRLF and lone CR line ends', () => {
  const d = parse('/**\r\n * Brief.\r\n * @param x the x\r\n */');
  assert.equal(d.brief, 'Brief.');
  assert.equal(d.params[0]!.description, 'the x');
  assert.equal(parse('/// One.\r/// Two.').details, 'Two.');
});

// ------------------------------------------------------------ brief

test('autobrief: the first sentence, ending at . ! or ? followed by white space', () => {
  assert.equal(parse('/** Brief one. Rest. */').brief, 'Brief one.');
  assert.equal(parse('/** Is it? Rest. */').brief, 'Is it?');
  assert.equal(parse('/** Stop! Rest. */').brief, 'Stop!');
  assert.equal(parse('/** Version 1.5 is out. Rest. */').brief, 'Version 1.5 is out.');
  assert.equal(parse('/** Uses a.b.c internally. Rest. */').brief, 'Uses a.b.c internally.');
});

test('autobrief: \\. and .\\  do not end the brief (Doxygen manual)', () => {
  assert.equal(parse('/** Uses e.g.\\ a list. Rest. */').brief, 'Uses e.g.\\ a list.');
  assert.equal(parse('/** Ends at 3\\. not here. Rest. */').brief, 'Ends at 3\\. not here.');
});

test('autobrief without a period runs to the end of the paragraph, over lines', () => {
  const d = parse('/** brief without period\n * continues\n *\n * Details. */');
  assert.equal(d.brief, 'brief without period continues');
  assert.equal(d.details, 'Details.');
});

test('autobrief ends at a command, a list, a heading, a quote or a fence', () => {
  assert.equal(parse('/** Brief text @param x y */').brief, 'Brief text');
  assert.equal(parse('/** Brief text\n * - item */').brief, 'Brief text');
  assert.equal(parse('/** Brief text\n * # Heading */').brief, 'Brief text');
  assert.equal(parse('/** Brief text\n * > quote */').brief, 'Brief text');
  const d = parse('/** Brief text\n * ```\n * code\n * ``` */');
  assert.equal(d.brief, 'Brief text');
  assert.equal(d.details, '```pss\ncode\n```');
});

test('no autobrief when the comment starts with a command or code', () => {
  assert.equal(parse('/**\n * @param x y\n *\n * Some text.\n */').brief, '');
  assert.equal(parse('/** @code\n * do a;\n * @endcode\n * Text. */').brief, '');
});

test('@brief and \\short: an explicit brief spans its paragraph; free text is details', () => {
  const d = parse('/**\n * Text before.\n * @brief Explicit brief\n *        over two lines. Still brief.\n *\n * Details.\n */');
  assert.equal(d.brief, 'Explicit brief over two lines. Still brief.');
  assert.equal(d.details, 'Text before.\n\nDetails.');
  assert.equal(parse('/** \\short Short one */').brief, 'Short one');
});

test('@details starts the details', () => {
  const d = parse('/** Brief. @details The details. */');
  assert.equal(d.brief, 'Brief.');
  assert.equal(d.details, 'The details.');
});

test('summaryLine: the brief, else the first sentence of the details', () => {
  assert.equal(summaryLine(parse('/** A brief. More. */')), 'A brief.');
  assert.equal(summaryLine(parse('// plain first. second.')), 'plain first.');
});

// ------------------------------------------------------------ parameters

test('@param directions: [in], [out], [in,out], [out,in], [in out], [inout]', () => {
  const d = parse(`/**
 * @param[in] a A
 * @param[out] b B
 * @param[in,out] c C
 * @param[out,in] e E
 * @param[in out] f F
 * @param[inout] g G
 * @param h H
 */`);
  assert.deepEqual(d.params.map((p) => [p.name, p.direction, p.description]), [
    ['a', 'in', 'A'], ['b', 'out', 'B'], ['c', 'inout', 'C'], ['e', 'inout', 'E'], ['f', 'inout', 'F'], ['g', 'inout', 'G'], ['h', undefined, 'H'],
  ]);
});

test('@param x,y,z: several names share one description (Doxygen manual)', () => {
  const d = parse('/** @param[in] x,y,z the coordinates */');
  assert.deepEqual(d.params.map((p) => [p.name, p.direction, p.description]), [['x', 'in', 'the coordinates'], ['y', 'in', 'the coordinates'], ['z', 'in', 'the coordinates']]);
  // a comma followed by a space is text, not another name
  assert.deepEqual(parse('/** @param x, the value */').params.map((p) => [p.name, p.description]), [['x', ', the value']]);
});

test('a parameter description continues until a blank line or the next section command', () => {
  const d = parse('/**\n * @param x first line\n *   second line\n * @note A note.\n * @param y why\n *\n * Free text.\n */');
  assert.equal(d.params[0]!.description, 'first line\nsecond line');
  assert.equal(d.sections[0]!.text, 'A note.');
  assert.equal(d.params[1]!.description, 'why');
  assert.equal(d.details, 'Free text.');
});

test('a section command in the middle of a line starts its paragraph there', () => {
  const d = parse('/** Brief. @param a the a @param b the b @return the sum */');
  assert.deepEqual(d.params.map((p) => [p.name, p.description]), [['a', 'the a'], ['b', 'the b']]);
  assert.equal(d.returns, 'the sum');
});

test('@tparam', () => {
  const d = parse('/** @tparam T the element type\n * @tparam N the size */');
  assert.deepEqual(d.tparams.map((p) => [p.name, p.description]), [['T', 'the element type'], ['N', 'the size']]);
});

test('escaped PSS identifiers as parameter names', () => {
  assert.equal(parse('/** @param \\my-name+ odd */').params[0]!.name, '\\my-name+');
});

// ------------------------------------------------------------ parameter hints (vscode-pss)

test('hints on the @param line, in any order', () => {
  const d = parse('/** @param width bus width @default 32 @range 8..64 */');
  const p = d.params[0]!;
  assert.equal(p.description, 'bus width');
  assert.equal(p.default!.text, '32');
  assert.deepEqual([p.range!.text, p.range!.lo, p.range!.hi], ['8..64', '8', '64']);
});

test('hints on the lines after the @param, in any order, until a blank line or a section command', () => {
  const d = parse(`/**
 * @param depth FIFO depth
 *   @max 16 @min 1
 *   @default 4
 * @param mode the mode
 * @default READ
 * @return nothing
 * @default 3 after return stays plain
 */`);
  const [depth, mode] = d.params;
  assert.deepEqual([depth!.min!.text, depth!.max!.text, depth!.default!.text, depth!.description], ['1', '16', '4', 'FIFO depth']);
  assert.equal(mode!.default!.text, 'READ');
  assert.equal(d.returns, 'nothing\n@default 3 after return stays plain');
});

test('hints outside a @param paragraph describe the declaration itself', () => {
  const d = parse('/** Burst length. @range 1..16 @default 4\n * @min 1 @max 16 */');
  assert.equal(d.brief, 'Burst length.');
  assert.deepEqual([d.hints?.range?.lo, d.hints?.range?.hi, d.hints?.default?.text, d.hints?.min?.text, d.hints?.max?.text], ['1', '16', '4', '1', '16']);
  assert.equal(d.params.length, 0);
  // After a blank line the @param paragraph is over: the hint is the declaration's, not the parameter's.
  const e = parse('/** @param x y\n *\n * @default 3 after a blank line */');
  assert.equal(e.params[0]!.default, undefined);
  assert.equal(e.hints?.default?.text, '3');
  assert.equal(e.details, 'after a blank line');
  // Without a value it stays text.
  assert.equal(parse('/** @range is unknown */').hints, undefined);
});

test('hint values: numbers, sized literals, names, paths, strings, lists', () => {
  const v = (s: string) => parse(`/** @param p x @default ${s} */`).params[0]!.default!.text;
  assert.equal(v("4'hF"), "4'hF");
  assert.equal(v('-3'), '-3');
  assert.equal(v('0x1F'), '0x1F');
  assert.equal(v('READ'), 'READ');
  assert.equal(v('pkg::mode_e::READ'), 'pkg::mode_e::READ');
  assert.equal(v('"a b"'), '"a b"');
  assert.equal(v('{1, 2}'), '{1, 2}');
  assert.equal(v('1.5'), '1.5');
});

test('text after a hint value continues the description', () => {
  const d = parse('/** @param len number of bytes @default 64 (a page) */');
  assert.equal(d.params[0]!.default!.text, '64');
  assert.equal(d.params[0]!.description, 'number of bytes\n(a page)');
});

test('range forms (vscode-pss README): 1-20, 1..20, [1..20], 1:20, 1 to 20, [1, 20], (0, 8)', () => {
  const r = (s: string) => {
    const p = parse(`/** @param p x @range ${s} */`).params[0]!;
    return [p.range!.text, p.range!.lo, p.range!.hi, p.range!.loOpen ?? false, p.range!.hiOpen ?? false];
  };
  assert.deepEqual(r('1-20'), ['1-20', '1', '20', false, false]);
  assert.deepEqual(r('1..20'), ['1..20', '1', '20', false, false]);
  assert.deepEqual(r('[1..20]'), ['[1..20]', '1', '20', false, false]);
  assert.deepEqual(r('1:20'), ['1:20', '1', '20', false, false]);
  assert.deepEqual(r('1 to 20'), ['1 to 20', '1', '20', false, false]);
  assert.deepEqual(r('[1, 20]'), ['[1, 20]', '1', '20', false, false]);
  assert.deepEqual(r('(0, 8)'), ['(0, 8)', '0', '8', true, true]);
  assert.deepEqual(r('[0..8)'), ['[0..8)', '0', '8', false, true]);
  assert.deepEqual(r("4'h0-4'hF"), ["4'h0-4'hF", "4'h0", "4'hF", false, false]);
  assert.deepEqual(r('-5..5'), ['-5..5', '-5', '5', false, false]);
  assert.deepEqual(r('-5-5'), ['-5-5', '-5', '5', false, false]);
  assert.deepEqual(r('1.5..2.5'), ['1.5..2.5', '1.5', '2.5', false, false]);
  assert.deepEqual(r('LOW..HIGH'), ['LOW..HIGH', 'LOW', 'HIGH', false, false]);
  assert.deepEqual(r('8'), ['8', undefined, undefined, false, false]);
});

test('splitRange alone', () => {
  assert.deepEqual(splitRange('[ 1 .. 4 ]'), { lo: '1', hi: '4' });
  assert.deepEqual(splitRange('junk'), {});
});

test('hints for several names apply to each', () => {
  const d = parse('/** @param x,y coordinate @range 0..99 */');
  assert.deepEqual(d.params.map((p) => p.range?.text), ['0..99', '0..99']);
});

test('the highlighter fixture: every hint where its README says', () => {
  const d = parse(`/**
 * Brief.
 * @param my_var this is the variable input for xyz
 * @default 1
 * @range 1-20
 * \\param depth FIFO depth
 *   @max 16 @min 1
 *   @default 4
 * @param r @range [0..7] @default 0
 * @return nothing
 * @default 3 after return stays plain
 */`);
  assert.deepEqual(d.params.map((p) => [p.name, p.description, p.default?.text, p.range?.text, p.min?.text, p.max?.text]), [
    ['my_var', 'this is the variable input for xyz', '1', '1-20', undefined, undefined],
    ['depth', 'FIFO depth', '4', undefined, '1', '16'],
    ['r', '', '0', '[0..7]', undefined, undefined],
  ]);
});

// ------------------------------------------------------------ other sections

test('@return, @returns, @result; several join as paragraphs', () => {
  assert.equal(parse('/** @return a */').returns, 'a');
  assert.equal(parse('/** @returns b */').returns, 'b');
  assert.equal(parse('/** \\result c */').returns, 'c');
  assert.equal(parse('/** @return a\n * @return b */').returns, 'a\n\nb');
});

test('@retval value description', () => {
  const d = parse('/** @retval 0 success\n * @retval -1 failure, see the log */');
  assert.deepEqual(d.retvals.map((r) => [r.value, r.description]), [['0', 'success'], ['-1', 'failure, see the log']]);
});

test('@throw/@throws/@exception: the name is the title', () => {
  const d = parse('/** @throws bad_arg when x < 0 */');
  assert.deepEqual(d.sections.map((s) => [s.tag, s.title, s.text]), [['throws', 'bad_arg', 'when x < 0']]);
});

test('paragraph sections in order, with normalized tags', () => {
  const d = parse(`/**
 * @note n1
 * @warning w1
 * @remarks r1
 * @pre p1
 * @post p2
 * @invariant i1
 * @since 3.1
 * @version 2
 * @authors me
 * @date today
 * @copyright c
 * @todo t
 * @bug b
 * @test x
 * @attention a
 * @important imp
 */`);
  assert.deepEqual(d.sections.map((s) => [s.tag, s.text]), [
    ['note', 'n1'], ['warning', 'w1'], ['remark', 'r1'], ['pre', 'p1'], ['post', 'p2'], ['invariant', 'i1'], ['since', '3.1'],
    ['version', '2'], ['author', 'me'], ['date', 'today'], ['copyright', 'c'], ['todo', 't'], ['bug', 'b'], ['test', 'x'],
    ['attention', 'a'], ['important', 'imp'],
  ]);
});

test('@par: a title to the end of the line, then its paragraph', () => {
  const d = parse('/**\n * @par Timing notes\n * Takes two cycles.\n */');
  assert.deepEqual(d.sections.map((s) => [s.tag, s.title, s.text]), [['par', 'Timing notes', 'Takes two cycles.']]);
});

test('@deprecated with and without text', () => {
  assert.equal(parse('/** @deprecated use crc2() instead */').deprecated, 'use crc2() instead');
  assert.equal(parse('/** Brief. @deprecated */').deprecated, '');
  assert.equal(parse('/** Brief. */').deprecated, undefined);
});

test('@see and @sa: each name is a ref with its position; words and URLs are not', () => {
  const d = parse('/** @see crc_c, pkg::helper() and a_t.field\n * @sa https://example.com other */');
  assert.deepEqual(d.refs.map((r) => [r.kind, r.name]), [['see', 'crc_c'], ['see', 'pkg::helper'], ['see', 'a_t.field'], ['see', 'other']]);
  assert.deepEqual(d.sections.map((s) => s.tag), ['see', 'see']);
});

// ------------------------------------------------------------ inline commands

test('inline formatting: @b, @e, @em, @a, @c, @p; punctuation stays outside', () => {
  const d = parse('/** Call @b only, @e never, @em maybe, @a x, @c code and @p len. */');
  assert.equal(d.brief, 'Call **only**, *never*, *maybe*, *x*, `code` and `len`.');
  assert.deepEqual(d.refs.map((r) => [r.kind, r.name]), [['a', 'x'], ['p', 'len']]);
});

test('@ref with and without text, @link ... @endlink, @copydoc family', () => {
  const d = parse('/** See @ref crc_c "the CRC" and @ref helper(). Use @link pkg::a_t the action@endlink. @copydoc base_t @copybrief b2 @copydetails b3 */');
  assert.equal(d.brief, 'See the CRC and `helper`.');
  assert.match(d.details, /^Use the action\./);
  assert.deepEqual(d.refs.map((r) => [r.kind, r.name]), [['ref', 'crc_c'], ['ref', 'helper'], ['link', 'pkg::a_t'], ['copydoc', 'base_t'], ['copybrief', 'b2'], ['copydetails', 'b3']]);
});

test('@n, formulas, @li and -# list items', () => {
  const d = parse('/**\n * Brief.\n *\n * One @n two \\f$ x^2 \\f$.\n * @li first\n * -# numbered\n */');
  assert.equal(d.details, 'One   \n two `x^2`.\n- first\n1. numbered');
});

test('an @ or \\ inside a word is text; escapes pass through as Markdown escapes', () => {
  const d = parse('/** Mail a@b.com, path c:\\dir. Escapes \\@param, \\\\ and \\. stay. */');
  assert.deepEqual(d.params, []);
  assert.equal(d.brief, 'Mail a@b.com, path c:\\dir.');
  assert.equal(d.details, 'Escapes \\@param, \\\\ and \\. stay.');
});

test('unknown commands stay in the text', () => {
  assert.equal(parse('/** Brief @frobnicate x. */').brief, 'Brief @frobnicate x.');
});

test('meta commands are left out and listed as tags', () => {
  const d = parse('/** Brief. @ingroup drivers dma\n * @anchor here @hideinitializer Text. */');
  assert.deepEqual(d.tags.map((t) => [t.tag, t.text]), [['ingroup', 'drivers dma'], ['anchor', 'here'], ['hideinitializer', '']]);
  assert.equal(d.details, 'Text.');
});

// ------------------------------------------------------------ verbatim blocks

test('@code{.lang} ... @endcode keeps text verbatim; commands inside are not read', () => {
  const d = parse('/**\n * Brief.\n * @code{.c}\n *   int f(void); // @param x not read\n * @endcode\n */');
  assert.deepEqual(d.params, []);
  assert.equal(d.details, '```c\nint f(void); // @param x not read\n```');
});

test('@code without a language is PSS; @verbatim has none; one-line forms', () => {
  assert.equal(parse('/** Brief.\n * @code do a; @endcode */').details, '```pss\ndo a;\n```');
  assert.equal(parse('/** Brief.\n * @verbatim raw *text* @endverbatim */').details, '```\nraw *text*\n```');
});

test('Markdown fences with ``` and ~~~, with and without a language; commands inside are not read', () => {
  const d = parse('/**\n * Brief.\n *\n * ```\n * @param x no\n * ```\n * ~~~{.c}\n * int main(void);\n * ~~~\n */');
  assert.deepEqual(d.params, []);
  assert.equal(d.details, '```pss\n@param x no\n```\n\n```c\nint main(void);\n```');
});

test('an unclosed fence or @code ends with the comment', () => {
  assert.equal(parse('/** Brief.\n * ```pss\n * action x {\n */').details, '```pss\naction x {\n```');
  assert.equal(parse('/** @code\n * struct s {\n */').details, '```pss\nstruct s {\n```');
});

test('\\f[ ... \\f] display formulas are verbatim', () => {
  assert.equal(parse('/** Brief.\n * \\f[\n * a + b\n * \\f]\n */').details, '```math\na + b\n```');
});

test('@internal (to @endinternal or the end) and @cond ... @endcond are left out', () => {
  assert.equal(parse('/** Brief.\n * Shown. @internal hidden\n * still hidden @endinternal shown again\n */').details, 'Shown.\nshown again');
  assert.equal(parse('/** Brief.\n * Shown.\n * @internal\n * hidden to the end\n */').details, 'Shown.');
  assert.equal(parse('/** Brief.\n * A @cond secret B @endcond C\n */').details, 'A\nC');
});

// ------------------------------------------------------------ structural commands

test('@file marks a file comment; @fn and friends name another entity', () => {
  const f = parse('/** @file\n * @brief The DMA package. */');
  assert.equal(f.file, true);
  assert.equal(f.brief, 'The DMA package.');
  const g = parse('/** @fn void f(int x)\n * Does f. */');
  assert.deepEqual([g.about!.tag, g.about!.text], ['fn', 'void f(int x)']);
});

// ------------------------------------------------------------ offsets

test('offsets are UTF-16 and exact with wide characters before a name', () => {
  const text = '/** Größe 😀 ok. @param x the x @default 3 @see helper */';
  const d = parse(text);
  assert.equal(text.slice(d.params[0]!.nameStart - BASE, d.params[0]!.nameEnd - BASE), 'x');
  assert.equal(d.refs[0]!.name, 'helper');
});

// ------------------------------------------------------------ through the walker

test('the doc of a declaration, through the PSS walker', async () => {
  const text = `package p {
  /// Adds two numbers.
  /// @param a first @default 1
  function int add(int a, int b);
}`;
  const { s } = await summarizeText(text);
  const d = docOf(s, text, decl(s, 'add'))!;
  assert.equal(d.brief, 'Adds two numbers.');
  assert.equal(text.slice(d.params[0]!.nameStart, d.params[0]!.nameEnd), 'a');
  assert.equal(d.params[0]!.default!.text, '1');
  assert.equal(docOf(s, text, decl(s, 'b')), undefined);
});

test('never throws on any prefix of a rich comment', () => {
  const text = `/**
 * Brief. @param[in,out] a,b x @default 1 @range [0..7]
 * @code{.c} int f(); @endcode \\f$ x \\f$ @ref y "z" @link q t @endlink
 * \`\`\`
 * fenced
 * @internal x @cond y @endcond
 */`;
  for (let i = 0; i <= text.length; i++) parse(text.slice(0, i));
});
