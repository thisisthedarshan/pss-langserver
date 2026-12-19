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
 * Tests of the core library sources (src/index/coreLibrary.ts): they parse
 * cleanly, declare what the standard's API names, document every type and
 * function, and resolve from user files that import them.
 */

import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { getParser } from '../walker/helpers';
import { summarize } from '../../src/walker/pssWalker';
import { lineCol, type FileSummary } from '../../src/walker/summary';
import { CORE_LIBRARY, coreText, isCorePath } from '../../src/index/coreLibrary';
import { check, project } from './harness';
import { symKey } from '../../src/index/projectIndex';

async function summaries(): Promise<{ path: string; text: string; s: FileSummary }[]> {
  const p = await getParser();
  return CORE_LIBRARY.map((f) => ({ ...f, s: summarize(p.parse(f.text), f.text) }));
}

test('core library: every file parses without a diagnostic', async () => {
  for (const f of await summaries()) {
    const msgs = f.s.diagnostics.map((d) => `${f.path}:${lineCol(f.s, d.start).line + 1} ${d.message}`);
    assert.deepEqual(msgs, []);
  }
});

test('core library: the packages and names of the standard API', async () => {
  const all = await summaries();
  const names = (pkg: string) => {
    const f = all.find((x) => x.path.endsWith(pkg + '.pss'))!;
    return new Set(f.s.decls.filter((d) => f.s.scopes[d.scope]!.kind === 'package').map((d) => d.name));
  };
  const expect = (pkg: string, wanted: string[]) => {
    const have = names(pkg);
    assert.deepEqual(wanted.filter((n) => !have.has(n)), [], `${pkg} is missing names`);
  };
  expect('std_pkg', [
    'endianness_e', 'packed_s', 'sizeof_s', 'format', 'print', 'message_verbosity_e', 'message', 'file_handle_t', 'nullfilehandle',
    'file_option_e', 'file_open', 'file_close', 'file_exists', 'file_write', 'file_read', 'file_write_lines', 'file_read_lines',
    'error', 'fatal', 'urandom', 'urandom_range', 'float_base_s', 'float32_s', 'float64_s', 'log', 'log10', 'exp', 'sqrt', 'pow',
    'round', 'floor', 'ceil', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'hypot', 'sinh', 'cosh', 'tanh', 'asinh',
    'acosh', 'atanh', 'float_mantissa', 'float_exponent', 'float_sign', 'to_float', 'code_doc', 'doc',
  ]);
  expect('executor_pkg', [
    'executor_trait_s', 'empty_executor_trait_s', 'target_language_e', 'target_execution_unit_c', 'executor_base_c', 'executor_c',
    'executor_group_c', 'executor_claim_s', 'executor', 'set_executor',
  ]);
  expect('addr_reg_pkg', [
    'addr_space_base_c', 'addr_trait_s', 'empty_addr_trait_s', 'addr_handle_t', 'contiguous_addr_space_c', 'transparent_addr_space_c',
    'addr_space_group_c', 'addr_region_base_s', 'addr_region_s', 'transparent_addr_region_s', 'alloc_access_mode_e',
    'alloc_share_mode_e', 'alloc_skip_mode_e', 'alloc_base_mode_s', 'addr_claim_base_s', 'addr_claim_s', 'transparent_addr_claim_s',
    'nullhandle', 'sized_addr_handle_s', 'make_handle_from_claim', 'make_handle_from_handle', 'mem_access_desc_s', 'addr_value',
    'addr_value_solve', 'addr_value_abs', 'get_tag', 'read8', 'read16', 'read32', 'read64', 'write8', 'write16', 'write32', 'write64',
    'read_bytes', 'write_bytes', 'read_struct', 'write_struct', 'reg_base_c', 'reg_sized_c', 'reg_access', 'reg_c', 'node_s',
    'use_symbolic_reg_names', 'reg_group_c',
  ]);
  expect('sync_pkg', ['channel_c']);
});

test('core library: every package-level declaration and every type member function is documented', async () => {
  const undocumented: string[] = [];
  for (const f of await summaries()) {
    for (const d of f.s.decls) {
      const where = f.s.scopes[d.scope]!.kind;
      const wanted = (where === 'package' && d.kind !== 'packageAlias') || d.kind === 'function';
      if (wanted && !d.doc) undocumented.push(`${f.path} ${d.kind} ${d.name}`);
    }
  }
  assert.deepEqual(undocumented, []);
});

test('core library: paths and texts', () => {
  for (const f of CORE_LIBRARY) {
    assert.ok(isCorePath(f.path));
    assert.equal(coreText(f.path), f.text);
  }
  assert.equal(isCorePath('/work/std_pkg.pss'), false);
  // The alignment domain lists the 64 powers of two.
  const addr = coreText('pss-core:addr_reg_pkg.pss')!;
  assert.match(addr, /64'd2\*\*0, 64'd2\*\*1, .*64'd2\*\*63\] alignment/);
});

test('core library: names resolve from user code, through imports, extensions and supertypes', async () => {
  const p = await project({
    'user.pss': `
import std_pkg::*;
import addr_reg_pkg::*;
import executor_pkg::*;
import sync_pkg::*;
struct my_trait_s : executor_trait_s /*=core*/ { rand int core_id /*#core_id*/; }
resource my_core_r : executor_claim_s /*=core*/ <my_trait_s> {
  constraint trait /*=core*/ .core_id /*=core_id*/ == instance_id /*=builtin:instance_id*/;
}
component pss_top {
  transparent_addr_space_c /*=core*/ <> mem;
  channel_c /*=core*/ <int> done;
  exec init_down {
    transparent_addr_region_s /*=core*/ <> r;
    r.addr /*=core*/ = 0x1000;
    r.size /*=core*/ = 0x100;
    addr_handle_t /*=core*/ h = mem.add_region /*=core*/ (r);
    message /*=core*/ (message_verbosity_e::LOW /*=low*/, "region at %d", addr_value /*=core*/ (h));
    message (LOW /*=low*/, "an enum item by the expected type, which the hook supplies");
    executor /*=core*/ ().read32 /*=core*/ (h);
    done.try_put /*=core*/ (1);
  }
}
`,
  }, { core: true });
  // The expected type of an argument (8.4.3) comes from the typer; here a stand-in hook.
  const verbosity = p.index.packageMembers('std_pkg').get('message_verbosity_e')![0]!;
  const low = p.resolver.typeMember(verbosity, 'LOW', { file: verbosity.file, scope: 0, offset: 0 })[0]!;
  p.tags.set('low', low);
  p.names.set(symKey(low), 'low');
  p.resolver.expectedEnum = (file, row) => {
    const s = p.index.file(file)!.summary;
    return s.strings[s.refs.name[row]!] === 'LOW' ? verbosity : undefined;
  };
  const bad = check(p);
  assert.deepEqual(bad, [], '\n' + bad.join('\n'));
});
