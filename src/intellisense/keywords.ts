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
 * Keywords that can start an item or a statement, by context. Computed from
 * the grammar (the first keywords of each body-item rule, the error-recovery
 * rules left out); a test recomputes them from the generated grammar where it
 * is present. Words that start expressions (`this`, `super`, `true`, `false`,
 * `null`) are offered with values instead.
 */

import type { ScopeKind } from '../walker/summary';

const EXPRESSION_WORDS = new Set(['this', 'super', 'true', 'false', 'null']);

/** The grammar rule whose items can start at a position in each kind of scope. */
export const RULE_OF_SCOPE: Partial<Record<ScopeKind, string>> = {
  file: 'source_file',
  package: '_package_body_item',
  component: '_component_body_item',
  action: '_action_body_item',
  struct: '_struct_body_item',
  monitor: '_monitor_body_item',
  exec: '_procedural_stmt',
  function: '_procedural_stmt',
  activity: '_activity_stmt',
  constraint: '_constraint_body_item',
  covergroup: '_covergroup_body_item',
  annotation: '_annotation_body_item',
};

/** First keywords of each rule (expression words included, as the grammar has them). */
export const RULE_KEYWORDS: Record<string, readonly string[]> = {
  source_file: ['abstract', 'annotation', 'buffer', 'compile', 'component', 'const', 'constraint', 'covergroup', 'enum', 'export', 'extend', 'function', 'import', 'package', 'pure', 'resource', 'solve', 'state', 'static', 'stream', 'struct', 'target', 'typedef'],
  _package_body_item: ['abstract', 'annotation', 'buffer', 'compile', 'component', 'const', 'constraint', 'covergroup', 'enum', 'export', 'extend', 'function', 'import', 'package', 'pure', 'resource', 'solve', 'state', 'static', 'stream', 'struct', 'target', 'typedef'],
  _component_body_item: ['abstract', 'action', 'array', 'bind', 'bit', 'bool', 'buffer', 'chandle', 'compile', 'constraint', 'cover', 'covergroup', 'enum', 'exec', 'export', 'extend', 'function', 'import', 'instance', 'int', 'list', 'map', 'monitor', 'mutable', 'override', 'pool', 'private', 'protected', 'public', 'pure', 'ref', 'resource', 'set', 'solve', 'state', 'static', 'stream', 'string', 'struct', 'target', 'typedef'],
  _action_body_item: ['action', 'activity', 'array', 'bind', 'bit', 'bool', 'chandle', 'compile', 'constraint', 'covergroup', 'dynamic', 'exec', 'input', 'int', 'list', 'lock', 'map', 'output', 'override', 'private', 'protected', 'public', 'rand', 'ref', 'set', 'share', 'static', 'string', 'symbol'],
  _struct_body_item: ['array', 'bit', 'bool', 'chandle', 'compile', 'constraint', 'covergroup', 'dynamic', 'exec', 'int', 'list', 'map', 'private', 'protected', 'public', 'rand', 'ref', 'set', 'static', 'string', 'typedef'],
  _monitor_body_item: ['activity', 'compile', 'const', 'constraint', 'covergroup', 'override', 'private', 'protected', 'public', 'static'],
  _procedural_stmt: ['array', 'bit', 'bool', 'break', 'chandle', 'compile', 'continue', 'foreach', 'if', 'int', 'list', 'map', 'match', 'randomize', 'ref', 'repeat', 'return', 'sequence', 'set', 'string', 'super', 'this', 'while', 'yield'],
  _activity_stmt: ['action', 'atomic', 'bind', 'constraint', 'do', 'foreach', 'if', 'match', 'parallel', 'repeat', 'replicate', 'schedule', 'select', 'sequence', 'super'],
  _constraint_body_item: ['compile', 'default', 'dist', 'false', 'forall', 'foreach', 'if', 'null', 'soft', 'super', 'this', 'true', 'unique'],
  _covergroup_body_item: ['array', 'bit', 'bool', 'chandle', 'compile', 'coverpoint', 'int', 'list', 'map', 'option', 'ref', 'set', 'string'],
  _annotation_body_item: ['array', 'bit', 'bool', 'chandle', 'compile', 'int', 'list', 'map', 'ref', 'set', 'static', 'string'],
};

/** Keywords that start an item or statement in a scope of this kind (expression words left out). */
export function statementKeywords(kind: ScopeKind): string[] {
  const rule = RULE_OF_SCOPE[kind];
  return rule ? (RULE_KEYWORDS[rule] ?? []).filter((k) => !EXPRESSION_WORDS.has(k)) : [];
}

/** The built-in type keywords offered where a type is expected. */
export const TYPE_KEYWORDS = ['bit', 'int', 'bool', 'string', 'chandle', 'float32', 'float64', 'array', 'list', 'map', 'set', 'ref'];
