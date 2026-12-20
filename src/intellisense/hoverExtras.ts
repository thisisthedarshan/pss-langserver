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
import type { Hover } from './protocol';

/** Keyword → [what it does, LRM clause]. Descriptions are this project's own wording. */
const KEYWORDS: Record<string, [string, string]> = {
  // packages and types
  package: ['Declares a package: a namespace for types, functions and constants shared across the model. A package may be declared in several places; the parts merge.', '18.1'],
  import: ['Makes the members of a package visible here: `import p::*;` (all), `import p::x;` (one), or `import p::*` inside a package. Also starts an imported (foreign) function or class.', '18.1.3, 20.4'],
  component: ['Declares a component: a structural element that owns actions, pools, functions and child components. The component tree is fixed before solving.', '9.1'],
  action: ['Declares an action: a behavior that runs in a component. It has rand fields, constraints, flow and resource references, exec blocks and, if compound, an activity.', '9.2'],
  struct: ['Declares a struct: a plain data type with fields and constraints.', '7.8'],
  buffer: ['Declares a buffer flow object: data that one action outputs and a later action inputs (producer finishes before the consumer starts).', '9.3.1'],
  stream: ['Declares a stream flow object: data passed between two actions that run in parallel.', '9.3.2'],
  state: ['Declares a state flow object: a system state that actions read and change; a pool of states holds one at a time.', '9.3.3'],
  resource: ['Declares a resource object: a limited thing that actions lock (exclusively) or share; a pool sets how many exist.', '9.4'],
  enum: ['Declares an enumeration type: a set of named values.', '7.5'],
  typedef: ['Gives a name to a type.', '7.11'],
  extend: ['Adds fields, constraints, exec blocks, activities or enum items to a type declared elsewhere.', '17.2'],
  override: ['Replaces one type by a subtype, everywhere or for chosen instances, in an `override { }` block.', '17.5'],
  monitor: ['Declares a monitor: a behavior observed (not caused) in the run, described by a monitor activity, used for behavioral coverage.', '16'],
  covergroup: ['Declares a covergroup: coverage points and crosses sampled from fields.', '15.1'],
  coverpoint: ['A coverage point: an expression whose values are counted into bins.', '15.3'],
  cross: ['Cross coverage: the combinations of the values of two or more coverage points.', '15.4'],
  bins: ['Declares coverage bins of a coverpoint or cross: which values count together.', '15.3.3'],
  ignore_bins: ['Values left out of coverage.', '15.3.5'],
  illegal_bins: ['Values that must not occur; seeing one is an error.', '15.3.6'],
  annotation: ['Declares an annotation type, attached to declarations with `@name(...)`.', '7.13'],
  // fields and modifiers
  rand: ['Marks a field random: the solver chooses its value, subject to constraints.', '13.4.1'],
  static: ['A member shared by all instances (with `const`: a constant of the type), or a function bound to its package or component, not an instance.', '9.1.6, 20.2'],
  const: ['A constant: set where it is declared and never changed. On a function parameter, the function does not change it.', '7.1, 20.2.3'],
  input: ['A flow object the action consumes: `input T name;`. On a function parameter, a value passed in (the default).', '9.3.4, 20.2.2'],
  output: ['A flow object the action produces: `output T name;`. On a function parameter, a value passed back to the caller.', '9.3.4, 20.2.2'],
  inout: ['A function parameter passed in and back out.', '20.2.2'],
  lock: ['Claims a resource object for this action alone while it runs.', '9.4.2'],
  share: ['Claims a resource object that other sharing actions may use at the same time.', '9.4.2'],
  pool: ['Declares a pool of flow or resource objects in a component: `pool [N] T name;` (N is the number of resources).', '12.1'],
  bind: ['Says which actions use a pool: `bind pool *;` for all in this component and below, or `bind pool {a.f, ...};`. In an activity, binds flow objects of two traversals together.', '12.3, 11.9'],
  public: ['Members after it are visible from outside the type (the default).', '17.4'],
  protected: ['Members after it are visible only in the type and its subtypes.', '17.4'],
  private: ['Members after it are visible only in the type itself.', '17.4'],
  abstract: ['The type cannot be traversed or instantiated as it is; only subtypes can.', '9.2.2'],
  pure: ['A pure component has no per-instance state (it can be shared freely); a pure function has no side effects and depends only on its arguments.', '9.1.7, 20.2.6'],
  dynamic: ['A dynamic constraint: applied only where it is referenced by name, not always.', '13.2'],
  instance: ['Per-instance coverage options.', '15.7'],
  ref: ['A reference to an object of a type rather than a copy of it.', '7.10'],
  type: ['A generic type parameter (`type T`), or a parameter of any type in a function (`type... args`).', '10.3.2, 20.2.5'],
  // data types
  bit: ['An unsigned integer type: `bit` is 1 bit, `bit[N]` is N bits.', '7.2'],
  int: ['A signed integer type: 32 bits, or `int[N]` for N bits.', '7.2'],
  bool: ['A Boolean type: true or false.', '7.4'],
  string: ['A text type.', '7.6'],
  chandle: ['An opaque handle to an object of foreign (target) code, such as a pointer.', '7.7'],
  float32: ['A 32-bit floating-point type.', '7.3'],
  float64: ['A 64-bit floating-point type.', '7.3'],
  array: ['A fixed-size collection: `array<T, N>`.', '7.9.2'],
  list: ['A variable-size ordered collection: `list<T>`.', '7.9.3'],
  map: ['A collection of values indexed by keys: `map<K, V>`.', '7.9.4'],
  set: ['A collection of unique values: `set<T>`.', '7.9.5'],
  void: ['The return type of a function that returns nothing.', '20.2.2'],
  // constraints
  constraint: ['Declares a constraint: Boolean conditions the solver keeps true.', '13.1'],
  default: ['A default value constraint (`default f == v;`, overridable by other constraints), or the default branch of a match.', '13.1.11'],
  disable: ['Removes a default value constraint: `default disable f;`.', '13.1.11'],
  soft: ['A soft constraint: kept when it can be, dropped when it conflicts with hard ones.', '13.1.12'],
  unique: ['Constrains a set of fields to have different values.', '13.1.10'],
  dist: ['A distribution directive: weights for the values of a field.', '13.1.13'],
  forall: ['Applies a constraint to every instance of a type in a scope.', '13.1.9'],
  in: ['Set membership: true if the value is one of the listed values or ranges.', '8.5.9'],
  // activities
  activity: ['Declares the activity of a compound action: which sub-actions run, and in what order.', '11.1'],
  do: ['Traverses (runs) an anonymous action of a type: `do T;` or `do T with { ... };`.', '11.3.1'],
  with: ['Adds in-line constraints to a traversal, or to `randomize`, `replicate` and others.', '11.3.1, 13.1.4'],
  sequence: ['Runs the statements of the block one after another (the default for a block).', '11.3.3'],
  parallel: ['Runs each statement of the block at the same time; the block ends when all have.', '11.3.4'],
  schedule: ['Runs the statements of the block in any order or in parallel, as the tool chooses within the constraints.', '11.3.5'],
  join_branch: ['Fine-grained scheduling: the block after `parallel` ends when the named branches have.', '11.3.6'],
  join_select: ['Fine-grained scheduling: the block ends when a chosen number of branches have.', '11.3.6'],
  join_none: ['Fine-grained scheduling: the block does not wait for any branch.', '11.3.6'],
  join_first: ['Fine-grained scheduling: the block ends when the first branches have.', '11.3.6'],
  atomic: ['An atomic block: nothing else is scheduled between its statements.', '11.3.7'],
  select: ['Runs exactly one of the branches, chosen by the solver (with optional guards and weights).', '11.4.4'],
  replicate: ['Repeats a statement a given number of times, expanded before solving.', '11.5.1'],
  symbol: ['Declares a reusable piece of activity, with parameters.', '11.7'],
  // procedural and shared control flow
  repeat: ['Repeats a statement: `repeat (n)`, `repeat (i : n)` with an index, or `repeat { } while (c);`.', '11.4.1, 20.7.6'],
  while: ['Loops while a condition holds.', '11.4.2, 20.7.7'],
  foreach: ['Runs a statement for each element of a collection.', '11.4.3, 20.7.8'],
  if: ['Runs a statement when a condition holds; `else` gives the alternative.', '11.4.5, 20.7.9'],
  else: ['The alternative of an if.', '11.4.5, 20.7.9'],
  match: ['Runs the branch whose values the expression matches.', '11.4.6, 20.7.10'],
  break: ['Leaves the innermost loop.', '20.7.11'],
  continue: ['Goes to the next turn of the innermost loop.', '20.7.11'],
  return: ['Leaves a function, with a value if it returns one.', '20.7.5'],
  randomize: ['Gives new random values to variables now, under optional constraints.', '20.7.12'],
  yield: ['Lets other threads run before this one goes on.', '20.7.13'],
  // execs and functions
  exec: ['Declares an exec block: code that runs at a point of the action or component life (pre_solve, post_solve, body, init_down, ...).', '20.1'],
  body: ['The exec block that implements the action: it runs when the action runs.', '20.1.2'],
  pre_solve: ['The exec block that runs before the solver chooses random values.', '20.1.2, 13.4.12'],
  post_solve: ['The exec block that runs after the solver chooses random values.', '20.1.2, 13.4.12'],
  pre_body: ['The exec block that runs just before the body.', '20.1.2'],
  run_start: ['The exec block that runs once when the test starts.', '20.1.2'],
  run_end: ['The exec block that runs once when the test ends.', '20.1.2'],
  init_down: ['The component exec block that runs at initialization, parents before children.', '20.1.2'],
  init_up: ['The component exec block that runs at initialization, children before parents.', '20.1.2'],
  init: ['The component exec block that runs at initialization (with init_down and init_up).', '20.1.2'],
  header: ['Target-template exec: code put at the top of the generated file.', '20.1.2'],
  declaration: ['Target-template exec: declarations put in the generated file.', '20.1.2'],
  file: ['Writes a target-template exec block to a named file.', '20.5.2'],
  function: ['Declares a function.', '20.2'],
  target: ['A function or exec that runs on the target platform.', '20.2'],
  solve: ['A function that runs on the solve platform (while the test is generated).', '20.2'],
  export: ['Makes an action callable from foreign code.', '20.10'],
  class: ['An imported class from foreign code.', '20.4.3'],
  // misc
  compile: ['Compile-time evaluation: `compile if`, `compile has`, `compile assert`.', '19'],
  has: ['`compile has(x)`: true if the name x exists.', '19.3'],
  assert: ['`compile assert(c)`: an error at compile time unless c is true.', '19.4'],
  this: ['The instance the code runs in.', '9.2'],
  super: ['The base type\'s version: `super;` runs the base type\'s activity or exec.', '17.1'],
  sizeof: ['Not a keyword: use std_pkg::sizeof_s<T>.', '21.13.2'],
  true: ['The Boolean true value.', '7.4'],
  false: ['The Boolean false value.', '7.4'],
  cover: ['A cover statement: counts each time a monitor activity is seen.', '16.2'],
  concat: ['Monitor activity: one scenario directly followed by another.', '16.3.3'],
  eventually: ['Monitor activity: the scenario happens at some later point.', '16.3.4'],
  overlap: ['Monitor activity: scenarios that overlap in time.', '16.3.5'],
  addr_reg_pkg: ['The core library package of address spaces, claims and registers.', '21.10'],
  std_pkg: ['The core library package of messages, files, random numbers and other utilities.', '21'],
};

/** Hover for a keyword under the cursor. */
export function keywordHover(leaf: Node): Hover | undefined {
  const word = leaf.text;
  if (leaf.type !== word || !/^[a-z_][a-z0-9_]*$/.test(word)) return undefined;
  const k = KEYWORDS[word];
  if (!k) return undefined;
  return { contents: { kind: 'markdown', value: `\`${word}\` (keyword)\n\n${k[0]}\n\n*LRM ${k[1]}*` }, range: { start: leaf.startIndex, end: leaf.endIndex } };
}

interface Literal {
  value: bigint;
  /** The width the literal has: written (`8'hFF`), or 32 or 64 as the value needs. */
  width: number;
  sized: boolean;
  signed: boolean;
  start: number;
  end: number;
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
  // `-5`: the minus belongs to a unary expression around the literal.
  const p = n.parent;
  const negative = p?.type === 'unary_expression' && p.childForFieldName('operator')?.type === '-' && p.childForFieldName('argument')?.id === n.id;
  if (negative) {
    value = -value;
    start = p!.startIndex;
  }
  if (!sized) {
    const bits = bitLength(value);
    width = bits <= 32 ? 32 : bits <= 64 ? 64 : Math.ceil(bits / 16) * 16;
  }
  return { value, width, sized, signed, start, end: n.endIndex };
}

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

/** Hover for a number literal: decimal, hex and binary at its width; negative values in two's complement. */
export function numberHover(leaf: Node): Hover | undefined {
  const lit = literalAt(leaf);
  if (!lit) return undefined;
  const { width } = lit;
  const mask = (1n << BigInt(width)) - 1n;
  const bits = lit.value & mask; // two's complement for a negative value; truncation for one too wide
  const lines: string[] = [];
  const truncated = lit.value >= 0n ? lit.value > mask : -lit.value > 1n << BigInt(width - 1);
  const signedValue = bits >> BigInt(width - 1) ? bits - (1n << BigInt(width)) : bits;
  lines.push(`**${width}-bit${lit.sized ? '' : ' (default width)'}${lit.signed ? ', signed' : ''}**`, '');
  lines.push('| | |', '|---|---|');
  lines.push(`| Decimal | \`${lit.value.toString(10)}\`${lit.value >= 0n && signedValue < 0n && lit.signed ? ` (as signed: \`${signedValue}\`)` : ''} |`);
  const hexDigits = Math.ceil(width / 4);
  lines.push(`| Hex | \`0x${group(bits.toString(16).toUpperCase().padStart(hexDigits, '0'), 4)}\` |`);
  const bin = bits.toString(2).padStart(width, '0');
  if (width <= 32) {
    lines.push(`| Binary | \`${group(bin, 4)}\` |`);
  } else {
    lines.push('', 'Binary, 16 bits a row (most significant first):', '```');
    for (let i = 0; i < bin.length; i += 16) {
      const hi = width - 1 - i;
      lines.push(`[${String(hi).padStart(2)}:${String(Math.max(0, hi - 15)).padStart(2)}]  ${group(bin.slice(i, i + 16), 4)}`);
    }
    lines.push('```');
  }
  if (lit.value < 0n) lines.push('', `Negative: shown in ${width}-bit two's complement.`);
  if (truncated) lines.push('', `⚠ The value does not fit in ${width} bits; the bits shown are the low ${width}.`);
  return { contents: { kind: 'markdown', value: lines.join('\n') }, range: { start: lit.start, end: lit.end } };
}
