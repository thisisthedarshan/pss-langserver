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
 * What hover says about each PSS keyword: its syntax, what it does, the
 * LRM clause that defines it and, for statements and the most used
 * declarations, a short example. All wording and examples are this
 * project's own.
 */

export interface KeywordDoc {
  /** The forms it is written in, as PSS (one per line). */
  syntax: string;
  /** Where it is used: declaration, modifier, type, activity statement, ... */
  what: string;
  doc: string;
  lrm: string;
  example?: string;
}

const k = (syntax: string, what: string, doc: string, lrm: string, example?: string): KeywordDoc => ({ syntax, what, doc, lrm, ...(example ? { example } : {}) });

const ACT = 'activity statement';
const PROC = 'procedural statement';
const BOTH = 'activity and procedural statement';
const DECL = 'declaration';
const MOD = 'modifier';
const TYPE = 'data type';
const CONS = 'constraint';
const EXEC = 'exec block kind';
const COV = 'coverage';
const MON = 'monitor activity statement';

export const KEYWORDS: Record<string, KeywordDoc> = {
  // ---------------------------------------------------------------- packages and types
  package: k('package name { members }', DECL,
    'A namespace for types, functions and constants shared across the model. A package may be declared in several places; the parts merge into one.', '18.1',
    'package dma_pkg {\n  enum mode_e { SINGLE, BURST }\n  const int MAX_CH = 8;\n}'),
  import: k('import pkg::*;\nimport pkg::name;\nimport pkg as alias;', DECL,
    'Makes the members of a package visible without qualification: all of them (`::*`) or one. Also starts an imported (foreign) function or class.', '18.1.3, 20.4',
    'import std_pkg::*;        // message(), print(), ...\nimport dma_pkg::mode_e;   // just this one'),
  component: k('component name [ : base ] { members }', DECL,
    'A structural element: it owns actions, pools, functions and child components. The component tree is fixed before solving.', '9.1',
    'component dma_c {\n  pool [4] chan_r chans;\n  bind chans *;\n  action xfer_a { lock chan_r ch; }\n}'),
  action: k('action name [ : base ] { members }\nabstract action name { ... }', DECL,
    'A behavior that runs in a component. It holds rand fields, constraints, flow and resource references, exec blocks and, if compound, an activity.', '9.2',
    'action xfer_a {\n  rand bit[32] size;\n  constraint size in [64..4096];\n  exec body { /* drive it */ }\n}'),
  struct: k('struct name [ : base ] { members }', DECL, 'A plain data type with fields, constraints and exec blocks.', '7.8',
    'struct desc_s {\n  rand bit[32] src, dst;\n  constraint src != dst;\n}'),
  buffer: k('buffer name [ : base ] { members }', DECL,
    'A buffer flow object: data one action outputs and a later action inputs. The producer finishes before the consumer starts.', '9.3.1',
    'buffer mem_b { rand bit[32] addr; }\naction fill_a { output mem_b dst; }\naction use_a  { input  mem_b src; }'),
  stream: k('stream name [ : base ] { members }', DECL, 'A stream flow object: data passed between two actions that run at the same time.', '9.3.2',
    'stream pkt_s { rand bit[16] len; }'),
  state: k('state name [ : base ] { members }', DECL,
    'A state flow object: a system state actions read and change. A pool of states holds one at a time; `initial` and `prev` are built in.', '9.3.3',
    'state power_s { rand bool on; }'),
  resource: k('resource name [ : base ] { members }', DECL,
    'A resource object: something limited that actions `lock` (alone) or `share`. The pool size sets how many there are; `instance_id` is built in.', '9.4',
    'resource chan_r { }'),
  enum: k('enum name { ITEM [ = value ], ... }', DECL, 'An enumeration type: a set of named values.', '7.5',
    'enum speed_e { SLOW, FAST = 4, MAX }'),
  typedef: k('typedef type name;', DECL, 'Gives a type a new name.', '7.11', 'typedef bit[32] word_t;'),
  extend: k('extend action|component|struct|enum|... name { members }', DECL,
    'Adds members (fields, constraints, execs, activities, enum items) to a type declared elsewhere.', '17.2',
    'extend action xfer_a {\n  constraint size <= 1024;\n}'),
  override: k('override { type base with derived; instance path with derived; }', DECL,
    'Replaces a type by a subtype everywhere (`type`) or for chosen instances (`instance`).', '17.5',
    'override {\n  type xfer_a with fast_xfer_a;\n}'),
  monitor: k('monitor name [ : base ] { activity { ... } }', DECL,
    'A behavior that is observed rather than caused, described by a monitor activity; used for behavioral coverage.', '16'),
  covergroup: k('covergroup name ( type arg, ... ) { coverpoints; crosses }', DECL,
    'Coverage points and crosses sampled from fields.', '15.1',
    'covergroup size_cg (bit[32] size) {\n  coverpoint size { bins small = [1..64]; bins big = [65..4096]; }\n}'),
  coverpoint: k('[ label : ] coverpoint expression [ iff ( cond ) ] { bins ... }', COV, 'An expression whose values are counted into bins.', '15.3'),
  cross: k('[ label : ] cross point, point [ iff ( cond ) ] { ... }', COV, 'Coverage of the combinations of two or more coverage points.', '15.4'),
  bins: k('bins name [ [N] ] = [ values ];', COV, 'Coverage bins: which values count together.', '15.3.3'),
  ignore_bins: k('ignore_bins name = [ values ];', COV, 'Values left out of coverage.', '15.3.5'),
  illegal_bins: k('illegal_bins name = [ values ];', COV, 'Values that must not occur; seeing one is an error.', '15.3.6'),
  annotation: k('annotation name { fields }', DECL, 'An annotation type, attached to declarations with `@name(...)`.', '7.13'),
  // ---------------------------------------------------------------- fields and modifiers
  rand: k('rand type name;', MOD, 'The solver chooses the field\'s value, within its constraints.', '13.4.1', 'rand bit[8] burst;\nconstraint burst in [1, 4, 8, 16];'),
  static: k('static const type name = value;\nstatic function ...', MOD,
    'A member that belongs to the type, not to each instance: with `const`, a constant of the type; on a function, one not bound to an instance.', '9.1.6, 20.2'),
  const: k('const type name = value;', MOD, 'A constant: set where it is declared and never changed. On a function parameter, the function does not change it.', '7.1, 20.2.3'),
  input: k('input type name;', MOD, 'A flow object the action consumes. On a function parameter, a value passed in (the default).', '9.3.4, 20.2.2', 'action use_a { input mem_b src; }'),
  output: k('output type name;', MOD, 'A flow object the action produces. On a function parameter, a value passed back to the caller.', '9.3.4, 20.2.2', 'action fill_a { output mem_b dst; }'),
  inout: k('function void f(inout type name);', MOD, 'A function parameter passed in and back out. (Not a flow-object direction: use `input` or `output` there.)', '20.2.2'),
  lock: k('lock type name;', MOD, 'Claims a resource object for this action alone while it runs.', '9.4.2', 'action xfer_a { lock chan_r ch; }'),
  share: k('share type name;', MOD, 'Claims a resource object that other sharing actions may use at the same time.', '9.4.2', 'action peek_a { share bus_r bus; }'),
  pool: k('pool [ [ size ] ] type name;', DECL,
    'A pool of flow or resource objects in a component. For resources, the size is how many exist; actions are tied to it with `bind`.', '12.1',
    'pool [4] chan_r chans;\npool mem_b bufs;\nbind chans *;\nbind bufs *;'),
  bind: k('bind pool *;\nbind pool { action.field, ... };\nbind ref_a ref_b;  // in an activity', DECL,
    'Says which actions use a pool: `*` for every matching reference in this component and below, or a list. In an activity, ties flow objects of two traversals together.', '12.3, 11.9',
    'bind bufs *;\nbind chans { xfer_a.ch, copy_a.ch };'),
  public: k('public:', MOD, 'Members after it are visible from outside the type (the default).', '17.4'),
  protected: k('protected:', MOD, 'Members after it are visible only in the type and its subtypes.', '17.4'),
  private: k('private:', MOD, 'Members after it are visible only in the type itself.', '17.4'),
  abstract: k('abstract action name { ... }', MOD, 'The type cannot be traversed or instantiated itself; only its subtypes can.', '9.2.2'),
  pure: k('pure component name { ... }\npure function type name(...);', MOD,
    'A pure component has no per-instance state; a pure function has no side effects and depends only on its arguments.', '9.1.7, 20.2.6'),
  dynamic: k('dynamic constraint name { ... }', MOD, 'A constraint applied only where it is referenced by name, not always.', '13.2'),
  instance: k('instance path with type;', DECL, 'In an `override` block: replaces the type for the named instance only.', '17.5'),
  ref: k('ref type name', MOD, 'A reference to an object rather than a copy of it.', '7.10'),
  type: k('type T [ = default ]\ntype... args', TYPE, 'A generic type parameter of a template, or a function parameter of any type.', '10.3.2, 20.2.5'),
  // ---------------------------------------------------------------- data types
  bit: k('bit\nbit[N]\nbit[N] in [ values ]', TYPE, 'An unsigned integer: `bit` is 1 bit, `bit[N]` is N bits.', '7.2', 'rand bit[4] lanes;\nbit[16] in [0..1023] addr;'),
  int: k('int\nint[N]', TYPE, 'A signed integer: 32 bits, or N bits with `int[N]`.', '7.2'),
  bool: k('bool', TYPE, 'A Boolean: true or false.', '7.4'),
  string: k('string', TYPE, 'Text. Methods: size(), find(), find_last(), find_all(), lower(), upper(), split(), chars().', '7.6'),
  chandle: k('chandle', TYPE, 'An opaque handle to an object of foreign (target) code, such as a pointer.', '7.7'),
  float32: k('float32', TYPE, 'A 32-bit floating-point number.', '7.3'),
  float64: k('float64', TYPE, 'A 64-bit floating-point number.', '7.3'),
  array: k('array<T, N>', TYPE, 'A fixed-size collection of N elements.', '7.9.2', 'array<bit[8], 16> table;'),
  list: k('list<T>', TYPE, 'A variable-size ordered collection.', '7.9.3', 'list<int> order;\norder.push_back(3);'),
  map: k('map<K, V>', TYPE, 'Values indexed by keys.', '7.9.4', 'map<string, int> ids;\nids.insert("dma", 1);'),
  set: k('set<T>', TYPE, 'A collection of distinct values.', '7.9.5'),
  void: k('function void name(...);', TYPE, 'The return type of a function that returns nothing.', '20.2.2'),
  // ---------------------------------------------------------------- constraints
  constraint: k('constraint { expressions }\nconstraint name { expressions }\nconstraint expression;', DECL,
    'Boolean conditions the solver keeps true. A named constraint can be overridden in a subtype.', '13.1',
    'constraint sizes {\n  size in [64..4096];\n  size % 64 == 0;\n}'),
  default: k('default field == value;\ndefault disable field;\nmatch ... { default: ... }', CONS,
    'A default value: used unless other constraints say otherwise. Also the fallback branch of a match.', '13.1.11',
    'constraint default burst == 4;'),
  disable: k('default disable field;', CONS, 'Removes a default value constraint.', '13.1.11'),
  soft: k('soft expression;', CONS, 'Kept when possible; dropped when it conflicts with hard constraints.', '13.1.12', 'constraint soft size == 256;'),
  unique: k('unique { a, b, ... };', CONS, 'The listed fields all get different values.', '13.1.10', 'constraint unique { src_ch, dst_ch };'),
  dist: k('field dist [ value := weight, [lo..hi] :/ weight, ... ];', CONS,
    'Weights for the values of a field: `:=` gives each value (or each value of a range) the weight; `:/` shares the weight across the range.', '13.1.13',
    'constraint size dist [ 64 := 5, [128..1024] :/ 3, 4096 := 1 ];'),
  forall: k('forall ( name : type [ in path ] ) { constraints }', CONS, 'Applies constraints to every instance of a type in a scope.', '13.1.9',
    'constraint forall (x : xfer_a) { x.size <= 1024; }'),
  in: k('expression in [ values, lo..hi ]', 'operator', 'True if the value is one of the listed values or ranges.', '8.5.9', 'constraint mode in [SINGLE, BURST];'),
  // ---------------------------------------------------------------- activities
  activity: k('activity { statements }', DECL, 'What a compound action does: which sub-actions run, and in what order.', '11.1',
    'activity {\n  do fill_a;\n  do copy_a;\n}'),
  do: k('do type;\ndo type with { constraints };', ACT, 'Traverses (runs) an anonymous action of a type, optionally with in-line constraints.', '11.3.1',
    'activity {\n  do xfer_a with { size == 256; };\n}'),
  with: k('do type with { constraints };\nhandle with { constraints };', 'clause', 'Adds in-line constraints to a traversal (also to `randomize`).', '11.3.1, 13.1.4',
    'do xfer_a with { size > 64; };'),
  sequence: k('[ sequence ] { statements }', ACT, 'Runs its statements one after another. A plain `{ }` block in an activity is a sequence.', '11.3.3',
    'sequence {\n  do fill_a;\n  do copy_a;\n}'),
  parallel: k('parallel [ join_spec ] { statements }', ACT, 'Runs each statement at the same time; the block ends when all of them have.', '11.3.4',
    'parallel {\n  do xfer_a;   // both start together\n  do xfer_a;\n}'),
  schedule: k('schedule [ join_spec ] { statements }', ACT, 'Runs its statements in any order or in parallel, as the tool chooses within the constraints.', '11.3.5',
    'schedule {\n  do fill_a;\n  do check_a;\n}'),
  join_branch: k('parallel join_branch ( label, ... ) { ... }', ACT, 'The block ends when the named branches have.', '11.3.6'),
  join_select: k('parallel join_select ( n ) { ... }', ACT, 'The block ends when n branches, chosen by the tool, have.', '11.3.6'),
  join_none: k('parallel join_none { ... }', ACT, 'The block ends at once: it does not wait for any branch.', '11.3.6'),
  join_first: k('parallel join_first ( n ) { ... }', ACT, 'The block ends when the first n branches have.', '11.3.6'),
  atomic: k('atomic { statements }', ACT, 'Nothing else is scheduled between its statements.', '11.3.7'),
  select: k('select {\n  [ ( guard ) ] [ [ weight ] ] : statement\n  ...\n}', ACT, 'Runs exactly one branch, chosen by the solver, among those whose guard holds; weights bias the choice.', '11.4.4',
    'select {\n  [60]: do xfer_a;\n  [40]: do copy_a;\n}'),
  replicate: k('replicate ( [ index : ] count ) [ label[] : ] statement', ACT, 'Copies a statement a number of times, expanded before solving.', '11.5.1',
    'parallel {\n  replicate (4) do xfer_a;\n}'),
  symbol: k('symbol name [ ( params ) ] { statements }', DECL, 'A named, reusable piece of activity, with parameters.', '11.7'),
  // ---------------------------------------------------------------- control flow
  repeat: k('repeat ( count ) statement\nrepeat ( i : count ) statement\nrepeat { statements } while ( condition );', BOTH,
    'Repeats a statement: a number of times (with an optional index from 0), or as a do-while loop that runs at least once.', '11.4.1, 11.4.2, 20.7.6, 20.7.7',
    'repeat (i : 4) {\n  do xfer_a with { ch == i; };\n}\nrepeat {\n  do poll_a;\n} while (busy);'),
  while: k('while ( condition ) statement            // procedural\nrepeat statement while ( condition );   // activity and procedural', BOTH,
    'Repeats a statement while a condition holds. `while ( ... )` first tests the condition and is procedural only; `repeat ... while` runs the statement at least once and works in activities too.', '11.4.2, 20.7.7',
    'while (count < 8) {\n  count += 1;\n}'),
  foreach: k('foreach ( [ item : ] collection [ [ index ] ] ) statement', BOTH, 'Runs a statement for each element of a collection, with the element and its index if wanted.', '11.4.3, 20.7.8',
    'foreach (ch : channels[i]) {\n  message(LOW, "channel %d", i);\n}'),
  if: k('if ( condition ) statement [ else statement ]', BOTH, 'Runs a statement when the condition holds, or the `else` statement when it does not.', '11.4.5, 20.7.9',
    'if (size > 1024) {\n  do burst_a;\n} else {\n  do single_a;\n}'),
  else: k('if ( condition ) statement else statement', BOTH, 'The statement an `if` runs when its condition does not hold.', '11.4.5, 20.7.9',
    'if (mode == BURST) do burst_a;\nelse do single_a;'),
  match: k('match ( expression ) {\n  [ values ] : statement\n  default : statement\n}', BOTH, 'Runs the branch whose values the expression matches, or `default`.', '11.4.6, 20.7.10',
    'match (mode) {\n  [SINGLE]: do single_a;\n  [BURST]:  do burst_a;\n  default:  do idle_a;\n}'),
  break: k('break;', PROC, 'Leaves the innermost loop.', '20.7.11', 'foreach (v : vals) {\n  if (v == 0) break;\n}'),
  continue: k('continue;', PROC, 'Skips to the next turn of the innermost loop.', '20.7.11', 'foreach (v : vals) {\n  if (v == 0) continue;\n  total += v;\n}'),
  return: k('return [ expression ];', PROC, 'Leaves a function, with its value if it returns one.', '20.7.5', 'function int twice(int n) {\n  return n * 2;\n}'),
  randomize: k('randomize variable, ... [ with { constraints } ];', PROC, 'Gives variables new random values now, within optional constraints (solve platform only).', '20.7.12',
    'randomize addr with { addr % 4 == 0; };'),
  yield: k('yield;', PROC, 'Lets other threads run before this one continues.', '20.7.13'),
  // ---------------------------------------------------------------- execs and functions
  exec: k('exec kind { statements }\nexec kind Language = """ template """;\nexec file "name" = """ template """;', DECL,
    'Code that runs at a point in the life of an action, object or component: solve time (pre_solve, post_solve, pre_body, init_down, init_up) or run time (body, run_start, run_end).', '20.1',
    'exec post_solve {\n  words = size / 4;\n}\nexec body {\n  message(LOW, "moving %d words", words);\n}'),
  body: k('exec body { ... }', EXEC, 'Implements the action: runs, on the target platform, when the action runs.', '20.1.2'),
  pre_solve: k('exec pre_solve { ... }', EXEC, 'Runs on the solve platform before random values are chosen; sets non-random fields the solver uses.', '20.1.2, 13.4.12'),
  post_solve: k('exec post_solve { ... }', EXEC, 'Runs on the solve platform after random values are chosen; computes fields from them.', '20.1.2, 13.4.12'),
  pre_body: k('exec pre_body { ... }', EXEC, 'Runs on the solve platform after post_solve, executor assignment and allocation, before the body.', '20.1.2'),
  run_start: k('exec run_start { ... }', EXEC, 'Runs on the target platform once when the test starts.', '20.1.2'),
  run_end: k('exec run_end { ... }', EXEC, 'Runs on the target platform once when the test ends.', '20.1.2'),
  init_down: k('exec init_down { ... }', EXEC, 'Component initialization on the solve platform, parents before children.', '20.1.2'),
  init_up: k('exec init_up { ... }', EXEC, 'Component initialization on the solve platform, children before parents.', '20.1.2'),
  header: k('exec header Language = """ ... """;', EXEC, 'Target template: top-level text of the generated code, such as #include lines.', '20.1.2'),
  declaration: k('exec declaration Language = """ ... """;', EXEC, 'Target template: declarations the generated code needs.', '20.1.2'),
  file: k('exec file "path" = """ ... """;', EXEC, 'Writes a target template to the named file.', '20.5.2'),
  function: k('[ solve | target ] [ pure ] [ static ] function type name ( params ) [ { body } ]', DECL,
    'A function: native (with a body), imported (implemented in foreign code), or a target template.', '20.2',
    'function bit[32] align(bit[32] a, bit[32] n) {\n  return (a + n - 1) / n * n;\n}'),
  target: k('target function ...', MOD, 'The function runs on the target platform: callable from body, run_start and run_end only.', '20.2.1.3'),
  solve: k('solve function ...', MOD, 'The function runs on the solve platform: callable from pre_solve, post_solve, pre_body, init_down and init_up only.', '20.2.1.3'),
  export: k('export [ solve | target ] action_type ( params );', DECL, 'Makes an action callable from foreign code.', '20.10'),
  class: k('import class name { function prototypes }', DECL, 'A class implemented in foreign code.', '20.4.3'),
  // ---------------------------------------------------------------- the rest
  compile: k('compile if ( condition ) { ... } [ else { ... } ]\ncompile has ( name )\ncompile assert ( condition [, "message"] );', 'compile-time statement',
    'Evaluated before anything else: keeps or drops declarations, tests whether a name exists, checks a condition.', '19',
    'compile if (compile has(dma_pkg::MAX_CH)) {\n  const int CH = dma_pkg::MAX_CH;\n}'),
  has: k('compile has ( name )', 'compile-time expression', 'True if the name exists.', '19.3'),
  assert: k('compile assert ( condition [, "message"] );', 'compile-time statement', 'Fails compilation unless the condition is true.', '19.4'),
  this: k('this', 'expression', 'The instance the code runs in.', '9.2'),
  super: k('super;', ACT, 'Runs the base type\'s activity (or exec) at this point.', '17.1'),
  true: k('true', 'value', 'The Boolean value true.', '7.4'),
  false: k('false', 'value', 'The Boolean value false.', '7.4'),
  cover: k('[ label : ] cover monitor_type;\n[ label : ] cover { monitor body }', 'declaration', 'Counts each time a monitor\'s behavior is seen.', '16.2'),
  concat: k('concat { statements }', MON, 'One scenario directly followed by the next, with nothing in between.', '16.3.3'),
  eventually: k('eventually statement;', MON, 'The scenario happens at some later point.', '16.3.4'),
  overlap: k('overlap { statements }', MON, 'Scenarios that overlap in time.', '16.3.5'),
};
