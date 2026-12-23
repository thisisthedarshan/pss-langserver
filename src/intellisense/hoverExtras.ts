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
 * Hover for what is not a declaration: keywords (what the construct does,
 * and the LRM clause that defines it) and number literals (the value in
 * decimal, hex and binary at the literal's width).
 */

import type { Node } from '../walker/parser';
import type { BitLink, Hover } from './protocol';
import { KEYWORDS } from './keywordDocs';

/** Hover for a keyword under the cursor. */
export function keywordHover(leaf: Node): Hover | undefined {
  const word = leaf.text;
  if (leaf.type !== word || !/^[a-z_][a-z0-9_]*$/.test(word)) return undefined;
  const k = KEYWORDS[word];
  if (!k) return undefined;
  // laid out like a declaration's hover: the code, what it is, the text, then an example
  const parts = ['```pss\n' + k.syntax + '\n```', `*\`${word}\` · ${k.what}*`, k.doc];
  if (k.example) parts.push('**Example**\n```pss\n' + k.example + '\n```');
  parts.push(`*LRM ${k.lrm}*`);
  return { contents: { kind: 'markdown', value: parts.join('\n\n') }, range: { start: leaf.startIndex, end: leaf.endIndex } };
}

interface Literal {
  value: bigint;
  /** The width written in a sized literal (`8'hFF`), or the bits the value needs. */
  width: number;
  sized: boolean;
  signed: boolean;
  /** From the minus, when there is one, to the end of the number. */
  start: number;
  end: number;
  /** The number as written, and the minus (with any space after it) before it. */
  text: string;
  minus: string;
}

/** The literal a number node stands for, with a unary minus before it. */
export function literalAt(leaf: Node): Literal | undefined {
  let n: Node | null = leaf;
  if (n.type === 'based_literal' || (n.type === 'integer_number' && n.parent?.type === 'based_number')) n = n.parent;
  if (!n || (n.type !== 'integer_number' && n.type !== 'based_number')) return undefined;
  let value: bigint;
  let width = 0;
  let sized = false;
  let signed = false;
  if (n.type === 'integer_number') {
    const t = n.text.replace(/_/g, '');
    value = /^0[bB]/.test(t) ? BigInt(t) : /^0[xX]/.test(t) ? BigInt(t) : /^0[0-7]+$/.test(t) ? BigInt('0o' + t.slice(1)) : BigInt(t);
  } else {
    const size = n.childForFieldName('size');
    const lit = n.childForFieldName('value')?.text ?? '';
    const m = /^'([sS]?)([bBoOdDhH])(.*)$/.exec(lit.replace(/_/g, ''));
    if (!m) return undefined;
    signed = m[1] !== '';
    const base = m[2]!.toLowerCase();
    value = base === 'd' ? BigInt(m[3]!) : BigInt('0' + (base === 'h' ? 'x' : base) + m[3]!);
    if (size) {
      width = Number(size.text.replace(/_/g, ''));
      sized = width > 0;
    }
  }
  let start = n.startIndex;
  let minus = '';
  // `-5`: the minus belongs to a unary expression around the literal.
  const p = n.parent;
  const negative = p?.type === 'unary_expression' && p.childForFieldName('operator')?.type === '-' && p.childForFieldName('argument')?.id === n.id;
  if (negative) {
    value = -value;
    start = p!.startIndex;
    minus = p!.text.slice(0, n.startIndex - start);
  }
  if (!sized) width = bitLength(value);
  return { value, width, sized, signed, start, end: n.endIndex, text: n.text, minus };
}

/** What flipping a bit edits: the number, or with a minus the minus and the number; undefined where the bit cannot change. */
function editable(lit: Literal, size: number, bit: number): { start: number; end: number; old: string } | undefined {
  if (!lit.minus) {
    // a sized literal: only its own bits
    if (lit.sized && bit >= size) return undefined;
    return { start: lit.end - lit.text.length, end: lit.end, old: lit.text };
  }
  // a sized literal with a minus before it is left alone
  return lit.sized ? undefined : { start: lit.start, end: lit.end, old: lit.minus + lit.text };
}

/** The widest representation whose bits get links: past it the hover would carry too many. */
const MAX_LINKED_WIDTH = 128;

/** The widest number shown bit by bit. */
const MAX_SHOWN_WIDTH = 4096;

/** Bits needed: unsigned for a positive value, two's complement for a negative one. */
function bitLength(v: bigint): number {
  if (v >= 0n) return Math.max(1, v.toString(2).length);
  return (-v - 1n).toString(2).length + 1;
}

function group(digits: string, size: number): string {
  const out: string[] = [];
  for (let i = digits.length; i > 0; i -= size) out.unshift(digits.slice(Math.max(0, i - size), i));
  return out.join('_');
}

/** The representation width: a byte, word, double or quad word, then whole 16-bit steps. */
export function representationWidth(bits: number): number {
  for (const w of [8, 16, 32, 64]) if (bits <= w) return w;
  return Math.ceil(bits / 16) * 16;
}

/**
 * Hover for a number literal: decimal, hex and binary in the smallest of 8,
 * 16, 32 or 64 bits (then 80, 96, ...) that holds it. A negative value is
 * shown in two's complement; a sized literal keeps only the bits of its size.
 * With `link`, each bit that can be edited is a link that flips it.
 */
export function numberHover(leaf: Node, link?: BitLink): Hover | undefined {
  const lit = literalAt(leaf);
  if (!lit) return undefined;
  const size = lit.width; // the literal's own width, or what its value needs
  const range = { start: lit.start, end: lit.end };
  if (size > MAX_SHOWN_WIDTH) return { contents: { kind: 'markdown', value: `*A number of ${size} bits: too wide to show.*` }, range };
  const sizeMask = (1n << BigInt(size)) - 1n;
  const truncated = lit.sized && (lit.value >= 0n ? lit.value > sizeMask : -lit.value > 1n << BigInt(size - 1));
  // the bits of the literal itself, then widened to the representation (sign-extended when negative or signed)
  const own = lit.value & sizeMask;
  const negative = lit.value < 0n || (lit.signed && own >> BigInt(size - 1) === 1n);
  const width = representationWidth(size);
  const mask = (1n << BigInt(width)) - 1n;
  const bits = negative ? (own - (1n << BigInt(size))) & mask : own;
  const signedValue = own >> BigInt(size - 1) ? own - (1n << BigInt(size)) : own;
  // a literal that does not fit its size is not edited bit by bit
  const linked = link && !truncated && width <= MAX_LINKED_WIDTH ? link : undefined;
  const lines: string[] = [`### ${width}-bit representation`];
  const notes: string[] = [];
  if (lit.sized) notes.push(`${size}-bit ${lit.signed ? 'signed ' : ''}literal`);
  if (lit.value < 0n) notes.push("negative: two's complement");
  else if (lit.signed && signedValue < 0n) notes.push(`signed value ${signedValue}`);
  if (notes.length) lines.push(`*${notes.join(' · ')}*`);
  lines.push('', '| | |', '|---|---|');
  lines.push(`| **Decimal** | \`${(truncated ? (lit.value < 0n ? signedValue : own) : lit.value).toString(10)}\` |`);
  lines.push(`| **Hex** | \`0x${group(bits.toString(16).toUpperCase().padStart(width / 4, '0'), 4)}\` |`);
  const bin = bits.toString(2).padStart(width, '0');
  let links = 0;
  // the bits from index `from` (the leftmost is the top bit) for 16 or fewer, nibbles apart
  const row = (from: number, to: number): string => {
    if (!linked) return '`' + group(bin.slice(from, to), 4) + '`';
    let out = '';
    for (let i = from; i < to; i++) {
      if (i > from && (to - i) % 4 === 0) out += ' ';
      const bit = width - 1 - i;
      const edit = editable(lit, size, bit);
      if (!edit) {
        out += bin[i];
        continue;
      }
      links++;
      out += `[${bin[i]}](${linked({ ...edit, bit, width })} "Bit ${bit}: make it ${bin[i] === '1' ? 0 : 1}")`;
    }
    return out;
  };
  if (width <= 32) {
    lines.push(`| **Binary** | ${row(0, width)} |`);
  } else {
    lines.push('', '**Binary**, 16 bits a row:', '', '| | |', '|---|---|');
    const w = String(width - 1).length;
    for (let i = 0; i < bin.length; i += 16) {
      const hi = width - 1 - i;
      lines.push(`| \`[${String(hi).padStart(w)}:${String(hi - 15).padStart(w)}]\` | ${row(i, i + 16)} |`);
    }
  }
  if (links) lines.push('', '*Click a bit to flip it.*');
  if (truncated) lines.push('', `⚠ ${lit.value} does not fit in ${size} bits; only its low ${size} bits are kept.`);
  return { contents: { kind: 'markdown', value: lines.join('\n') }, range: { start: lit.start, end: lit.end }, ...(links ? { links: true as const } : {}) };
}
