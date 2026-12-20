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
 * Tests of the hint checks (src/index/hintChecks.ts): constants given to a
 * field or a parameter outside the `@range`, `@min` or `@max` of its doc
 * comment. Each expected warning is marked with `/*!hint-range*\/` right
 * after the value.
 */

import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkProblems, typed } from './harness';
import { checkHintValues } from '../../src/index/hintChecks';
import { buildDocTable, type DocTable } from '../../src/walker/docTable';
import type { FileId } from '../../src/index/projectIndex';

async function run(files: Record<string, string>) {
  const { p, typer } = await typed(files);
  const tables = new Map<FileId, DocTable>();
  const tableOf = (f: FileId) => {
    let t = tables.get(f);
    if (!t) {
      const path = [...p.ids].find(([, id]) => id === f)![0];
      t = buildDocTable(p.index.file(f)!.summary, p.texts.get(path)!);
      tables.set(f, t);
    }
    return t;
  };
  const textOf = (f: FileId) => p.texts.get([...p.ids].find(([, id]) => id === f)![0])!;
  return { p, check: (f: FileId) => checkHintValues(typer, f, textOf(f), tableOf) };
}

async function expectProblems(files: Record<string, string>): Promise<void> {
  const { p, check } = await run(files);
  const bad = checkProblems(p, check);
  assert.deepEqual(bad, [], '\n' + bad.join('\n'));
}

const LIB = `
package io_p {
  const int BIG = 40;
  /** Largest burst. @range 1..16 */
  const int MAX_BURST = 16;
  /**
   * Starts a transfer.
   * @param len beats @range 1..16 @default 4
   * @param ch channel @min 0 @max 7
   */
  function void start_f(int len, int ch);
  /** No hints at all. */
  function void free_f(int v);
}
`;

test('arguments: literals, expressions of literals and named constants outside a parameter hint', () =>
  expectProblems({
    'lib.pss': LIB,
    'use.pss': `
import io_p::*;
component pss_top {
  action a {
    rand int n;
    exec post_solve {
      start_f(4, 0);
      start_f(16, 7);
      start_f(17/*!hint-range*/, 8/*!hint-range*/);
      start_f(0/*!hint-range*/, -1/*!hint-range*/);
      start_f(2 * 9/*!hint-range*/, 3);
      start_f(BIG/*!hint-range*/, 3);
      start_f(MAX_BURST, 3);
      start_f(n, n + 9);
      free_f(1000);
    }
  }
}
`,
  }));

test('fields: assignments and == in constraints, open bounds, @min/@max on their own', () =>
  expectProblems({
    'f.pss': `
component pss_top {
  action a {
    /** Queue depth. @range [0..32) */
    rand int depth;
    /** Priority. @min 1 */
    rand int prio;
    /** Plain. */
    rand int plain;
    constraint { depth == 31; depth == 32/*!hint-range*/; 32/*!hint-range*/ == depth; prio == 0/*!hint-range*/; plain == 1000; depth < 100; }
    exec post_solve {
      depth = 0;
      depth = -1/*!hint-range*/;
      prio = 99999;
      depth += 100;
    }
  }
}
`,
  }));

test('a parameter documented in its own trailing comment', () =>
  expectProblems({
    'p.pss': `
function void set_f(int lane ///< lane index @range 0..3
);
component pss_top { action a { exec post_solve { set_f(3); set_f(4/*!hint-range*/); } } }
`,
  }));

test('the message gives the value, the hint and where the hint is written', async () => {
  const { p, check } = await run({ 'lib.pss': LIB, 'use.pss': 'import io_p::*;\ncomponent pss_top { action a { exec post_solve { start_f(BIG, 3); } } }\n' });
  const [m] = check(p.ids.get('use.pss')!);
  assert.equal(m!.severity, 2);
  assert.equal(m!.message, "BIG (= 40), passed for 'len' of start_f(), is outside its documented @range 1..16 (lib.pss:8). Use a value within it, or update the comment if the hint is wrong.");
});

test('domains: constraints no value of a field\'s domain satisfies, and constants assigned outside it', async () => {
  const src = `
component pss_top {
  action entry_a {
    rand int in [1..10] n;
    rand bit[8] in [2, 4..6, 200..] m;
    int in [..0] neg;
    rand int free;
    constraint n == 100/*!domain-value*/;
    constraint { n == 5; 100 == n/*!domain-value*/; n > 10/*!domain-value*/; n >= 10; 0 >= n/*!domain-value*/; n < 1/*!domain-value*/; n != 100; }
    constraint c1 { (n == 2 * 50/*!domain-value*/); m == 3/*!domain-value*/; m == 5; m == 250; m < 2/*!domain-value*/; neg == 1/*!domain-value*/; neg == -4; free == 100; }
    constraint if (free > 0) { n == 11/*!domain-value*/; }
    constraint free > 0 -> n == 0/*!domain-value*/;
    constraint soft n == 0/*!domain-value*/;
    dynamic constraint d1 { n == 0/*!domain-value*/; }
    constraint default n == 42/*!domain-value*/;
    exec post_solve {
      n = 11/*!domain-value*/;
      n = 3;
      neg = 5/*!domain-value*/;
      if (n == 100) { }
    }
  }
}
`;
  const { p, check } = await run({ 'a.pss': src });
  const bad = checkProblems(p, check);
  assert.deepEqual(bad, [], '\n' + bad.join('\n'));
  const all = check(p.ids.get('a.pss')!);
  const msg = (start: string) => all.find((x) => src.slice(x.start).startsWith(start))!;
  const first = msg('n == 100');
  assert.equal(first.severity, 1);
  assert.equal(first.message, "n == 100 can never hold: 'n' is declared in [1..10] (a.pss:4), and no value in it is equal to 100. Solving will fail (LRM 7.2.1 d, e).");
  assert.match(msg('n > 10').message, /no value in it is > 10\./);
  // under if or ->, soft, and in a dynamic constraint: a warning
  assert.deepEqual(all.filter((x) => /== (11|0)\b/.test(src.slice(x.start, x.end)) && src.slice(x.start, x.end).startsWith('n')).map((x) => x.severity), [2, 2, 2, 2]);
  assert.equal(msg('11').message, "11 cannot be assigned to 'n': 'n' is declared in [1..10] (a.pss:4) (LRM 7.2.1 e).");
});

test('domains: comparisons joined by && are checked one by one, then together', async () => {
  const src = `
component pss_top {
  action entry_a {
    rand bit[32] in [0..15] sdas;
    rand int in [1..10, 20..30] two;
    rand int free;
    constraint sdas>1000/*!domain-value*/ && sdas < 10;
    constraint sdas > 3 && sdas < 10 && free == 1;
    constraint two > 10 && two < 20/*!domain-value*/;
    constraint (two >= 12 && (two <= 25));
    constraint free > 5 && 3 > free/*!domain-value*/;
    constraint free > 5 && free < 3 || free == 1;
    constraint if (free > 0) { two > 10 && two < 20/*!domain-value*/; }
  }
}
`;
  const { p, check } = await run({ 'a.pss': src });
  const bad = checkProblems(p, check);
  assert.deepEqual(bad, [], '\n' + bad.join('\n'));
  const all = check(p.ids.get('a.pss')!);
  const at = (start: string) => all.find((x) => src.slice(x.start).startsWith(start))!;
  assert.match(at('sdas>1000').message, /^sdas>1000 can never hold: 'sdas' is declared in \[0\.\.15\]/);
  assert.equal(at('two > 10').message, "two > 10 && two < 20 can never hold: together these ask 'two' to be in 11..19, and its domain [1..10, 20..30] (a.pss:5) has no value there. Solving will fail (LRM 7.2.1 d, e).");
  assert.match(at('free > 5').message, /'free' to be in 6\.\.2, which holds no value\./);
  assert.deepEqual(all.filter((x) => src.slice(x.start).startsWith('two > 10')).map((x) => x.severity), [1, 2]);
});
