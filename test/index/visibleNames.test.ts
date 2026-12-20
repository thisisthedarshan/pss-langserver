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
 * Resolver.visibleNames (what completion lists) agrees with Resolver.lookup
 * (what a written name resolves to): every name it lists resolves to the same
 * declarations, and every name that resolves is listed.
 */

import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { symKey } from '../../src/index/projectIndex';
import { corpusInputs } from '../walker/inputs';
import { project } from './harness';

test('visible names: locals declared later, other scopes and ambiguous wildcard imports', async () => {
  const p = await project({
    'a.pss': `
package one_p { const int K = 1; const int ONLY1 = 1; }
package two_p { const int K = 2; }
package use_p {
  import one_p::*;
  import two_p::*;
  struct s {
    int f;
    exec post_solve {
      int before;
      int here = 0;
      int after;
    }
  }
}
`,
  });
  const id = p.ids.get('a.pss')!;
  const s = p.index.file(id)!.summary;
  const text = p.texts.get('a.pss')!;
  const at = text.indexOf('= 0') + 2;
  let scope = 0;
  s.scopes.forEach((sc, i) => {
    if (sc.start <= at && at < sc.end) scope = i; // scopes nest in order: the last that holds it is the innermost
  });
  const names = [...p.resolver.visibleNames({ file: id, scope, offset: at }).keys()];
  for (const n of ['before', 'here', 'f', 's', 'ONLY1', 'one_p', 'use_p']) assert.ok(names.includes(n), `${n}: ${names.join(' ')}`);
  assert.ok(!names.includes('after'), 'declared after the cursor');
  assert.ok(!names.includes('K'), 'two wildcard imports give K: a bare K is ambiguous');
});

test('visible names match lookup at references across the corpus', async () => {
  let checked = 0;
  for (const input of corpusInputs()) {
    const p = await project({ [input.name]: input.text }, { core: true }).catch(() => undefined);
    if (!p) continue; // the error-recovery inputs
    const id = p.ids.get(input.name)!;
    const s = p.index.file(id)!.summary;
    const step = Math.max(1, Math.floor(s.refs.length / 8));
    for (let k = 0; k < s.refs.length; k += step) {
      if (s.refs.head[k] !== k) continue;
      const from = { file: id, scope: s.refs.scope[k]!, offset: s.refs.start[k]! };
      const visible = p.resolver.visibleNames(from);
      for (const [name, syms] of visible) {
        const want = p.resolver.lookup(from, name).map(symKey).sort();
        assert.deepEqual(syms.map(symKey).sort(), want, `${input.name}: ${name} at ${from.offset}`);
        checked++;
      }
      const written = s.strings[s.refs.name[k]!]!;
      if (p.resolver.lookup(from, written).length) assert.ok(visible.has(written), `${input.name}: ${written} resolves but is not listed`);
    }
  }
  assert.ok(checked > 1500, `${checked} names checked`);
});
