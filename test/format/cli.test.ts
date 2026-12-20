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

/* Tests of the pss-format command line (src/format-cli.ts). */

import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { main } from '../../src/format-cli';

async function run(argv: string[]): Promise<{ code: number; out: string; err: string }> {
  let out = '', err = '';
  const code = await main(argv, { write: (s: string) => (out += s) }, { write: (s: string) => (err += s) });
  return { code, out, err };
}

function folder(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pssfmt-cli-'));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}

const UGLY = 'component c\n{\nint a=1;\n}\n';

test('prints one file; --check lists files to change and exits 1; --write rewrites', async () => {
  const root = folder({ 'a.pss': UGLY, 'b.pss': 'component d {\n    int b;\n}\n' });
  try {
    const a = path.join(root, 'a.pss'), b = path.join(root, 'b.pss');
    assert.deepEqual(await run([a]), { code: 0, out: 'component c {\n    int a = 1;\n}\n', err: '' });
    assert.deepEqual(await run(['--check', a, b]), { code: 1, out: `${a}\n`, err: '' });
    assert.equal((await run(['--write', a, b])).code, 0);
    assert.equal(fs.readFileSync(a, 'utf8'), 'component c {\n    int a = 1;\n}\n');
    assert.deepEqual(await run(['--check', a, b]), { code: 0, out: '', err: '' });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('options: nearest .pss-format.json, then --config, then flags win', async () => {
  const root = folder({ '.pss-format.json': '{"tabspaces": 2}', 'sub/a.pss': UGLY, 'other.json': '{"tabspaces": 3}' });
  try {
    const a = path.join(root, 'sub', 'a.pss');
    assert.equal((await run([a])).out, 'component c {\n  int a = 1;\n}\n');
    assert.equal((await run(['--config', path.join(root, 'other.json'), a])).out, 'component c {\n   int a = 1;\n}\n');
    assert.equal((await run(['--tabspaces', '8', a])).out, 'component c {\n        int a = 1;\n}\n');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('bad options and unreadable files exit 2', async () => {
  assert.equal((await run(['--tabspaces', 'x', 'a.pss'])).code, 2);
  assert.equal((await run(['--align-scope', 'all', 'a.pss'])).code, 2);
  assert.equal((await run(['--bogus', 'a.pss'])).code, 2);
  assert.equal((await run([])).code, 2);
  assert.equal((await run(['a.pss', 'b.pss'])).code, 2);
  assert.match((await run(['--config', '/nonexistent/x.json', 'a.pss'])).err, /x\.json/);
  const missing = await run(['/nonexistent/a.pss']);
  assert.equal(missing.code, 2);
  assert.equal((await run(['--help'])).code, 0);
});
