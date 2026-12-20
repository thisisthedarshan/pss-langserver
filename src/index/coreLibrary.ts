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
 * The PSS core library (std_pkg, executor_pkg, addr_reg_pkg, sync_pkg) as
 * read-only sources the index treats like project files, so its types,
 * functions and constants resolve, complete and show documentation without
 * being in the project. The declarations follow the API the standard defines
 * (its Annex C); the layout and the documentation comments are written here.
 * Values the standard leaves to the tool (sizes, null handles) have no
 * initializer.
 */

import type { PssParser } from '../walker/parser';
import { summarize } from '../walker/pssWalker';
import type { FileId, ProjectIndex } from './projectIndex';

/** The scheme of core library paths: `pss-core:std_pkg.pss`. */
export const CORE_SCHEME = 'pss-core:';

export const isCorePath = (path: string): boolean => path.startsWith(CORE_SCHEME);

const ALIGNMENTS = Array.from({ length: 64 }, (_, i) => `64'd2**${i}`).join(', ');

const STD_PKG = String.raw`/**
 * @file Standard utilities: messages, formatting, files, random numbers,
 * floating-point math, packing, and documentation annotations.
 */
package std_pkg {

  /** Byte order of a packed struct. */
  enum endianness_e {
    /** Fields fill the packed register from its least significant bit, and it is stored low byte first (the default). */
    LITTLE_ENDIAN,
    /** Fields fill the packed register from its most significant bit, and it is stored high byte first. */
    BIG_ENDIAN
  };

  /**
   * Base of structs whose fields are packed into consecutive bits.
   * @tparam e the byte order of the packed layout
   */
  struct packed_s<endianness_e e = LITTLE_ENDIAN> { };

  /**
   * The storage size of a type.
   * @tparam T the type to measure
   */
  struct sizeof_s<type T> {
    /** Bytes needed to store a value of T (set by the tool). */
    static const int nbytes;
    /** Bits needed to store a value of T (set by the tool). */
    static const int nbits;
  };

  /**
   * Formats a string, printf-style. Solve platform only.
   * @param format_str the format, with % conversions
   * @param args the values to convert
   * @return the formatted text
   */
  solve pure function string format(string format_str, type... args);

  /**
   * Prints formatted text. Solve platform only.
   * @param format_str the format, with % conversions
   * @param args the values to convert
   */
  solve function void print(string format_str, type... args);

  /** How much detail a message carries; the tool decides which levels are shown. */
  enum message_verbosity_e {
    /** Not verbose: a critical message, issued at every run verbosity. */
    NONE,
    /** An important message, issued unless the run's verbosity is NONE. */
    LOW,
    /** A message of ordinary detail, issued when the run's verbosity is MEDIUM or above. */
    MEDIUM,
    /** A detailed message, issued when the run's verbosity is HIGH or FULL. */
    HIGH,
    /** The most verbose: extra detail, issued only when the run's verbosity is FULL. */
    FULL
  };

  /**
   * Reports a message at a verbosity level.
   * @param vrb_level the message's verbosity
   * @param format_str the format, with % conversions
   * @param args the values to convert
   */
  function void message(message_verbosity_e vrb_level, string format_str, type... args);

  /** An open file. */
  typedef chandle file_handle_t;

  /** The handle of no file (set by the tool). */
  static const file_handle_t nullfilehandle;

  /** How file_open opens a file. */
  enum file_option_e {
    /** Open for writing; an existing file is emptied first. */
    TRUNCATE,
    /** Open for writing at the end of the file, keeping what is there. */
    APPEND,
    /** Open for reading. */
    READ
  };

  /**
   * Opens a file. Solve platform only.
   * @param filename the file's path
   * @param opt truncate, append, or read
   * @return the handle of the open file
   */
  solve function file_handle_t file_open(string filename, file_option_e opt);

  /**
   * Closes a file opened by file_open. Solve platform only.
   * @param file_handle the file to close
   */
  solve function void file_close(file_handle_t file_handle);

  /**
   * Whether a file exists. Solve platform only.
   * @param filename the file's path
   * @return true if it exists
   */
  solve function bool file_exists(string filename);

  /**
   * Writes formatted text to an open file. Solve platform only.
   * @param file_handle the file
   * @param format_str the format, with % conversions
   * @param args the values to convert
   */
  solve function void file_write(file_handle_t file_handle, string format_str, type... args);

  /**
   * Reads from an open file. Solve platform only.
   * @param file_handle the file
   * @param size characters to read; -1 reads to the end
   * @return the text read
   */
  solve function string file_read(file_handle_t file_handle, int size = -1);

  /**
   * Writes lines to a file. Solve platform only.
   * @param filename the file's path
   * @param lines the lines to write
   * @param opt truncate or append
   */
  solve function void file_write_lines(string filename, list<string> lines, file_option_e opt);

  /**
   * Reads a file as lines. Solve platform only.
   * @param filename the file's path
   * @return the file's lines
   */
  solve function list<string> file_read_lines(string filename);

  /**
   * Reports an error.
   * @param format_str the format, with % conversions
   * @param args the values to convert
   */
  function void error(string format_str, type... args);

  /**
   * Reports a fatal error and ends the test.
   * @param status the exit status
   * @param format_str the format, with % conversions
   * @param args the values to convert
   */
  function void fatal(int status, string format_str, type... args);

  /** A uniformly distributed random 32-bit value. */
  function bit[32] urandom();

  /**
   * A uniformly distributed random value in a range.
   * @param min the lowest value
   * @param max the highest value
   */
  function bit[32] urandom_range(bit[32] min, bit[32] max);

  /**
   * Storage layout of a floating-point value.
   * @tparam Wm mantissa width in bits
   * @tparam We exponent width in bits
   * @tparam E byte order
   */
  struct float_base_s<int Wm, int We, endianness_e E = LITTLE_ENDIAN> : packed_s<E> {
    rand bit[Wm] mantissa;
    rand bit[We] exponent;
    rand bit sign;
  }

  /** Storage of a single-precision value. */
  typedef float_base_s<23, 8> float32_s;

  /** Storage of a double-precision value. */
  typedef float_base_s<52, 11> float64_s;

  /** Natural logarithm. */
  pure function float64 log(float64 x);
  /** Base-10 logarithm. */
  pure function float64 log10(float64 x);
  /** e raised to x. */
  pure function float64 exp(float64 x);
  /** Square root. */
  pure function float64 sqrt(float64 x);
  /** x raised to y. */
  pure function float64 pow(float64 x, float64 y);
  /** Nearest integral value. */
  pure function float64 round(float64 x);
  /** Largest integral value not above x. */
  pure function float64 floor(float64 x);
  /** Smallest integral value not below x. */
  pure function float64 ceil(float64 x);
  /** Sine (radians). */
  pure function float64 sin(float64 x);
  /** Cosine (radians). */
  pure function float64 cos(float64 x);
  /** Tangent (radians). */
  pure function float64 tan(float64 x);
  /** Arc sine. */
  pure function float64 asin(float64 x);
  /** Arc cosine. */
  pure function float64 acos(float64 x);
  /** Arc tangent. */
  pure function float64 atan(float64 x);
  /** Arc tangent of y/x, using the signs of both for the quadrant. */
  pure function float64 atan2(float64 y, float64 x);
  /** Length of the hypotenuse: sqrt(x*x + y*y). */
  pure function float64 hypot(float64 x, float64 y);
  /** Hyperbolic sine. */
  pure function float64 sinh(float64 x);
  /** Hyperbolic cosine. */
  pure function float64 cosh(float64 x);
  /** Hyperbolic tangent. */
  pure function float64 tanh(float64 x);
  /** Inverse hyperbolic sine. */
  pure function float64 asinh(float64 x);
  /** Inverse hyperbolic cosine. */
  pure function float64 acosh(float64 x);
  /** Inverse hyperbolic tangent. */
  pure function float64 atanh(float64 x);

  /** The mantissa bits of a double-precision value. */
  pure function bit[52] float_mantissa(float64 fv);
  /** The exponent bits of a double-precision value. */
  pure function bit[11] float_exponent(float64 fv);
  /** The sign bit of a double-precision value. */
  pure function bit float_sign(float64 fv);

  /**
   * Builds a double-precision value from its bits.
   * @param mantissa the mantissa bits
   * @param exp the exponent bits
   * @param sign the sign bit
   */
  pure function float64 to_float(bit[52] mantissa, bit[11] exp, bit sign);

  /** Documentation of generated code. */
  annotation code_doc {
    string text;
  }

  /** Documentation of a model element. */
  annotation doc {
    string text;
  }
}
`;

const EXECUTOR_PKG = String.raw`/**
 * @file Executors: the units that run target code, their traits, groups,
 * and claims.
 */
package executor_pkg {

  /** Base of executor traits, the properties an executor offers or an action asks for. */
  struct executor_trait_s { };

  /** A trait with no properties. */
  struct empty_executor_trait_s : executor_trait_s { };

  /** The language of generated target code. */
  enum target_language_e {
    /** Generate C code. */
    C,
    /** Generate C++ code. */
    CPP,
    /** Generate SystemVerilog code. */
    SV
  };

  /** A unit of generated target code: its file and language. */
  component target_execution_unit_c {
    /** Sets the file the unit's code goes to. Solve platform only. */
    solve function void set_filename(string filename);
    /** The file the unit's code goes to. Solve platform only. */
    solve function string get_filename();
    /** Sets the unit's language. Solve platform only. */
    solve function void set_target_language(target_language_e lang);
    /** The unit's language. Solve platform only. */
    solve function target_language_e get_target_language();
  }

  /** Base of executors. */
  component executor_base_c {
    /** The executor's target-side context. */
    target function chandle get_context();
    /** Assigns the execution unit the executor's code goes to. Solve platform only. */
    solve function void set_target_execution_unit(ref target_execution_unit_c target_execution_unit);
    /** The execution unit the executor's code goes to. Solve platform only. */
    solve function ref target_execution_unit_c get_target_execution_unit();
  }

  /**
   * An executor with a trait.
   * @tparam TRAIT the executor's trait type
   */
  component executor_c<struct TRAIT : executor_trait_s = empty_executor_trait_s> : executor_base_c {
    /** The properties of this executor. */
    TRAIT trait;
  };

  /**
   * A group of executors that actions can be assigned to.
   * @tparam TRAIT the trait type of the group's executors
   */
  component executor_group_c<struct TRAIT : executor_trait_s = empty_executor_trait_s> {
    /** Adds an executor to the group. Solve platform only. */
    solve function void add_executor(ref executor_c<TRAIT> exe);
  };

  /**
   * An action's claim of an executor with a matching trait.
   * @tparam TRAIT the trait type asked for
   */
  struct executor_claim_s<struct TRAIT : executor_trait_s = empty_executor_trait_s> {
    /** The properties asked for. */
    rand TRAIT trait;
  };

  /** The executor running the current code. */
  function ref executor_base_c executor();

  /** Sets the executor of the current code. */
  function void set_executor(ref executor_base_c xtr);
}
`;

const MEM_ACCESS = 'const mem_access_desc_s mem_access_desc = {}';

const ADDR_REG_PKG = String.raw`/**
 * @file Address spaces, regions, claims and handles, memory access, and
 * registers.
 */
package addr_reg_pkg {
  import std_pkg::*;
  import executor_pkg::*;

  /** Base of address spaces. */
  component addr_space_base_c { };

  /** Base of address region traits. */
  struct addr_trait_s { };

  /** A trait with no properties. */
  struct empty_addr_trait_s : addr_trait_s { };

  /** A handle to a location in an address space. */
  typedef chandle addr_handle_t;

  /**
   * An address space of one contiguous range of addresses.
   * @tparam TRAIT the trait type of its regions
   */
  component contiguous_addr_space_c<struct TRAIT : addr_trait_s = empty_addr_trait_s> : addr_space_base_c {
    /**
     * Adds a region claims can be allocated from. Solve platform only.
     * @param r the region
     * @return a handle to the region's start
     */
    solve function addr_handle_t add_region(addr_region_s<TRAIT> r);

    /**
     * Adds a region claims are not allocated from, such as registers. Solve platform only.
     * @param r the region
     * @return a handle to the region's start
     */
    solve function addr_handle_t add_nonallocatable_region(addr_region_s<> r);

    /** Whether each address names one byte. */
    bool byte_addressable = true;
  };

  /**
   * A contiguous address space whose addresses are known when solving.
   * @tparam TRAIT the trait type of its regions
   */
  component transparent_addr_space_c<struct TRAIT : addr_trait_s = empty_addr_trait_s> : contiguous_addr_space_c<TRAIT> { };

  /** A group of address spaces. */
  component addr_space_group_c {
    /** Adds an address space to the group. */
    function void add_addr_space(ref addr_space_base_c address_space);
  }

  /** Base of address regions. */
  struct addr_region_base_s {
    /** The region's size in bytes. */
    bit[64] size;
    /** A name for the region. */
    string tag;
  };

  /**
   * An address region with a trait.
   * @tparam TRAIT the region's trait type
   */
  struct addr_region_s<struct TRAIT : addr_trait_s = empty_addr_trait_s> : addr_region_base_s {
    /** The region's properties. */
    TRAIT trait;
  };

  /**
   * An address region at a known address.
   * @tparam TRAIT the region's trait type
   */
  struct transparent_addr_region_s<struct TRAIT : addr_trait_s = empty_addr_trait_s> : addr_region_s<TRAIT> {
    /** The region's start address. */
    bit[64] addr;
  };

  /** Whether a claim's memory may be shared with other claims. */
  enum alloc_access_mode_e {
    /** The claim's memory is used by this claim alone. */
    EXCLUSIVE,
    /** The claim's memory may also be given to other shared claims. */
    SHARED
  };
  /** How shared claims are placed relative to each other. */
  enum alloc_share_mode_e {
    /** No further requirement: the claim may share memory with other shared claims in any way, or none. */
    RANDOM,
    /** The claim overlaps every other OVERLAP claim with the same tag (the tag must be 0 or more). */
    OVERLAP,
    /** The claim gets the same address as every other shared claim with the same tag (the tag must be 0 or more). */
    SAME_ADDRESS
  };
  /** Whether a claim is allocated at all. */
  enum alloc_skip_mode_e {
    /** The claim is allocated (the default). */
    DONT_SKIP,
    /** The claim is void: allocation may ignore it. Used to allocate a claim only under some condition. */
    SKIP
  };

  /** How a claim is allocated. */
  struct alloc_base_mode_s {
    /** Exclusive or shared; exclusive by default. */
    rand alloc_access_mode_e access;
    constraint default access == EXCLUSIVE;
    /** Placement of shared claims; random by default. */
    rand alloc_share_mode_e sharing;
    constraint default sharing == RANDOM;
    /** Region skipping; none by default. */
    rand alloc_skip_mode_e skipping;
    constraint default skipping == DONT_SKIP;
    /** A tag matching claims to share with; -1 by default. */
    rand int tag;
    constraint default tag == -1;
  };

  /** Base of address claims. */
  struct addr_claim_base_s {
    /** The claim's size in bytes. */
    rand bit[64] size;
    /** Whether the memory stays claimed after the claiming action. */
    rand bool permanent;
    constraint default permanent == false;
  };

  /**
   * A claim of memory from an address space.
   * @tparam TRAIT the trait asked of the region
   * @tparam ALLOC_MODE how the claim is allocated
   */
  struct addr_claim_s<struct TRAIT : addr_trait_s = empty_addr_trait_s, struct ALLOC_MODE : alloc_base_mode_s = alloc_base_mode_s> : addr_claim_base_s {
    /** The properties asked of the region. */
    rand TRAIT trait;
    /** The claim's alignment in bytes, a power of two. */
    rand bit[64] in [${ALIGNMENTS}] alignment;
    /** How the claim is allocated. */
    rand ALLOC_MODE alloc_mode;
  };

  /**
   * A claim whose address is known when solving.
   * @tparam TRAIT the trait asked of the region
   * @tparam ALLOC_MODE how the claim is allocated
   */
  struct transparent_addr_claim_s<struct TRAIT : addr_trait_s = empty_addr_trait_s, struct ALLOC_MODE : alloc_base_mode_s = alloc_base_mode_s> : addr_claim_s<TRAIT, ALLOC_MODE> {
    /** The claim's start address. */
    rand bit[64] addr;
  }

  /** The handle of no location (set by the tool). */
  const addr_handle_t nullhandle;

  /**
   * An address handle with the size and placement of a packed field.
   * @tparam SZ the field's size in bits
   * @tparam lsb the bit the field starts at
   * @tparam e byte order
   */
  struct sized_addr_handle_s<int SZ, int lsb = 0, endianness_e e = LITTLE_ENDIAN> : packed_s<e> {
    addr_handle_t hndl;
  };

  /**
   * A handle to a claim's memory.
   * @param claim the claim
   * @param offset bytes from the claim's start
   * @param sub whether the handle is to a part of the claim
   */
  function addr_handle_t make_handle_from_claim(addr_claim_base_s claim, bit[64] offset = 0, bool sub = false);

  /**
   * A handle at an offset from another handle.
   * @param handle the base handle
   * @param offset bytes from the base
   * @param sub whether the handle is to a part of the base's memory
   */
  function addr_handle_t make_handle_from_handle(addr_handle_t handle, bit[64] offset, bool sub = false);

  /** Properties of a memory access, extended by tools and users. */
  struct mem_access_desc_s { }

  /**
   * The address a handle points to, on the target.
   * @param hndl the handle
   * @param mem_access_desc access properties
   */
  target function bit[64] addr_value(addr_handle_t hndl, ${MEM_ACCESS});

  /**
   * The address a handle points to, when solving. Solve platform only.
   * @param hndl the handle
   * @param mem_access_desc access properties
   */
  solve function bit[64] addr_value_solve(addr_handle_t hndl, ${MEM_ACCESS});

  /**
   * Whether a handle's address is known when solving. Solve platform only.
   * @param hndl the handle
   * @param mem_access_desc access properties
   */
  solve function bool addr_value_abs(addr_handle_t hndl, ${MEM_ACCESS});

  /** The tag of the region a handle points into. */
  function string get_tag(addr_handle_t hndl);

  /** Reads 8 bits at a handle. */
  target function bit[8] read8(addr_handle_t hndl, ${MEM_ACCESS});
  /** Reads 16 bits at a handle. */
  target function bit[16] read16(addr_handle_t hndl, ${MEM_ACCESS});
  /** Reads 32 bits at a handle. */
  target function bit[32] read32(addr_handle_t hndl, ${MEM_ACCESS});
  /** Reads 64 bits at a handle. */
  target function bit[64] read64(addr_handle_t hndl, ${MEM_ACCESS});
  /** Writes 8 bits at a handle. */
  target function void write8(addr_handle_t hndl, bit[8] data, ${MEM_ACCESS});
  /** Writes 16 bits at a handle. */
  target function void write16(addr_handle_t hndl, bit[16] data, ${MEM_ACCESS});
  /** Writes 32 bits at a handle. */
  target function void write32(addr_handle_t hndl, bit[32] data, ${MEM_ACCESS});
  /** Writes 64 bits at a handle. */
  target function void write64(addr_handle_t hndl, bit[64] data, ${MEM_ACCESS});

  /**
   * Reads bytes at a handle.
   * @param hndl the handle
   * @param data receives the bytes
   * @param size how many bytes
   * @param mem_access_desc access properties
   */
  target function void read_bytes(addr_handle_t hndl, list<bit[8]> data, int size, ${MEM_ACCESS});

  /**
   * Writes bytes at a handle.
   * @param hndl the handle
   * @param data the bytes
   * @param mem_access_desc access properties
   */
  target function void write_bytes(addr_handle_t hndl, list<bit[8]> data, ${MEM_ACCESS});

  /**
   * Reads a packed struct at a handle.
   * @param hndl the handle
   * @param packed_struct receives the value
   * @param mem_access_desc access properties
   */
  target function void read_struct(addr_handle_t hndl, struct packed_struct, ${MEM_ACCESS});

  /**
   * Writes a packed struct at a handle.
   * @param hndl the handle
   * @param packed_struct the value
   * @param mem_access_desc access properties
   */
  target function void write_struct(addr_handle_t hndl, struct packed_struct, ${MEM_ACCESS});

  /** Memory access through a given executor. */
  extend component executor_base_c {
    /** The address a handle points to, on this executor. */
    target function bit[64] addr_value(addr_handle_t hndl, ${MEM_ACCESS});
    /** The address a handle points to, when solving. Solve platform only. */
    solve function bit[64] addr_value_solve(addr_handle_t hndl, ${MEM_ACCESS});
    /** Whether a handle's address is known when solving. Solve platform only. */
    solve function bool addr_value_abs(addr_handle_t hndl, ${MEM_ACCESS});
    /** Reads 8 bits at a handle. */
    target function bit[8] read8(addr_handle_t hndl, ${MEM_ACCESS});
    /** Reads 16 bits at a handle. */
    target function bit[16] read16(addr_handle_t hndl, ${MEM_ACCESS});
    /** Reads 32 bits at a handle. */
    target function bit[32] read32(addr_handle_t hndl, ${MEM_ACCESS});
    /** Reads 64 bits at a handle. */
    target function bit[64] read64(addr_handle_t hndl, ${MEM_ACCESS});
    /** Writes 8 bits at a handle. */
    target function void write8(addr_handle_t hndl, bit[8] data, ${MEM_ACCESS});
    /** Writes 16 bits at a handle. */
    target function void write16(addr_handle_t hndl, bit[16] data, ${MEM_ACCESS});
    /** Writes 32 bits at a handle. */
    target function void write32(addr_handle_t hndl, bit[32] data, ${MEM_ACCESS});
    /** Writes 64 bits at a handle. */
    target function void write64(addr_handle_t hndl, bit[64] data, ${MEM_ACCESS});
    /** Reads bytes at a handle. */
    target function void read_bytes(addr_handle_t hndl, list<bit[8]> data, int size, ${MEM_ACCESS});
    /** Writes bytes at a handle. */
    target function void write_bytes(addr_handle_t hndl, list<bit[8]> data, ${MEM_ACCESS});
  };

  /** Base of registers. */
  pure component reg_base_c {
    /** The handle of the register's address. */
    function addr_handle_t get_handle();
  }

  /**
   * A register of a given size.
   * @tparam SZ the register's size in bits
   */
  pure component reg_sized_c<int SZ> : reg_base_c {
    /** Reads the register's value. */
    target function bit[SZ] read_val(${MEM_ACCESS});
    /** Writes the register's value. */
    target function void write_val(bit[SZ] r, ${MEM_ACCESS});
    /**
     * Writes the bits of a value selected by a mask, keeping the others.
     * @param mask the bits to write
     * @param val the value
     * @param mem_access_desc access properties
     */
    target function void write_val_masked(bit[SZ] mask, bit[SZ] val, ${MEM_ACCESS});
    /**
     * Writes one field, keeping the others.
     * @param name the field's name
     * @param val the field's value
     * @param mem_access_desc access properties
     */
    target function void write_field(string name, bit[SZ] val, ${MEM_ACCESS});
    /**
     * Writes several fields, keeping the others.
     * @param names the fields' names
     * @param vals their values, in the same order
     * @param mem_access_desc access properties
     */
    target function void write_fields(list<string> names, list<bit[SZ]> vals, ${MEM_ACCESS});
  }

  /** Which accesses a register allows. */
  enum reg_access {
    /** The register may be read and written. */
    READWRITE,
    /** The register may only be read. */
    READONLY,
    /** The register may only be written. */
    WRITEONLY
  };

  /**
   * A register whose value is a struct or integer type.
   * @tparam R the register's value type
   * @tparam ACC the accesses allowed
   * @tparam SZ the register's size in bits (by default the size of R)
   */
  pure component reg_c<type R, reg_access ACC = READWRITE, int SZ = (8 * sizeof_s<R>::nbytes)> : reg_sized_c<SZ> {
    /** Reads the register as a value of R. */
    target function R read(${MEM_ACCESS});
    /** Writes a value of R. */
    target function void write(R r, ${MEM_ACCESS});
    /**
     * Writes the fields of a value selected by a mask, keeping the others.
     * @param mask the fields to write
     * @param val the value
     * @param mem_access_desc access properties
     */
    target function void write_masked(R mask, R val, ${MEM_ACCESS});
  };

  /** One step of a path through a register group: an instance name and array index. */
  struct node_s {
    string name;
    int index;
  };

  /**
   * Whether register accesses use symbolic names. Solve platform only.
   * @param grp the register group
   * @param enable true for symbolic names
   */
  solve function void use_symbolic_reg_names(ref reg_group_c grp, bool enable);

  /** A group of registers and register groups at offsets from a base address. */
  pure component reg_group_c {
    /** The offset of an instance in the group. */
    pure function bit[64] get_offset_of_instance(string name);
    /** The offset of an element of an instance array in the group. */
    pure function bit[64] get_offset_of_instance_array(string name, int index);
    /** The offset of an instance reached by a path of instances. */
    pure function bit[64] get_offset_of_path(list<node_s> path);
    /** Sets the group's base address. Solve platform only. */
    solve function void set_handle(addr_handle_t addr);
    /** The handle of the group's base address. */
    function addr_handle_t get_handle();
    /** The mnemonic of an instance. Solve platform only. */
    solve pure function string get_mnemonic_of_instance(string name);
    /** The mnemonic of an element of an instance array. Solve platform only. */
    solve pure function string get_mnemonic_of_instance_array(string name, int index);
    /** The mnemonic of an instance reached by a path of instances. Solve platform only. */
    solve pure function string get_mnemonic_of_path(list<node_s> path);
    /** Sets the prefix of the group's mnemonics. Solve platform only. */
    solve function void set_mnemonic(string prefix);
  };
}
`;

const SYNC_PKG = String.raw`/**
 * @file Synchronization between target threads.
 */
package sync_pkg {

  /**
   * A bounded queue that target code uses to pass values between threads.
   * @tparam T the type of the values
   * @tparam DEPTH how many values it holds
   */
  component channel_c<type T, int DEPTH = 1> {
    /** Takes the next value, waiting until there is one. */
    target function T get();
    /** Adds a value, waiting until there is room. */
    target function void put(T t);
    /**
     * Takes the next value if there is one.
     * @param t receives the value
     * @return true if a value was taken
     */
    target function bool try_get(output T t);
    /**
     * Adds a value if there is room.
     * @param t the value
     * @return true if the value was added
     */
    target function bool try_put(T t);
  }
}
`;

/** The core library's files, in the order they are processed. */
export const CORE_LIBRARY: readonly { path: string; text: string }[] = [
  { path: CORE_SCHEME + 'std_pkg.pss', text: STD_PKG },
  { path: CORE_SCHEME + 'executor_pkg.pss', text: EXECUTOR_PKG },
  { path: CORE_SCHEME + 'addr_reg_pkg.pss', text: ADDR_REG_PKG },
  { path: CORE_SCHEME + 'sync_pkg.pss', text: SYNC_PKG },
];

/** The text of a core library file, by path. */
export function coreText(path: string): string | undefined {
  return CORE_LIBRARY.find((f) => f.path === path)?.text;
}

/** Adds the core library to an index, ahead of the project's files. */
export function addCoreLibrary(index: ProjectIndex, parser: PssParser): FileId[] {
  return CORE_LIBRARY.map((f, i) => index.setFile(f.path, summarize(parser.parse(f.text), f.text), i - CORE_LIBRARY.length));
}
