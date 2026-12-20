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
 * The resolver, the name checks, the type checks and the semantic checks over real code: every grammar corpus case,
 * every LRM example and every lab (the last two only where present locally).
 * Nothing may throw, and the problems that are not about missing names must
 * be exactly the ones the LRM marks as errors in its own examples: anything
 * else is a false alarm. Names that do not resolve are expected here, since
 * corpus cases and LRM examples are fragments.
 */

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { corpusInputs, labInputs, lrmInputs, type Input } from '../walker/inputs';
import { getParser } from '../walker/helpers';
import { summarize } from '../../src/walker/pssWalker';
import { lineCol } from '../../src/walker/summary';
import { ProjectIndex } from '../../src/index/projectIndex';
import { Resolver } from '../../src/index/resolver';
import { addCoreLibrary } from '../../src/index/coreLibrary';
import { checkFile } from '../../src/index/checks';
import { Typer } from '../../src/index/typer';
import { checkTypes } from '../../src/index/typeChecks';
import { checkSemantics } from '../../src/index/semanticChecks';

/** Problems about names the fragment does not declare. */
const MISSING = new Set(['unresolved-type', 'unresolved-value', 'import-unresolved', 'extension-unresolved', 'unresolved-name']);

/** A member a user type lacks may be declared in a file the group does not hold (an extension, a lab's shared fileset). */
const missingMember = (p: { code: string; message: string }) => p.code === 'unknown-member' && p.message.includes('is not a member of');

/** Resolves every reference and checks every file of each group; returns the other problems as `name:line code`. */
async function audit(groups: Map<string, Input[]>): Promise<{ problems: string[]; refs: number; ms: number }> {
  const parser = await getParser();
  const problems: string[] = [];
  let refs = 0;
  let ms = 0;
  for (const inputs of groups.values()) {
    const index = new ProjectIndex();
    addCoreLibrary(index, parser);
    const ids = inputs.map((i) => {
      const tree = parser.parse(i.text);
      return { input: i, tree, id: index.setFile(i.name, summarize(tree, i.text)) };
    });
    const r = new Resolver(index);
    const typer = new Typer(r);
    for (const { id, tree } of ids) typer.setTree(id, tree);
    const t0 = performance.now();
    for (const { input, id } of ids) {
      const s = index.file(id)!.summary;
      for (let k = 0; k < s.refs.length; k++) r.resolveRef(id, k);
      refs += s.refs.length;
      for (const p of [...checkFile(r, id), ...checkTypes(typer, id), ...checkSemantics(typer, id)]) {
        if (!MISSING.has(p.code) && !missingMember(p)) problems.push(`${input.name}:${lineCol(s, p.start).line + 1} ${p.code}`);
      }
    }
    ms += performance.now() - t0;
  }
  return { problems: problems.sort(), refs, ms };
}

function each(inputs: Input[]): Map<string, Input[]> {
  return new Map(inputs.map((i) => [i.name, [i]]));
}

test('grammar corpus: no throws; only the forward actions without a body are reported', async () => {
  const { problems, refs, ms } = await audit(each(corpusInputs()));
  assert.ok(refs > 200, `only ${refs} references: were the corpus files read?`);
  assert.deepEqual(problems, [
    'corpus/02-actions.txt#7 Action forward declaration (Example 222):3 forward-without-body',
    'corpus/99-error-recovery.txt#11 Action forward declaration at file scope:4 forward-without-body',
  ]);
  assert.ok(ms < 5000, `${ms.toFixed(0)} ms`);
});

test('LRM examples (local): exactly the errors the LRM marks in its own examples', { skip: lrmInputs().length === 0 && 'no .corpus/lrm' }, async () => {
  const { problems } = await audit(each(lrmInputs()));
  assert.deepEqual(problems, [
    'lrm/ex116.pss:14 replicate-label', // marked an error there: a label in a replicate without a label array
    'lrm/ex116.pss:8 replicate-handle', // marked an error there: an outside handle traversed in a replicate
    'lrm/ex122.pss:17 label-conflict', // marked an error there: a second label of one name in a sub-activity
    'lrm/ex123.pss:6 label-conflict', // marked illegal there: a label named like a handle
    'lrm/ex260.pss:7 alias-conflict', // marked an error there: an alias named like a nested package
    'lrm/ex260.pss:9 alias-duplicate', // marked an error there: two aliases of one name in a scope
    'lrm/ex297.pss:34 function-platform', // marked an error there: a target function called from post_solve
    'lrm/ex297.pss:39 function-platform', // marked an error there: a solve function called from body
    'lrm/ex297.pss:40 function-platform', // marked an error there: a function with a solve-only definition called from body
    'lrm/ex349.pss:29 exec-kind', // a slip in the example: a brace closes the action before its exec body, leaving it in the component
    'lrm/ex350.pss:15 narrowing', // a warning: a bit[64] value passed for a bit[32] parameter
    'lrm/ex054.pss:19 duplicate', // a slip in the example: `init_down {` without `exec` is read as a tool's tag around exec blocks, and recovery then reads the statement as a field
    'lrm/ex050.pss:6 component-member-in-struct', // marked illegal there: a struct in a component reading a component field
  ].sort());
});

test('labs (local): nothing is reported beyond missing names and one missing cast', { skip: labInputs().length === 0 && 'no labs found' }, async () => {
  const labsDir = process.env.PSS_LAB ?? path.join(__dirname, '..', '..', '..', '..', 'pss-lab', 'labs');
  const top = path.join(labsDir, '..', 'platform', 'pss', 'pss_top.pss');
  const groups = new Map<string, Input[]>();
  for (const i of labInputs()) {
    const lab = i.name.split('/').slice(0, 2).join('/');
    if (!groups.has(lab)) groups.set(lab, fs.existsSync(top) ? [{ name: `${lab}:pss_top.pss`, text: fs.readFileSync(top, 'utf8') }] : []);
    groups.get(lab)!.push(i);
  }
  const { problems, ms } = await audit(groups);
  // A warning: a bool given to a bit[32] variable without the cast 7.12 a asks for.
  assert.deepEqual(problems, ['labs/05-actions/pss/pss_top/actions/xfer.pss:44 needs-cast']);
  assert.ok(ms < 5000, `${ms.toFixed(0)} ms`);
});
