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
 * The types of PSS values (LRM clause 7), how one converts into another
 * (7.12, 8.7.2), and the built-in methods of strings (7.6.3) and collections
 * (7.9). A type the server cannot work out is `unknown`, and nothing is ever
 * reported about it.
 */

import { sameSym, type DeclSym } from './projectIndex';

export type Ty =
  /** `int` and `bit`: `bits` is undefined where the width is not a constant. */
  | { k: 'int'; bits: number | undefined; signed: boolean }
  | { k: 'bool' }
  | { k: 'string' }
  | { k: 'chandle' }
  | { k: 'float'; bits: 32 | 64 }
  | { k: 'void' }
  | { k: 'enum'; decl: DeclSym }
  /** A struct, buffer, stream, state, resource, component, action, monitor or covergroup type. */
  | { k: 'user'; decl: DeclSym }
  | { k: 'collection'; kind: 'array' | 'list' | 'map' | 'set'; elem: Ty; key?: Ty; size?: number }
  | { k: 'ref'; target: Ty }
  | { k: 'null' }
  /** An aggregate literal read without a context type (8.4.2). */
  | { k: 'aggregate' }
  | { k: 'unknown' };

export const UNKNOWN: Ty = { k: 'unknown' };
export const BOOL: Ty = { k: 'bool' };
export const STRING: Ty = { k: 'string' };
export const VOID: Ty = { k: 'void' };
export const INT: Ty = { k: 'int', bits: 32, signed: true };
export const BIT: Ty = { k: 'int', bits: 1, signed: false };

export function isNumeric(t: Ty): boolean {
  return t.k === 'int' || t.k === 'float';
}

/** A reference to the type itself, or the type: what members and methods are looked up on. */
export function deref(t: Ty): Ty {
  return t.k === 'ref' ? t.target : t;
}

/** The type as the user writes it, with names from `name`. */
export function typeName(t: Ty, name: (d: DeclSym) => string): string {
  switch (t.k) {
    case 'int':
      if (t.signed) return t.bits === 32 ? 'int' : `int[${t.bits ?? '?'}]`;
      return t.bits === 1 ? 'bit' : `bit[${t.bits ?? '?'}]`;
    case 'float':
      return `float${t.bits}`;
    case 'enum':
    case 'user':
      return name(t.decl);
    case 'collection':
      if (t.kind === 'map') return `map<${typeName(t.key ?? UNKNOWN, name)}, ${typeName(t.elem, name)}>`;
      if (t.kind === 'array') return `array<${typeName(t.elem, name)}, ${t.size ?? '?'}>`;
      return `${t.kind}<${typeName(t.elem, name)}>`;
    case 'ref':
      return `ref ${typeName(t.target, name)}`;
    case 'null':
      return 'null';
    case 'aggregate':
      return 'an aggregate literal';
    case 'unknown':
      return '?';
    default:
      return t.k;
  }
}

export function sameType(a: Ty, b: Ty): boolean {
  if (a.k !== b.k) return false;
  switch (a.k) {
    case 'int':
      return b.k === 'int' && a.bits === b.bits && a.signed === b.signed;
    case 'float':
      return b.k === 'float' && a.bits === b.bits;
    case 'enum':
    case 'user':
      return sameSym(a.decl, (b as typeof a).decl);
    case 'collection': {
      const c = b as typeof a;
      return a.kind === c.kind && sameType(a.elem, c.elem) && (!a.key || (!!c.key && sameType(a.key, c.key))) && (a.size === undefined || c.size === undefined || a.size === c.size);
    }
    case 'ref':
      return sameType(a.target, (b as typeof a).target);
    default:
      return true;
  }
}

/**
 * Whether a value of type `source` may be given where `target` is expected:
 * - `ok`: as is (all numeric types convert into each other, 7.12 c; an
 *   upcast of a reference is implicit, 7.12 f; `null` into a reference);
 * - `narrowing`: a numeric value into a smaller width (8.7.2 truncates it);
 * - `cast`: only with a cast (7.12 a: between `bool`, enums and numbers);
 * - `none`: no conversion exists at all.
 * `isSubtype(a, b)` says whether user type `a` derives from `b`.
 */
export type Conversion = 'ok' | 'narrowing' | 'cast' | 'none';

export function conversion(target: Ty, source: Ty, isSubtype: (a: DeclSym, b: DeclSym) => boolean): Conversion {
  if (target.k === 'unknown' || source.k === 'unknown') return 'ok';
  if (source.k === 'aggregate') return target.k === 'user' || target.k === 'collection' || target.k === 'ref' ? 'ok' : 'none';
  if (source.k === 'void') return 'none';
  if (target.k === 'ref') {
    if (source.k === 'null') return 'ok';
    return userInto(target.target, deref(source), isSubtype);
  }
  if (source.k === 'null') return target.k === 'chandle' ? 'ok' : 'none';
  if (isNumeric(target) && isNumeric(source)) {
    if (target.k === 'int' && source.k === 'int' && target.bits !== undefined && source.bits !== undefined && source.bits > target.bits) return 'narrowing';
    if (target.k === 'int' && source.k === 'float') return 'narrowing';
    return 'ok';
  }
  const castable = (t: Ty) => isNumeric(t) || t.k === 'bool' || t.k === 'enum';
  if (target.k === 'bool' && source.k === 'bool') return 'ok';
  if (target.k === 'enum' && source.k === 'enum' && sameSym(target.decl, source.decl)) return 'ok';
  if (castable(target) && castable(source)) return 'cast';
  if (target.k === 'string' || source.k === 'string') return target.k === source.k ? 'ok' : 'none';
  if (target.k === 'chandle' || source.k === 'chandle') return target.k === source.k ? 'ok' : 'none';
  if (target.k === 'user') return userInto(target, deref(source), isSubtype);
  if (target.k === 'collection' && source.k === 'collection') {
    if (target.kind !== source.kind) return 'none';
    if (target.size !== undefined && source.size !== undefined && target.size !== source.size) return 'none';
    const e = conversion(target.elem, source.elem, isSubtype);
    const k = target.key && source.key ? conversion(target.key, source.key, isSubtype) : 'ok';
    return e === 'none' || k === 'none' ? 'none' : e === 'ok' && k === 'ok' ? 'ok' : 'cast';
  }
  return 'none';
}

function userInto(target: Ty, source: Ty, isSubtype: (a: DeclSym, b: DeclSym) => boolean): Conversion {
  if (target.k === 'unknown' || source.k === 'unknown') return 'ok';
  if (target.k !== source.k || (target.k !== 'user' && target.k !== 'enum')) return sameType(target, source) ? 'ok' : 'none';
  const t = target.decl;
  const s = (source as typeof target).decl;
  return sameSym(t, s) || isSubtype(s, t) ? 'ok' : 'none';
}

/**
 * The integer type of a literal (Table 21): unsized decimal and octal
 * numbers are `int[N]`, unsized hexadecimal and binary ones `bit[N]`, N the
 * bits needed but at least 32; sized numbers as written (`8'hFF`, `4'sd3`).
 */
export function literalType(text: string): { ty: Ty; value: bigint | undefined } {
  const t = text.replace(/_/g, '');
  const based = /^(\d*)'([sS]?)([bBoOdDhH])(.*)$/.exec(t);
  let value: bigint | undefined;
  let signed: boolean;
  let size: number | undefined;
  try {
    if (based) {
      const radix = { b: '0b', o: '0o', d: '', h: '0x' }[based[3]!.toLowerCase() as 'b' | 'o' | 'd' | 'h'];
      value = BigInt(radix + based[4]!.replace(/[xXzZ?]/g, '0'));
      signed = based[2] !== '';
      size = based[1] ? Number(based[1]) : undefined;
    } else if (/^0[xXbB]/.test(t)) {
      value = BigInt(t);
      signed = false;
    } else if (/^0[0-7]+$/.test(t)) {
      value = BigInt('0o' + t.slice(1));
      signed = true;
    } else {
      value = BigInt(t);
      signed = !(/^0[xXbB]/.test(t));
    }
  } catch {
    return { ty: INT, value: undefined };
  }
  // Unsized: decimal and octal numbers are int, hexadecimal and binary ones bit (Table 21).
  if (based && !based[1]) signed = based[2] !== '' || /[dDoO]/.test(based[3]!);
  const needed = value === undefined ? 32 : Math.max(32, value.toString(2).length + (signed ? 1 : 0));
  return { ty: { k: 'int', bits: size ?? needed, signed }, value };
}

/** Whether `value` fits in an integer type without losing bits. */
export function fits(value: bigint, t: Ty): boolean {
  if (t.k !== 'int' || t.bits === undefined) return true;
  if (value < 0n && !t.signed) return false;
  // by the bits the value needs: the type may be far wider than a number can be
  const v = value < 0n ? -value - 1n : value;
  return (v === 0n ? 0 : v.toString(2).length) + (t.signed ? 1 : 0) <= t.bits;
}

// ------------------------------------------------------------ built-in methods

export interface BuiltinParam {
  name: string;
  type: Ty;
  default?: string;
}

export interface BuiltinMethod {
  name: string;
  params: BuiltinParam[];
  returns: Ty;
  pure: boolean;
  /** The LRM clause that defines it. */
  clause: string;
  doc: string;
}

/**
 * The methods of a string or collection type, with the element, key and
 * value types of that collection substituted (7.6.3, 7.9.2.2, 7.9.3.2,
 * 7.9.4.2, 7.9.5.2).
 */
export function builtinMethods(t: Ty): BuiltinMethod[] {
  const m = (name: string, params: BuiltinParam[], returns: Ty, pure: boolean, clause: string, doc: string): BuiltinMethod => ({ name, params, returns, pure, clause, doc });
  const size = (clause: string, what: string) => m('size', [], INT, true, clause, `The number of ${what}.`);
  t = deref(t);
  if (t.k === 'string') {
    const c = '7.6.3';
    return [
      size(c, 'characters in the string'),
      m('find', [{ name: 'sub_str', type: STRING }, { name: 'first_pos', type: INT, default: '0' }], INT, true, c, 'Where `sub_str` first occurs from `first_pos` on, or -1.'),
      m('find_last', [{ name: 'sub_str', type: STRING }, { name: 'first_pos', type: INT, default: '-1' }], INT, true, c, 'Where `sub_str` last occurs, searching back from `first_pos` (the end by default), or -1.'),
      m('find_all', [{ name: 'sub_str', type: STRING }], { k: 'collection', kind: 'list', elem: INT }, true, c, 'The positions of every occurrence of `sub_str`, in increasing order.'),
      m('lower', [], STRING, true, c, 'The string in lower case.'),
      m('upper', [], STRING, true, c, 'The string in upper case.'),
      m('split', [{ name: 'sep', type: STRING }], { k: 'collection', kind: 'list', elem: STRING }, true, c, 'The parts between occurrences of `sep` (which must not be empty).'),
      m('chars', [], { k: 'collection', kind: 'list', elem: { k: 'int', bits: 8, signed: false } }, true, c, 'The 8-bit character codes of the string.'),
    ];
  }
  if (t.k !== 'collection') return [];
  const e = t.elem;
  const list = (x: Ty): Ty => ({ k: 'collection', kind: 'list', elem: x });
  const set = (x: Ty): Ty => ({ k: 'collection', kind: 'set', elem: x });
  const numericSum: Ty = e.k === 'float' ? { k: 'float', bits: 64 } : INT;
  switch (t.kind) {
    case 'array': {
      const c = '7.9.2.2';
      return [
        size(c, 'elements'),
        m('sum', [], numericSum, true, c, 'The sum of the elements (numeric arrays only): `int` for integers, `float64` for floating point.'),
        m('join', [{ name: 'connector', type: STRING }], STRING, true, c, 'The elements joined with `connector` (arrays of strings only).'),
        m('str_from_chars', [], STRING, true, c, 'The string whose character codes are the elements (integer arrays only).'),
        m('to_list', [], list(e), true, c, 'A list of the elements, in order.'),
        m('to_set', [], set(e), true, c, 'A set of the distinct elements.'),
      ];
    }
    case 'list': {
      const c = '7.9.3.2';
      return [
        size(c, 'elements'),
        m('clear', [], VOID, false, c, 'Removes every element.'),
        m('delete', [{ name: 'index', type: INT }], e, false, c, 'Removes the element at `index` and returns it.'),
        m('insert', [{ name: 'index', type: INT }, { name: 'element', type: e }], VOID, false, c, 'Inserts `element` at `index`.'),
        m('pop_front', [], e, false, c, 'Removes the first element and returns it.'),
        m('push_front', [{ name: 'element', type: e }], VOID, false, c, 'Inserts `element` at the front.'),
        m('pop_back', [], e, false, c, 'Removes the last element and returns it.'),
        m('push_back', [{ name: 'element', type: e }], VOID, false, c, 'Appends `element`.'),
        m('join', [{ name: 'connector', type: STRING }], STRING, true, c, 'The elements joined with `connector` (lists of strings only).'),
        m('str_from_chars', [], STRING, true, c, 'The string whose character codes are the elements (integer lists only).'),
        m('to_set', [], set(e), true, c, 'A set of the distinct elements.'),
        m('shuffle', [], VOID, false, c, 'Puts the elements in a random order.'),
      ];
    }
    case 'map': {
      const c = '7.9.4.2';
      const k = t.key ?? UNKNOWN;
      return [
        size(c, 'elements'),
        m('clear', [], VOID, false, c, 'Removes every element.'),
        m('delete', [{ name: 'key', type: k }], e, false, c, 'Removes the element of `key` and returns its value (illegal if the key is absent).'),
        m('insert', [{ name: 'key', type: k }, { name: 'value', type: e }], VOID, false, c, 'Sets the value of `key`, replacing any value it had.'),
        m('keys', [], set(k), true, c, 'The set of keys.'),
        m('values', [], list(e), true, c, 'The list of values, in no defined order.'),
      ];
    }
    case 'set': {
      const c = '7.9.5.2';
      return [
        size(c, 'elements'),
        m('clear', [], VOID, false, c, 'Removes every element.'),
        m('delete', [{ name: 'element', type: e }], VOID, false, c, 'Removes `element`.'),
        m('insert', [{ name: 'element', type: e }], VOID, false, c, 'Adds `element`.'),
        m('to_list', [], list(e), false, c, 'A list of the elements, in no defined order.'),
      ];
    }
  }
}

export function builtinMethod(t: Ty, name: string): BuiltinMethod | undefined {
  return builtinMethods(t).find((x) => x.name === name);
}
