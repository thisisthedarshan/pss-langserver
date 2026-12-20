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
 * The engine over real code: completion, signature help and hover at many
 * offsets of the walker's golden files and the grammar corpus never throw,
 * always leave the index and the typer as they were, and stay fast on a
 * large file. The keyword tables match the grammar.
 */

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { corpusInputs } from '../walker/inputs';
import { setup } from './harness';
import { RULE_KEYWORDS } from '../../src/intellisense/keywords';

const GOLDEN = path.join(__dirname, '..', '..', '..', 'test', 'walker', 'golden');

function inputs(): { name: string; text: string }[] {
  const golden = fs.existsSync(GOLDEN)
    ? fs.readdirSync(GOLDEN).filter((f) => f.endsWith('.pss')).map((f) => ({ name: f, text: fs.readFileSync(path.join(GOLDEN, f), 'utf8') }))
    : [];
  return [...golden, ...corpusInputs().filter((_, i) => i % 4 === 0)];
}

test('every request at every 5th offset: no throws, the index and typer unchanged', async () => {
  const files = inputs();
  assert.ok(files.length > 20, `only ${files.length} inputs`);
  let requests = 0;
  for (const f of files) {
    const s = await setup({ [f.name]: f.text });
    const id = s.ids.get(f.name)!;
    const summary = s.index.file(id)!.summary;
    const generation = s.index.generation;
    const tree = s.typer.treeOf(id);
    for (let o = 0; o <= f.text.length; o += 5) {
      try {
        s.engine.complete(id, o);
        s.engine.signatureHelp(id, o);
        s.engine.hover(id, o);
      } catch (err) {
        assert.fail(`${f.name} at ${o} (${JSON.stringify(f.text.slice(Math.max(0, o - 20), o))}‸): ${(err as Error).stack}`);
      }
      requests++;
    }
    assert.equal(s.index.file(id)!.summary, summary, f.name);
    assert.equal(s.index.generation, generation, f.name);
    assert.equal(s.typer.treeOf(id), tree, f.name);
  }
  assert.ok(requests > 1000, `${requests} requests`);
});

test('completion in a 3,000-line file stays within the budget', async () => {
  const parts = ['enum mode_e { IDLE, RUN, STOP }', 'struct cfg_s { rand bit[8] lanes; rand mode_e mode; }', 'function void send(bit[8] w, mode_e m);'];
  for (let i = 0; i < 200; i++) {
    parts.push(`component c${i}_c {
  cfg_s cfg;
  action a${i}_a {
    rand mode_e m;
    rand bit[8] n;
    constraint { n > 2; m != STOP; }
    exec post_solve {
      send(n, m);
      if (m == RUN) { n = n + cfg.lanes; }
    }
  }
}`);
  }
  const text = parts.join('\n');
  const at = text.indexOf('send(n, m);', text.indexOf('component c100_c')) + 'send(n, '.length;
  const s = await setup(text.slice(0, at) + '‸' + text.slice(at));
  s.engine.complete(s.file, s.offset); // warm up
  const t0 = performance.now();
  const items = s.engine.complete(s.file, s.offset).items;
  const ms = performance.now() - t0;
  assert.deepEqual(items.slice(0, 3).map((i) => i.label), ['IDLE', 'RUN', 'STOP']);
  assert.ok(ms < 400, `${ms.toFixed(0)} ms`); // about 50 ms on a laptop; the bound leaves room for slow machines
});

test('the keyword tables match the grammar (where the generated grammar is present)', { skip: !fs.existsSync(path.join(__dirname, '..', '..', '..', 'src', 'grammar', 'treesitter', 'src', 'grammar.json')) && 'no generated grammar' }, () => {
  const g = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'grammar', 'treesitter', 'src', 'grammar.json'), 'utf8')) as { rules: Record<string, Rule> };
  for (const [rule, words] of Object.entries(RULE_KEYWORDS)) {
    assert.deepEqual([...firstKeywords(g.rules, rule)].sort(), [...words].sort(), rule);
  }
});

interface Rule {
  type: string;
  value?: string;
  name?: string;
  members?: Rule[];
  content?: Rule;
}

/** The keywords that can start a rule (the error-recovery `misplaced` rules left out). */
function firstKeywords(rules: Record<string, Rule>, start: string): Set<string> {
  const memo = new Map<string, { kw: Set<string>; nullable: boolean }>();
  const first = (r: Rule): { kw: Set<string>; nullable: boolean } => {
    switch (r.type) {
      case 'STRING':
        return { kw: /^[a-z_]+$/.test(r.value!) ? new Set([r.value!]) : new Set(), nullable: false };
      case 'BLANK':
        return { kw: new Set(), nullable: true };
      case 'SYMBOL': {
        if (r.name!.includes('misplaced')) return { kw: new Set(), nullable: false };
        const known = memo.get(r.name!);
        if (known) return known;
        memo.set(r.name!, { kw: new Set(), nullable: false });
        const f = rules[r.name!] ? first(rules[r.name!]!) : { kw: new Set<string>(), nullable: false };
        memo.set(r.name!, f);
        return f;
      }
      case 'SEQ': {
        const kw = new Set<string>();
        for (const m of r.members!) {
          const f = first(m);
          f.kw.forEach((k) => kw.add(k));
          if (!f.nullable) return { kw, nullable: false };
        }
        return { kw, nullable: true };
      }
      case 'CHOICE': {
        const kw = new Set<string>();
        let nullable = false;
        for (const m of r.members!) {
          const f = first(m);
          f.kw.forEach((k) => kw.add(k));
          nullable ||= f.nullable;
        }
        return { kw, nullable };
      }
      case 'REPEAT':
        return { ...first(r.content!), nullable: true };
      default:
        return r.content ? first(r.content) : { kw: new Set(), nullable: false };
    }
  };
  return first({ type: 'SYMBOL', name: start }).kw;
}
