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

/* Tests of line wrapping (src/format/wrap.ts). */

import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { fmt } from './helpers';

const lines = (...l: string[]): string => l.join('\n') + '\n';
const body = (...l: string[]): string => lines('component c {', '    function void f() {', ...l, '    }', '}');
const inner = (text: string): string[] => text.split('\n').slice(2, -3);

test('a long call breaks after ( and each comma, one indent past the function name', async () => {
  const r = await fmt(body('result = compute_checksum(buffer_address_register, buffer_length_in_bytes, seed);'), { wrapAt: 69 });
  assert.deepEqual(inner(r.text), [
    '        result = compute_checksum(',
    '                     buffer_address_register,',
    '                     buffer_length_in_bytes,',
    '                     seed);',
  ]);
  assert.equal((await fmt(r.text, { wrapAt: 69 })).text, r.text);
});

test('a method call anchors at the start of its path', async () => {
  const r = await fmt(body('sys_mem.add_region_with_attributes(first_region_handle, second_region_handle);'), { wrapAt: 69 });
  assert.deepEqual(inner(r.text), [
    '        sys_mem.add_region_with_attributes(',
    '            first_region_handle,',
    '            second_region_handle);',
  ]);
});

test('without a call, a long expression breaks before its lowest-precedence operators', async () => {
  const r = await fmt(body('ready = first_condition_flag && second_condition_flag || third_condition_flag_value;'), { wrapAt: 69 });
  assert.deepEqual(inner(r.text), [
    '        ready = first_condition_flag && second_condition_flag',
    '                || third_condition_flag_value;',
  ]);
  assert.equal((await fmt(r.text, { wrapAt: 69 })).text, r.text);
});

test('strings are never split and wrapAt 0 changes nothing', async () => {
  const long = '        message(NONE, "' + 'x'.repeat(80) + '");';
  assert.deepEqual(inner((await fmt(body(long), { wrapAt: 69 })).text), [
    '        message(',
    '            NONE,',
    '            "' + 'x'.repeat(80) + '");',
  ]);
  const wide = '        result = compute_checksum(buffer_address_register, buffer_length_in_bytes, seed);';
  assert.deepEqual(inner((await fmt(body(wide))).text), [wide]);
});

test('with a parse error, wrapping makes one pass and the unreadable rows stay as written', async () => {
  const src = 'struct s {\n   rand bi a;\n\n     covergroup {\n        coverpoint a {\n            ilgal_bins illegal_vals = [78];\n        }\n     } cs23;\n}\n';
  const r = await fmt(src, { wrapAt: 69, tabspaces: 2 });
  assert.ok(r.text.split('\n').includes('     } cs23;'), r.text);
});
