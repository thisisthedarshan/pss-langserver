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
 * Pure helpers over expression nodes: constant folding and the small
 * condition trees kept for `compile if`.
 */

import type { Node } from './parser';
import type { CExpr } from './summary';

export type ConstVal = bigint | number | string | boolean;

const MAX_DEPTH = 64;

/** Parses an `integer_number` (`12`, `0x1F`, `0b101`, `017`, with `_`). */
export function parseInteger(raw: string): bigint | undefined {
  const s = raw.replace(/_/g, '');
  try {
    if (/^0[bB]/.test(s)) return BigInt('0b' + s.slice(2));
    if (/^0[xX]/.test(s)) return BigInt('0x' + s.slice(2));
    if (/^0[0-7]+$/.test(s)) return BigInt('0o' + s.slice(1));
    if (/^[0-9]+$/.test(s)) return BigInt(s);
  } catch {
    /* fall through */
  }
  return undefined;
}

/** Parses a based literal (`'hFF`, `'sd12`, `'b1010`), ignoring the width. */
export function parseBased(raw: string): bigint | undefined {
  const m = /^'[sS]?([bBoOdDhH])(.*)$/.exec(raw.replace(/_/g, ''));
  if (!m) return undefined;
  const prefix = { b: '0b', o: '0o', d: '', h: '0x' }[m[1]!.toLowerCase() as 'b' | 'o' | 'd' | 'h'];
  try {
    return BigInt(prefix + m[2]);
  } catch {
    return undefined;
  }
}

/** The text of a quoted string literal without quotes, escapes decoded. */
export function unquote(raw: string): string {
  if (raw.startsWith('"""')) return raw.slice(3, raw.length - 3);
  return raw.slice(1, -1).replace(/\\([0-7]{3}|.)/g, (_, e: string) => {
    if (e.length === 3) return String.fromCharCode(parseInt(e, 8));
    const map: Record<string, string> = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', f: '\f', v: '\v' };
    return map[e] ?? e;
  });
}

function num(v: ConstVal): bigint | number | undefined {
  if (typeof v === 'bigint' || typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1n : 0n;
  return undefined;
}

/** Results over this many bits are not computed: no width, size or address needs them, and nested powers would not end. */
const MAX_BITS = 1 << 18;
/** The size of a value, in bits, up to three too many. */
const bits = (v: bigint): number => v.toString(16).length * 4;

function arith(op: string, a: bigint | number, b: bigint | number): ConstVal | undefined {
  if (typeof a === 'bigint' && typeof b === 'bigint') {
    switch (op) {
      case '+': return a + b;
      case '-': return a - b;
      case '*': return bits(a) + bits(b) > MAX_BITS ? undefined : a * b;
      case '/': return b === 0n ? undefined : a / b;
      case '%': return b === 0n ? undefined : a % b;
      case '**': return b < 0n || b > 4096n || bits(a) * Number(b) > MAX_BITS ? undefined : a ** b;
      case '<<': return b < 0n || b > 4096n || bits(a) > MAX_BITS ? undefined : a << b;
      case '>>': return b < 0n ? undefined : a >> b;
      case '&': return a & b;
      case '|': return a | b;
      case '^': return a ^ b;
    }
  }
  const x = Number(a);
  const y = Number(b);
  switch (op) {
    case '+': return x + y;
    case '-': return x - y;
    case '*': return x * y;
    case '/': return y === 0 ? undefined : x / y;
    case '**': return x ** y;
  }
  switch (op) {
    case '==': return x === y;
    case '!=': return x !== y;
    case '<': return x < y;
    case '<=': return x <= y;
    case '>': return x > y;
    case '>=': return x >= y;
  }
  return undefined;
}

function truthy(v: ConstVal): boolean {
  return typeof v === 'string' ? v.length > 0 : Boolean(v) && v !== 0n;
}

/** The value of an expression made only of literals, or undefined. */
export function foldConst(n: Node | null, text: string, depth = 0): ConstVal | undefined {
  if (!n || depth > MAX_DEPTH || n.hasError) return undefined;
  const raw = () => text.slice(n.startIndex, n.endIndex);
  switch (n.type) {
    case 'integer_number':
      return parseInteger(raw());
    case 'based_number': {
      const v = n.childForFieldName('value');
      return v ? parseBased(text.slice(v.startIndex, v.endIndex)) : undefined;
    }
    case 'floating_point_number': {
      const v = Number(raw().replace(/_/g, ''));
      return Number.isFinite(v) ? v : undefined;
    }
    case 'bool_literal':
      return raw() === 'true';
    case 'string_literal': {
      const s = n.namedChild(0);
      if (!s || s.type !== 'quoted_string') return undefined;
      return unquote(text.slice(s.startIndex, s.endIndex));
    }
    case 'paren_expression':
      return foldConst(n.namedChild(0), text, depth + 1);
    case 'unary_expression': {
      const op = n.childForFieldName('operator')?.type;
      const a = foldConst(n.childForFieldName('argument'), text, depth + 1);
      if (a === undefined) return undefined;
      if (op === '!') return !truthy(a);
      const x = num(a);
      if (x === undefined) return undefined;
      if (op === '-') return -x;
      if (op === '+') return x;
      if (op === '~' && typeof x === 'bigint') return ~x;
      return undefined;
    }
    case 'binary_expression': {
      const op = n.childForFieldName('operator')?.type ?? '';
      const a = foldConst(n.childForFieldName('left'), text, depth + 1);
      if (a === undefined) return undefined;
      if (op === '&&' || op === '||') {
        if (op === '&&' && !truthy(a)) return false;
        if (op === '||' && truthy(a)) return true;
        const b = foldConst(n.childForFieldName('right'), text, depth + 1);
        return b === undefined ? undefined : truthy(b);
      }
      const b = foldConst(n.childForFieldName('right'), text, depth + 1);
      if (b === undefined) return undefined;
      if (typeof a === 'string' && typeof b === 'string') {
        if (op === '==') return a === b;
        if (op === '!=') return a !== b;
        if (op === '+') return a + b;
        return undefined;
      }
      const x = num(a);
      const y = num(b);
      if (x === undefined || y === undefined) return undefined;
      const r = arith(op, x, y);
      if (r !== undefined) return r;
      if (typeof x === 'bigint' && typeof y === 'bigint') {
        switch (op) {
          case '==': return x === y;
          case '!=': return x !== y;
          case '<': return x < y;
          case '<=': return x <= y;
          case '>': return x > y;
          case '>=': return x >= y;
        }
      }
      return undefined;
    }
    case 'conditional_expression': {
      const c = foldConst(n.childForFieldName('condition'), text, depth + 1);
      if (c === undefined) return undefined;
      return foldConst(n.childForFieldName(truthy(c) ? 'consequence' : 'alternative'), text, depth + 1);
    }
  }
  return undefined;
}

/** A `compile if` condition as a small tree: literals, names, `compile has`, operators. */
export function conditionTree(n: Node | null, text: string, depth = 0): CExpr {
  if (!n) return { op: 'unknown', text: '' };
  const raw = text.slice(n.startIndex, n.endIndex);
  if (depth > MAX_DEPTH || n.hasError) return { op: 'unknown', text: raw };
  const c = foldConst(n, text);
  if (c !== undefined) return { op: 'lit', v: c };
  switch (n.type) {
    case 'paren_expression':
      return conditionTree(n.namedChild(0), text, depth + 1);
    case 'ref_path':
      return { op: 'ref', path: raw.replace(/\s+/g, '') };
    case 'compile_has_expr': {
      const p = n.childForFieldName('path');
      return { op: 'has', path: p ? text.slice(p.startIndex, p.endIndex).replace(/\s+/g, '') : '' };
    }
    case 'unary_expression':
      return { op: n.childForFieldName('operator')?.type ?? '?', args: [conditionTree(n.childForFieldName('argument'), text, depth + 1)] };
    case 'binary_expression':
      return {
        op: n.childForFieldName('operator')?.type ?? '?',
        args: [conditionTree(n.childForFieldName('left'), text, depth + 1), conditionTree(n.childForFieldName('right'), text, depth + 1)],
      };
    case 'conditional_expression':
      return {
        op: '?:',
        args: ['condition', 'consequence', 'alternative'].map((f) => conditionTree(n.childForFieldName(f), text, depth + 1)),
      };
  }
  return { op: 'unknown', text: raw };
}
