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

/* Syntax diagnostics from `ERROR` and `MISSING` nodes. */

import type { Node } from './parser';
import type { SyntaxDiagnostic } from './summary';

/** Diagnostics past this many in one file are dropped; the first ones matter. */
export const MAX_SYNTAX_DIAGNOSTICS = 100;

/** Adds a diagnostic for each `ERROR` and `MISSING` node, descending only where `hasError` says to. */
export function collectDiagnostics(root: Node, text: string, out: SyntaxDiagnostic[]): void {
  // A stack, not recursion: code can be nested deeper than calls can. Each node comes with the innermost body it is in.
  const stack: [Node, Context | undefined][] = [[root, undefined]];
  while (stack.length && out.length < MAX_SYNTAX_DIAGNOSTICS) {
    const [n, ctx] = stack.pop()!;
    if (n.isMissing) {
      const what = n.type.length === 1 || /^[^a-z]/.test(n.type) ? `'${n.type}'` : n.type.replace(/_/g, ' ');
      out.push({ start: n.startIndex, end: n.endIndex, severity: 1, code: 'missing', message: `Missing ${what}` });
      continue;
    }
    if (n.isError) {
      const known = explain(n, text);
      if (known) {
        out.push(known);
        continue;
      }
      out.push(syntaxError(n, text, ctx));
    } else if (!n.hasError) continue;
    const inner = CONTEXTS[n.type] ?? ctx;
    for (const c of [...n.children].reverse()) if (!n.isError || c.isMissing) stack.push([c, inner]);
  }
  out.sort((a, b) => a.start - b.start);
}

/** Where an error is, what may be written there, and the keywords that start it (for "did you mean"). */
interface Context {
  where: string;
  fits: string;
  words: string;
}

const TYPES = 'component action struct buffer stream state resource enum typedef monitor covergroup';
const DATA = 'bit int bool string chandle float32 float64 array list map set static const';
const DECLS = `package import extend function pure target solve abstract export ${TYPES} ${DATA}`;

const CONTEXTS: Record<string, Context> = {
  source_file: { where: 'at the top level of the file', fits: 'a package, an import, a type (component, action, struct, buffer, stream, state, resource, enum, typedef), an extend, a function or a static const', words: DECLS },
  package_body: { where: 'in a package', fits: 'an import, a type (component, struct, buffer, stream, state, resource, enum, typedef), an abstract action, an extend, a function or a static const', words: DECLS },
  component_body: { where: 'in a component', fits: 'a field or component instance, a pool, a bind, an action, a type, a function, a constraint, an exec block, an import, a covergroup or an override', words: `${DECLS} pool bind constraint exec override` },
  action_body: { where: 'in an action', fits: 'a field (rand, input, output, lock, share, or a plain type), a constraint, an activity, an exec block, a covergroup, an override or a nested type', words: `rand input output lock share constraint activity exec override dynamic ${TYPES} ${DATA}` },
  struct_body: { where: 'in a struct or flow object', fits: 'a field (rand or a plain type), a constraint, an exec block or a covergroup', words: `rand constraint dynamic exec covergroup ${DATA}` },
  monitor_body: { where: 'in a monitor', fits: 'a field, a constraint, an activity or a covergroup', words: `rand constraint activity covergroup ${DATA}` },
  activity_body: { where: 'in an activity', fits: 'an activity statement: do, a handle traversal, sequence, parallel, schedule, select, if, foreach, repeat, while, replicate, match, a label (name:), or a variable', words: 'do with sequence parallel schedule select if else foreach repeat while replicate match join_branch join_select join_none join_first bind' },
  monitor_activity_body: { where: "in a monitor's activity", fits: 'a monitor statement: a monitor traversal, concat, eventually, overlap, schedule, select, if, match, or a label', words: 'concat eventually overlap schedule select if else match with' },
  procedural_block: { where: 'in procedural code', fits: 'a statement ending in \';\': a variable declaration, an assignment, a call, or if, foreach, repeat, while, match, return, break or continue', words: `if else foreach repeat while match return break continue yield randomize ${DATA}` },
  constraint_block: { where: 'in a constraint', fits: "a constraint: a bool expression ending in ';', an implication (->), if/else, foreach, forall, unique, dist, default, or soft", words: 'if else foreach forall unique dist default soft in' },
  enum_body: { where: 'in an enum', fits: 'enum items, separated by commas (an item may take a value: NAME = 3)', words: '' },
  covergroup_body: { where: 'in a covergroup', fits: 'a coverpoint, a cross or an option setting', words: 'coverpoint cross option type_option bins illegal_bins ignore_bins iff' },
  coverpoint_body: { where: 'in a coverpoint', fits: 'bins (bins, illegal_bins, ignore_bins) or an option setting', words: 'bins illegal_bins ignore_bins option with' },
  cross_body: { where: 'in a cross', fits: 'bins or an option setting', words: 'bins illegal_bins ignore_bins option with' },
};

/** Edit distance, for "did you mean" (small words only). */
function distance(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]!;
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = d[j]!;
      d[j] = Math.min(d[j]! + 1, d[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return d[b.length]!;
}

/**
 * A syntax error: underlined on its first line only (an error node can span
 * many lines of otherwise valid code the parser skipped), and explained by
 * where it is, what may be written there, and a likely misspelled keyword.
 */
function syntaxError(n: Node, text: string, ctx: Context | undefined): SyntaxDiagnostic {
  const first = text.slice(n.startIndex, n.endIndex);
  const lineEnd = first.search(/\r?\n/);
  const line = (lineEnd < 0 ? first : first.slice(0, lineEnd)).trimEnd();
  const end = n.startIndex + Math.max(1, line.length);
  const near = line.trim().slice(0, 40);
  const word = /^[A-Za-z_]\w*/.exec(near)?.[0];
  let why = '';
  if (near.startsWith('{') && ctx === CONTEXTS.action_body || near.startsWith('{') && ctx === CONTEXTS.component_body || near.startsWith('{') && ctx === CONTEXTS.struct_body) {
    why = `A '{' block cannot start here ${ctx!.where}; only exec blocks may be grouped, in a tool's tag (\`_tag { exec body { ... } }\`, up to two names before the braces). Other members go directly ${ctx!.where}.`;
  } else if (word && ctx?.words) {
    const words = ctx.words.split(/\s+/).filter(Boolean);
    let best: string | undefined;
    let bestD = 3;
    for (const w of words) {
      if (w === word) continue;
      const d = distance(word.toLowerCase(), w);
      if (d < bestD && d <= Math.max(1, Math.floor(w.length / 3))) {
        best = w;
        bestD = d;
      }
    }
    if (best) why = `'${word}' is not a keyword here; did you mean '${best}'? Expected ${ctx.fits}.`;
  }
  if (!why && word && ctx?.words.split(/\s+/).includes(word)) why = `This '${word}' ${ctx.where} is incomplete or malformed (near '${near}'). Expected ${ctx.fits}.`;
  if (!why) why = ctx ? `Unexpected ${near ? `'${near}'` : 'text'} ${ctx.where}. Expected ${ctx.fits}.` : near ? `Unexpected '${near}'.` : 'Unexpected text.';
  return { start: n.startIndex, end, severity: 1, code: 'syntax', message: `Syntax error: ${why}` };
}

/**
 * A clearer message for errors the grammar cannot name: `rand` on a component
 * field (`component c { rand int x; }`), which the component grammar has no
 * place for.
 */
function explain(n: Node, text: string): SyntaxDiagnostic | undefined {
  const body = n.parent?.type === 'component_data_declaration' ? n.parent.parent : n.parent;
  if (body?.type !== 'component_body') return undefined;
  const next = n.nextNamedSibling;
  if (next?.type !== 'component_data_declaration' && next?.type !== 'data_declaration') return undefined;
  const words = text.slice(n.startIndex, n.endIndex);
  const at = /\brand\b/.exec(words);
  if (!at || /[^\s\w]/.test(words)) return undefined;
  const start = n.startIndex + at.index;
  return {
    start,
    end: start + 4,
    severity: 1,
    code: 'misplaced',
    message: "'rand' is not allowed on a component field: component fields are not random (LRM 9.1.4.1 a). Remove 'rand'; a value that must be randomized belongs in an action or a struct.",
  };
}
