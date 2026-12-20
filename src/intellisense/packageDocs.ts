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
 * Hover text for the packages of the PSS core library (Clause 21, Annex C):
 * what each is for, what it holds, and where the LRM describes it.
 */

export interface PackageDoc {
  what: string;
  /** Groups of members: a label and the names. */
  holds: [string, string][];
  lrm: string;
}

export const CORE_PACKAGES: Record<string, PackageDoc> = {
  std_pkg: {
    what: 'The standard utilities every PSS tool provides, with no file to include: printing and string formatting, files, error reporting, random numbers, floating-point math, data layout, and the documentation annotations.',
    holds: [
      ['Output and formatting', '`message` (with a `message_verbosity_e` level), `print`, `format`'],
      ['Files', '`file_open`, `file_close`, `file_exists`, `file_read`, `file_write`, `file_read_lines`, `file_write_lines`'],
      ['Errors', '`error`, `fatal`'],
      ['Random numbers', '`urandom`, `urandom_range`'],
      ['Floating point', '`sqrt`, `pow`, `exp`, `log`, `log10`, `round`, `floor`, `ceil`, trigonometric and hyperbolic functions, `to_float`'],
      ['Data layout', '`packed_s`, `endianness_e`, `sizeof_s`'],
      ['Annotations', '`@doc`, `@code_doc`'],
    ],
    lrm: '21.1 to 21.6, Annex C.1',
  },
  executor_pkg: {
    what: 'Executors: the agents (cores, threads, devices) that run the target code of actions, the traits that describe them, how an action claims one, and the target execution units that say which file and language target code is written in.',
    holds: [
      ['Executors', '`executor_base_c`, `executor_c<TRAIT>`, `executor_group_c<TRAIT>`'],
      ['Claims and traits', '`executor_claim_s<TRAIT>`, `executor_trait_s`, `empty_executor_trait_s`'],
      ['Target code', '`target_execution_unit_c`, `target_language_e`'],
    ],
    lrm: '21.7, 21.8, Annex C.2',
  },
  addr_reg_pkg: {
    what: 'Memory and registers: address spaces and the regions they are made of, claims that allocate from them, address handles, reads and writes of memory, and register models with their groups.',
    holds: [
      ['Address spaces', '`contiguous_addr_space_c`, `transparent_addr_space_c`, `addr_space_group_c`, regions `addr_region_s`, `transparent_addr_region_s`'],
      ['Allocation', '`addr_claim_s`, `transparent_addr_claim_s`, and the `alloc_*` modes'],
      ['Handles and access', '`addr_handle_t`, `make_handle_from_claim`, `addr_value`, `read8`…`read64`, `write8`…`write64`, `read_bytes`, `write_bytes`, `read_struct`, `write_struct`'],
      ['Registers', '`reg_c<R, ACC, SZ>`, `reg_group_c`, `reg_access`, with `read`, `write`, `read_val`, `write_val`, `write_field`'],
    ],
    lrm: '21.10 to 21.14, Annex C.3',
  },
  sync_pkg: {
    what: 'Synchronization between target threads: a bounded channel that one thread puts values into and another gets them from.',
    holds: [['Channels', '`channel_c<T, DEPTH>` with `put`, `get`, `try_put`, `try_get`']],
    lrm: '21.9, Annex C.4',
  },
};
