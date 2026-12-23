# Change Log

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- The release workflow builds and tests the package in one job and stages it on npm in another, and names the actions it uses by commit.
- `SECURITY.md` says how to report a vulnerability.

### Fixed

- The `bin` paths in `package.json` are written the way npm stores them, so publishing no longer warns that they were "invalid and removed" (they never were). The lock file lists `pss-format` too.
- `--version` gives the copyright as 2025-2026.
- The file header: `$&`, `$'` and the like in a header or an author name stay as written. They copied parts of the file into it.
- File lists: a list included several times is read once, lists nested more than 100 deep stop with a problem in the log, and a path on another computer (`\\host\share`) is skipped unless the list is there too, or the path starts with a variable that is set to that share. The same goes for `PSS.primaryFileList`.
- Files that are not regular files (devices, pipes) or are over 2 MB are skipped, in file lists, `.pss` files and the formatter's configuration. The server waited for some of them forever.
- Constants: a power, a shift or a product of more than 262144 bits is left without a value, and the bits of a number are shown up to 4096. Larger ones stopped the server for a long time.
- Formatting a long expression with `wrapAt` set, and formatting code with many open brackets, takes time in proportion to its length. An expression of 2000 operands took minutes.
- Doc comments, type names with many `::`, long lines with many comments, annotated constraints and code with many syntax errors are read in time proportional to their length, and completion in long doc comments is quick.
- Code nested many thousands of levels deep can be formatted, and its syntax errors are reported. Both ended in an internal error.
- Hover: links in doc comments that run editor commands, and images, show as text, however they are written.
- Completion: `$`, `}` and `\` in the name of an escaped identifier are inserted as written.

## [0.5.0] - 2026-12-21

### Added

- `npm test` runs every test suite. The tests that need the LRM examples or the labs, which are not in the repository, are skipped where they are missing.
- A Tree-sitter grammar for PSS 3.1 in `src/grammar/treesitter`, written from Annex B of the PSS 3.1 LRM. It is split into one file per Annex B section, with an external scanner for triple-quoted strings. It is not used by the language server yet.
- Triple-quoted strings are parsed into mustache expressions, control-flow and variable directives, embedded comments and plain text.
- Forward declarations of actions (`action start;`, as in Example 222 of the LRM) parse as `action_forward_declaration`. Annex B has no such form; the node lets the language server report one that no `extend` completes.
- Error recovery: declarations and statements outside their scope (an action in a struct, an exec block at file scope, `do` in an exec block) parse as `misplaced_*` nodes, so the code around them keeps its tree.
- Grammar tests: one corpus file per Annex B section plus error recovery, and a stress test that parses every example of the LRM PDF and any directory of `.pss` files given to it.
- `npm run grammar:generate`, `grammar:test` and `grammar:check` scripts, and `tree-sitter-cli` as a development dependency. The generated parser is not committed.
- A walker (`src/walker/`) that turns the Tree-sitter tree of a file into a summary for the language server's features: scopes, declarations with their types, modifiers, values and doc comments, every name reference with how it is used (type, read, write, call, traversal, ...), imports, extensions, assignments, `compile if` conditions and syntax diagnostics, plus a hash of what other files can see. The grammar is loaded as WebAssembly through `web-tree-sitter`, so one build works on every platform. It is not used by the language server yet.
- A doxygen reader (`src/walker/doxygen.ts`) that follows the Doxygen manual and the doc-comment rules of the vscode-pss highlighter, so hover shows as the brief what the editor shows in bold:
  - the brief is `@brief` or the first sentence; details, `@param[in,out] a,b` (several names, any order of directions), `@tparam`, `@return`, `@retval`, `@throws`, `@see`, `@deprecated`, `@par` and the other paragraph sections, ending at a blank line or the next section command wherever it stands on a line;
  - the parameter hints `@default`, `@range` (`1-20`, `1..20`, `[1..20]`, `1:20`, `1 to 20`, `[1, 20]`, `(0, 8)`), `@min` and `@max`, in any order inside a `@param` paragraph;
  - inline commands as Markdown (`@b`, `@e`, `@c`, `@p`, `@ref`, `@link`, `@n`, formulas), `@code{.lang}`, `@verbatim` and fenced blocks kept verbatim, `@internal` and `@cond` left out, `@file` and the other structural commands;
  - the file position of every parameter name, hint and referenced name.
- A doc table per file (`src/walker/docTable.ts`, `docRender.ts`): every doc comment parsed once, linked to what it documents, with each `@param`/`@tparam` linked to its parameter. It answers what a hover, go to definition from a `@param` name, `@p` word or `@ref`, rename and signature help need, renders the Markdown, and reports doc problems with their cause: a `@param` that names no parameter, one documented twice, a direction that contradicts the declaration (LRM 20.4), and hints that contradict each other or the declared default.
- Doc comments inside parameter lists (`int a, ///< doc`, `int b /**< doc */`, or a comment on the line before a parameter) are attached to the parameter, for functions, template parameters, covergroup ports, symbol parameters, export actions and generic constraints.
- Error recovery for partly typed code: when an unfinished statement makes the parser lose the structure of the whole file, the walker blanks that statement out and parses again, so the file's components, actions and locals stay available while typing, and reports the unfinished statement itself.
- Imports record the `compile if` branch they sit in (LRM 18.1.3 allows conditional imports), and function prototypes (`function int f(int a);`) are marked as such in the summary.
- A project index and name resolver (`src/index/`). The index holds every file's summary and knows which files mention each name; the resolver answers, on demand and cached until a file changes, what each name refers to, following LRM 18:
  - packages made of all their statements in any file, nested and path declarations, the global package;
  - explicit and wildcard imports with their precedence, names wildcard-imported from two packages resolving to neither, imports limited to their statement or file and not transitive, conditional imports, package aliases;
  - the 18.3 order: enum items of the expected type, then members of the type (initial definition, visible extensions per 17.2, supertypes, component imports, outer types), then packages outward;
  - `compile if` branches folded where the condition is constant (both kept where it is not), procedural variables and handles visible only after their declaration;
  - activity labels and handles as members of their action and named sub-activities (11.8), including replicate label arrays (`R[1].a`);
  - the built-in attributes `comp`, `uid`, `instance_id`, `initial` and `prev`, member chains through fields, collections, function results, `this` and `super`;
  - template parameters bound to the instance's arguments, then to their defaults, through supertypes and typedefs; a bare name given for a value parameter of enum type (`reg_c<R, READWRITE, 32>`) is an item of that enum.
- The core library of Annex C (`std_pkg`, `executor_pkg`, `addr_reg_pkg`, `sync_pkg`) as read-only sources added to every project, declared from the spec with doc comments for hover.
- Name checks (`src/index/checks.ts`) whose messages give the cause, the LRM clause and the fix: imports that do not come first, an explicit import that repeats a local name or takes one name from two packages, unknown imported packages and names, alias conflicts, names made ambiguous by two wildcard imports, unknown types (saying where a type of that name is declared and which import is missing), template values of the wrong type, extensions of unknown types or of the wrong kind or repeating a field, duplicate names in a package, type or enum, label conflicts in a named sub-activity, labels and outside handles in a replicate statement, and a forward-declared action that no extension defines (a warning). In a partial project, missing names are hints.
- Project queries (`src/index/queries.ts`): the references to a declaration across files, the subtypes of a type, and workspace symbols matched by prefix, word starts (`dxa` finds `dma_xfer_a`), substring or subsequence.
- An expression typer (`src/index/typer.ts`, `types.ts`) that gives every expression its type by the rules of LRM 8.7: literal types per Table 21 (unsized decimal and octal numbers are `int`, hexadecimal and binary ones `bit`, at least 32 bits), operator types per Table 22, bit and part selects, sub-strings, casts, function results, fields through typedefs, arrays, collections and template instances (`holder_s<bit[3]>` gives its `V v` the type `bit[3]`). It also gives the type an expression is expected to have where it stands: assignments, initializers, arguments, returns, aggregate and collection literals, comparisons, `in` and `match`, conditions; this is what resolves a bare enum item where its enum is expected (7.5 i).
- The built-in methods of strings (7.6.3) and of arrays, lists, maps and sets (7.9), with their element and key types filled in (`map<string,int>.keys()` is a `set<string>`, `sum()` follows Table 8), and the parameters of every call target for signature help.
- Type checks (`src/index/typeChecks.ts`) whose messages give the cause and the LRM clause. Errors, for what the LRM calls illegal: names not declared (with the qualified form when the name is an enum item, 7.5 i), members a type does not have, values with no conversion to their target (7.12), the wrong number of arguments (20.2.4), an expression passed for an `output` or `inout` parameter (20.2.2), a void call used as a value (20.2.7), return statements that do not match the function (20.7.5), a parameter without a default after one with a default (20.2.4 b), and non-bool conditions of `if` and `repeat ... while` (11.4.2, 11.4.5, 20.7.7, 20.7.9). Warnings: bool, enum and numeric values that need an explicit cast (7.12 a), values truncated to a narrower target (8.7.2; literals that fit are exempt), non-bool constraints, and operators on operands they do not take.
- Name resolution also covers: a supertype that is one of the type's own template parameters (`struct wrap_s<struct T> : T`), object bindings through component instances (`bind p {sub.mover_a.src}`, 16.4), names in the `with` constraints of `randomize` found in the randomized variables (as in LRM Example 161), and the coverpoints of an inline covergroup.
- `npm run test:index`: tests of the resolver, the checks, the typer, the type checks and the queries, each check with an illegal form and the legal forms next to it, and a run over the grammar corpus, the LRM examples and the labs that must report exactly the errors the LRM marks in its own examples.
- An intellisense engine (`src/intellisense/`) for completion, signature help and hover. It works on the text as typed: the word at the cursor is replaced by a placeholder, the file is parsed again incrementally, and the index and typer are restored afterwards. It is not wired into the language server yet.
  - Completion offers what fits the type expected where the cursor stands: arguments (only writable variables for `output` and `inout` parameters), assignments and initializers, conditions and logical operators (`bool`, with `true` and `false`), comparisons, `in` sets, `match` choices, returns, and template value arguments (constants only). Exact types come first, then values that convert, then values that narrow; values with no conversion are left out.
  - Enum items come first where an enum is expected, extensions included, narrowed to the target's domain (`rand mode_e in [IDLE, RUN] m` offers only those two), also after `mode_e::`.
  - Struct values come with an aggregate literal snippet that names every field. Fields reachable through values in scope are offered as `a.b` paths, up to three steps, ranked below direct values.
  - After `.`: the fields and functions of user types (their extensions and supertypes included), and the built-in methods of strings and collections with their element types, also on results such as `s.split(",").`. After `::`: the members of a package or type. Field designators in aggregate literals and traversal initializers (`{.f`, `do A {.f`) leave out fields already given. After `do`, action types. In a traversal's `with` block, the traversed action's fields come first.
  - Keywords for the scope the cursor is in (component, action, exec, activity, constraint, file), taken from the grammar, and type names where a declaration can start. Nothing is offered in comments, strings and numbers, or where a new name is being declared.
  - Signature help shows the call's parameters with directions, defaults and varargs (`type... args`), the active argument, and the `@param` docs with their hints; it works on unclosed calls and built-in methods.
  - Hover shows the declaration as written, where it is declared, how many extensions a type has, and its doc comment, for references, declaration names, `@param` names in doc comments, built-in attributes and built-in methods.
- `Resolver.visibleNames`: every name visible at a position with what it resolves to, matching `lookup` name for name.
- Semantic tokens in the intellisense engine (full, range and delta), on top of the TextMate grammar: what each name resolves to and how it is used.
  - Types: namespace (packages), component, action, monitor, struct, buffer, stream, state, resource, enum, enumMember, type (typedefs), covergroup, coverpoint, function, method (functions of a type), parameter, typeParameter, property (fields, handles, pools, flow and resource references), variable (locals, package constants), label, decorator (annotations). The PSS-specific types fall back to a standard type (component to class, buffer to struct, ...), and a legend of standard types only is available for clients that know no others.
  - Modifiers: declaration, readonly (`const`, constant template parameters, the built-in attributes the tool sets), static, abstract, deprecated (`@deprecated` in the doc comment), modification (writes), defaultLibrary (the core library and built-in methods), and inactive: each line of a `compile if` branch whose condition folds to the other value is one `comment` token with that modifier.
  - Columns are UTF-16 units; delta results are one edit on token boundaries.
- The names of annotation parameters (`@note_a {.text = "x"}`, 7.13) and covergroup port maps (`cg_c cov (.v(x))`, 15.2) resolve to the fields of that annotation or the ports of that covergroup.
- `rand` on a component field (`component c { rand int x; }`) is reported with its cause instead of a bare syntax error: component fields are not random (LRM 9.1.4.1 a). The field is still declared.
- Semantic checks (`src/index/semanticChecks.ts`), errors whose messages say what is wrong, the rule with its LRM clause, and how to fix it:
  - writes to constants: `const` and `static const` fields, `const` parameters (20.2.3), enum items, template parameters, the index and iterator of `foreach` and `repeat` loops (20.7.6, 20.7.8), the elements of a constant struct or collection (7.1), and modifying methods such as `push_back` on a constant collection (7.9);
  - writes to component data fields outside `exec init_down` and `init_up` (9.1.4.1 e), including through modifying collection methods, and writes to `mutable` component fields from target execs (9.1.6); writes in function bodies are left alone, since their callers decide;
  - static component members reached through `comp` (9.1.4.1 f), and non-static component members used from a struct declared in the component (9.1.4.1 g);
  - `mutable` on a component instance (9.1.6 b);
  - exec kinds in types that do not have them (`pre_solve` in a component, `init_down` in an action, `body` outside an action), `header` and `declaration` execs written as procedural code (20.1.2), and target templates for solve execs (20.5);
  - `solve` functions called from target execs and `target` functions (target templates included) from solve execs (20.2.1.3, 20.1.2).
- The audit over the LRM examples now also expects the semantic errors the LRM marks in Examples 50 and 297, and one in Example 349, where a misplaced brace leaves `exec body` in the component.
- `npm run test:intellisense`: tests of each completion context, signature help, hover and semantic tokens, a run that requests all three at every fifth offset of the walker's golden files and the corpus without a throw or a change to the index, and a timing bound on a 3,000-line file (about 50 ms per completion).

- The language server now runs on the new walker and index (`src/server/`). On initialize it indexes every `.pss` file of the workspace folders; a file opened outside them brings its directory in as a partial project, where missing names are hints. Open documents use incremental sync, are parsed again on each change and summarized at once (after 150 ms for files over 50 KB); closing a document makes its disk text count again, and watched `.pss` files changed on disk are indexed again.
- Diagnostics: syntax errors, name checks, type checks, semantic checks and doc-comment problems are published for open documents, and sent again when a change in another file affects them.
- `npm run test:server`: the server tested over LSP on in-memory streams, as an editor talks to it.
- Hover comes from the new engine: the declaration with its modifiers, where it lives and its rendered doc comment, for names in every file of the workspace. The ANTLR hover provider (`src/providers/hoverProvider.ts`) is removed.
- Completion comes from the new engine: candidates of the expected type first, members after `.` and `::`, enum items, typed snippets for functions, each with a text edit over the word at the cursor. For clients without snippet support the snippets are sent as plain text. The ANTLR completion providers (`src/providers/autoCompletion*.ts`) are removed.
- Signature help comes from the new engine: user functions from any file of the workspace, built-in functions and methods, the active parameter found from the syntax tree rather than by counting commas on the line, and each parameter's `@param` text. The regex-based handler is removed.
- Semantic tokens come from the new engine, for full files, ranges and deltas. The legend has the PSS types (component, action, buffer, ...); a client that lists only the standard LSP types gets those instead (component as class, buffer as struct, ...), unless it sends the initialization option `semanticTokenTypes: "pss"`. When a change alters declarations other files see, the client is asked to refresh its tokens. The ANTLR token provider and its definitions are removed.
- Open documents are reparsed incrementally: the change since the last parse (`diffEdit`, one edit spanning all of the client's changes) is applied to the old tree, and Tree-sitter reuses everything outside it. On a 200 KB file a reparse takes about 3 ms instead of 31 ms. A test applies random edits to every corpus, LRM and lab input and checks that each incremental tree equals a full parse.
- Semantic token modifiers for PSS: `random` on `rand` fields, and the kind of type a field, handle, variable or parameter holds: `enumTyped`, `structTyped`, `componentTyped`, `actionTyped`, `flowObjectTyped` (buffer, stream, state), `resourceTyped`, `collectionTyped`. They are on declarations and on every reference, so a theme can colour `property.enumTyped` or `*.random` on their own.
- Go to definition, declaration and find references come from the new index: across every file of the workspace, opened or not; a package goes to each of its `package` statements; references include writes, uses through `extend`, inheritance and template arguments, and a parameter's names in its doc comment. Names of the built-in core library and built-in attributes have no location. The ANTLR goto provider is removed.
- The "generate doxygen comment" request (`dsp/RequestDoxygenGeneration`) uses the new index: for the declaration on the requested line it returns a template with `@brief`, `@tparam`, `@param` and `@return` as the doc reader parses them. The ANTLR comment generator is removed.
- The server no longer runs the ANTLR parser at all: the worker that parsed every file of the folder on open and save is gone, and `src/pss-langserver.ts` only starts the server and serves formatting.
- Value hints on fields: `@range`, `@min`, `@max` and `@default` written in a declaration's own comment, outside any `@param`, describe the declaration itself (a field, constant or variable, or a parameter through its trailing comment). In the brief or description only; outside `@param` a `@range` needs two bounds or brackets, so prose stays prose. Hover shows them. They are checked like parameter hints: against each other and against the initial value; on a type or function they are reported as unused.
- Completion suggests the hinted values first where a value goes into a hinted field or parameter (assignments, `==` and `in` in constraints, call arguments): the `@default`, the `@range` bounds (`[0..32)` gives 0 and 31), `@min` and `@max`.
- Hint checks (`src/index/hintChecks.ts`, code `hint-range`): a constant outside a hint is a warning, saying the value, the hint and the file and line it is written on: an argument for a hinted parameter, a value assigned to a hinted field, or compared with it by `==`. Constants are literals, expressions of literals and named constants with a known value.
- Projects: `*.f` and `*.psf` file lists in the workspace define projects (tokens are paths or `-pss <path>`; `-f`/`-F` nest; `//` and `#` comments, quotes and `$VAR` are accepted; other options are skipped and logged). A file named in a list sees only the files of its lists and the core library. In a folder without lists, a name declared in several files resolves to the declarations nearest the referring file (fewest directory steps), so a folder holding several projects (a series of labs extending one component) keeps each apart; conflicts such as a field added twice are reported only between files in one list or, without lists, in the same directory tree.
- Exec blocks wrapped by a tool's tag: some PSS tools protect (encrypt) exec code by enclosing exec blocks in braces after up to two names, `_code_shadow { exec body { ... } }`. The grammar accepts such a wrapper (one level, exec blocks only) wherever exec blocks may appear (`exec_wrapper`, not PSS); the blocks are the enclosing type's own, and a hint (code `exec-wrapper`) notes the wrapper is a tool extension. In activities a bare `{ }` stays a sequence block.
- Completion in more places: `import _` lists the packages (the core library's and the project's); `p::` and `p::c::` at the start of a procedural statement offer functions, constants and fields as well as types (a typed qualifier is read from the text when the statement is still incomplete); `bind _` offers the pools in scope and `bind pool _` offers `*`, a `{ }` list, component instances and the action input, output and resource fields of the pool's type; inside a doc comment `@` offers the Doxygen commands (with what each does) and `@param`/`@tparam` the names not yet documented: a function's parameters or a type's fields. Nothing is offered in other comment text.
- Completion items carry their declaration; `completionItem/resolve` gives each the text hover shows (declaration, where it is, documentation).
- Hover on a keyword: what the construct does and the LRM clause that defines it.
- Hover on a number: its value in decimal, hex and binary at the literal's width (a sized literal's own width; otherwise 32 bits, or 64 when the value needs more). A negative number (the minus with its literal) is shown in two's complement; a `'s` literal also shows its signed reading; a value too wide for its size is warned about; past 32 bits the binary is shown 16 bits a row.
- Every enum item of the core library has a description (message verbosity levels, file options, allocation modes, register access, endianness, target language).
- Number hover: each bit can be a link that flips it. A client opts in with the initialization option `numberBitEdits: { command, token }`; each link runs that command with the document, the literal's range and text (its minus included when the minus is a sign, as in `v += -5`, but not in `a-5` or `v -= 5`), the bit, the width the hover shows and the token, and the client works out the new text. A sized literal's bits past its size, a sized literal with a minus, a literal too wide for its size and representations past 128 bits have no links.
- Domain check (`domain-value`): a constraint comparing a field with a constant (`==`, `<`, `<=`, `>`, `>=`, either side) that no value of the field's `in [...]` domain satisfies is an error, as solving fails (LRM 7.2.1 d, e); under `if` or `->`, `soft` or in a `dynamic` constraint it is a warning. A constant assigned to such a field outside its domain, or given as its `default`, is an error too.
- Formatter options (`src/format/options.ts`) shared by the editor settings, the command line and a `.pss-format.json` file, with validation of untrusted values, and a visual width measure (`src/format/width.ts`) that counts tab stops, wide characters and combining marks the way an editor shows them.
- A new formatter core (`src/format/formatter.ts`) that changes only the whitespace between the tokens of the Tree-sitter tree: braces on the line of their header, `} else {`, one statement per line, indentation by block, call arguments continued one indent past the function name, other continuation lines two levels deeper, spacing around operators, commas, calls and keywords. Strings and triple-quoted target code are never touched, rows with a parse error are copied as written, CRLF files stay CRLF, and the result is parsed again: if any token would differ, the file is left unchanged. A one-line `do a with { ... }` stays on one line.
- Pattern alignment in the new formatter (`src/format/align.ts`): each pattern of `PSS.formatPatterns`, in the order listed, is lined up on screen (tabs, wide characters and combining marks measured as the editor shows them). A pattern matches whole tokens only, so `=` never matches `<=`, `==` or `+=`, and only the outermost occurrence on a line aligns. Lines align in chunks of the same block and indentation that end after 3 lines without the pattern (comment lines do not count), or across the whole block with `alignScope: global`.
- Line wrapping in the new formatter (`src/format/wrap.ts`), off unless `PSS.wrapAt` is set: a line wider than the limit breaks after the `(` and each comma of its outermost call, one argument per line starting one indent past the function name, or else before its lowest-precedence operators. Strings and comments are never split, and wrapped lines are laid out again so formatting twice gives the same result. A comment continued on the next line under a trailing comment stays in that column.
- `pss-format`, the formatter from the command line (`src/format-cli.ts`, an npm bin next to `pss-langserver`): prints one formatted file, or rewrites files with `--write`, or lists the files that would change with `--check` (exit 1). Options come from the defaults, then `--config <file>` or the nearest `.pss-format.json` above each file (the setting names without `PSS.`), then the flags `--tabspaces`, `--pattern` (repeatable), `--no-patterns`, `--align-scope`, `--wrap-at`, `--header` and `--author`. Bad options and unreadable files exit 2.
- File lists (`.f`, `.psf`) include another list named on its own (`common.f` on a line, as well as `-f common.f`), and a path naming an environment variable that is not set is reported in the server log and skipped instead of being read with the variable left empty.
- A primary file list: the `PSS.primaryFileList` setting (a path, absolute or relative to the first workspace folder) makes one list, with the lists it includes, the project, and the other lists are left out. The server answers `pss/fileLists` with the lists no other list includes and the primary one, and sends the same as a `pss/fileLists` notification when they change.
- Lexical semantic tokens for editors with no PSS grammar: with the initialization option `lexicalTokens: true` the server sends keywords, strings, numbers, operators and comments as semantic tokens too, so the whole file is highlighted from the server (tested in Vim with vim-lsp). Without the option nothing changes.
- Go to type definition (the type of a field, handle, parameter or function call) and go to implementation (the `extend` statements of a type and the types derived from it).
- New-release check: once per start the server asks GitHub for the latest pss-langserver release and, when it is newer than the running version, tells the user how to update. Nothing about the user or the workspace is sent, and a failed check is silent. The initialization option `checkForUpdates: false` turns it off.

### Deprecated

- The ANTLR grammar (`src/grammar/antlr/`), its generated parser (`src/grammar/pss*.ts`, `src/grammar/doxygen*.ts`) and the parser built on it (`src/parser/`). They are replaced by the Tree-sitter grammar and the walkers, and kept as a reference until the language server has moved over.

### Changed

- Releases go to npm from GitHub Actions (`.github/workflows/publish.yml`) with npm trusted publishing, when a release is published on GitHub: no token is stored, each version carries a provenance statement, and it is staged, going live once a maintainer approves it on npmjs.com. The workflow checks that the release tag matches `package.json`, builds the grammar and runs the tests first.
- The build compiles only what the server reaches from `src/pss-langserver.ts`: the deprecated ANTLR grammar and parser (`src/grammar/antlr/`, `src/grammar/*.ts`, `src/parser/`) stay in the tree for reference but are no longer generated or built, and `antlr4` and `lodash.debounce` are no longer dependencies. `make grammar` and `npm run rebuild` build the Tree-sitter grammar instead of running ANTLR, and `make clean` no longer deletes the ANTLR files.
- `npm run build` copies the compiled grammar (`tree-sitter-pss.wasm`) into `dist/`, so `dist/` is the complete server; it fails with the command to run when the grammar has not been built (`npm run grammar:wasm`).
- Syntax errors say where they are and what may be written there ("Unexpected 'X' in an action. Expected a field (rand, input, ...), a constraint, ..."), suggest a near keyword for a misspelling ("'inout' is not a keyword here; did you mean 'input'?"), call a keyword-led statement that does not parse incomplete or malformed, and explain a '{' block in a type body. An error is underlined on its first line only: the parser may have skipped many lines of valid code after it.
- Completion: `pool`, `input`/`output` and `lock`/`share` offer only the kinds of type they take, through typedefs, and only packages that have such a type; where a bool is expected, `true` and `false` come first, then bool values, and function calls are left out; a call that is a whole statement is inserted with its `;`; at the start of a procedural statement, values and calls rank above type names. Package members are filtered to the declarations nearest the file, as lookups are.
- `@param` in the doc comment of a type (component, action, struct, buffer, stream, state, resource, monitor) names one of its fields: hover and completion show that text for the field, and `@range`/`@default`/`@min`/`@max` on it apply to the field (its own comment comes first). It is reported only when the type has no such field and no base type (a base may declare it elsewhere); the message lists the fields.
- Number hover: shown as the 8-, 16-, 32- or 64-bit representation that holds the value (then 80, 96, ... in steps of 16), under a heading; a sized literal notes its own width and keeps only its bits.
- Keyword hover is laid out like a declaration's: the syntax as PSS, what kind of keyword it is, what it does, an example for statements and common declarations, and the LRM clause.
- Number hover: past 32 bits the binary rows are a table (bit range, then 16 bits) instead of a code block, so the bits can carry links.
- Package hover: the core library packages (`std_pkg`, `executor_pkg`, `addr_reg_pkg`, `sync_pkg`) say what they are for, list what they hold by group, how to import them and where the LRM describes them; every package shows how many types, functions and constants it has.
- Document formatting uses the new formatter and lives with the other LSP features (`src/server/formatting.ts`). It answers with one edit covering only the changed span, so the cursor and folds outside it stay put, reads the whole `PSS` settings section (with the new `PSS.alignScope`), and returns no edit when the formatter refuses, logging why. The file header feature moved to `src/format/header.ts` unchanged.
- The Vim section of the IDE setup guide is rewritten from a tested setup (Vim 9.1, vim-lsp, vim-plug): the server registered in `User lsp_setup`, the settings passed as one `PSS` dictionary in `workspace_config` (the old guide called a `lsp#settings()` function vim-lsp does not have), a project root found from the nearest file list or `.git`, key mappings, formatting, semantic highlighting, the primary file list and how to check and debug it. The VS Code settings example lists the current settings.
- README and FEATURES.md rewritten for the Tree-sitter server: what it does, installing, `pss-format`, building and testing, every setting and initialization option, and the custom requests. KEYWORDS.md is removed: its keyword limitation was the old parser's, and it listed library names as keywords.

### Removed

- The old regex formatter (`src/providers/formattingProvider.ts`, `formattingHelper.ts`), which rewrote commas, semicolons and braces inside strings and triple-quoted code, reflowed comments and aligned `=` inside `<=` and `==`, and the unused `PSS_Config` type.
- The "PSS Language Server Started" notification.

### Fixed

- `npm test` finds the tests on Node 24, which does not take a folder as a test path, so the release workflow runs them.
- The npm package now holds only the built server, its grammar and its documentation. The old `.npmignore` matched nothing, so packages also carried the TypeScript sources, the tests and the ANTLR jar.
- Completion of members where a type is expected (`n = comp.cfg.`) no longer hides a struct or collection member that leads to a value of that type (`sub` when `sub.deep` is an int, a list whose `size()` fits); such members follow the direct fits.
- A client that cannot show the startup message no longer brings the server down: the rejected `window/showMessageRequest` was unhandled.
- Watched-file changes reach the index: the entry file registered a second handler for them that replaced the server's.
- A call (`copy(...)`) resolves to a function when the name also names an action.
- Completion no longer offers solve functions (such as `format`, `file_read`) inside target execs (body, run_start, run_end), nor target functions inside solve execs, the same rule the function-platform check applies (LRM 20.2.1.3).
- `command:` links written in doc comments are made inert in hovers, completion documentation and signature help, so a client that trusts the server's own command links never runs one from a file.
- Completion after `constraint ` (the one-item form, `constraint x == 4;`), after `->` and after an `if (...)` or `foreach (...)` head in a constraint offers what a constraint block does: the fields, random ones first, and the constraint keywords. It offered only `true`, `false` and bool values.
- Domain check: comparisons joined by `&&` (`x > 1000 && x < 10`) are checked each on its own, then together per field: bounds that leave no value of the domain (or none at all, `x > 5 && x < 3`) are an error on the whole constraint.
- The formatter keeps every blank line the user wrote, between comments and at the start and end of the file too, instead of keeping at most two.
- The formatter moved the name of an inline covergroup (`covergroup { ... } cs;`) to a line of its own; it now stays on the closing brace's line.
- With wrapping on and a parse error in the file, the lines the formatter could not read could be laid out on the second internal pass, because the parser may place its errors elsewhere in the formatted text; those lines are now carried through every pass as written.

## [0.4.2] - 2025-05-14

### Fixed

- Single-line comment wrapping issue: Corrected tokenizeLine to prioritize // comment detection before single-character token checks, ensuring // is not split into / /. This fixed improper formatting of single-line comments where // was not preserved on wrapped lines.
- Expression formatter issue - fixed wrong formatting of shift operators.
- Wrong indent level detection when encountering a closing brace with a comment in the sentence.
- Curly brace formatter for proper performance

### Added

- Multi-line comment wrapping: Added logic in wrapLine to handle long multi-line comments `(/* ... */)` by splitting content into multiple lines, each prefixed with * , and maintaining proper indentation with `/*` and `*/` delimiters.


## [0.4.1] - 2025-05-12

### Fixed

- A bug in the formatter which wrongly formatter the shift operators.

## [0.4.0] - 2025-04-30

### Added

- New autocompletion engine to provide more smarter auto-completions.
- New background processor for AST building. This significantly improves performance.

### Fixed

- The formatter is fixed to ensure proper behavior.
- Fixed a bug which wrongly calculated wrap value.
- The auto-completions would trigger on space - it caused a bit of annoyance. So, dropped this behavior.
- Duplicate function call grammar was sorted out

## [0.3.2] - 2025-04-14

### Added

- Custom request for client to get comments generated for a given line. This logic simply finds first instance of keyword from a line and create a comment (regular or doxygen style) depending on the type of keyword.
- Get Definitions and get References feature was added to the LSP. Check the [Features](FEATURES.md#go-to-definition-go-to-declaration-references) for more info on these.
- File-wise AST logic to manage everything efficiently
- Hover info for objects parsed by Parser
- Ability to wrap code at given character limit

### Fixed

- Returning of undefined node from `getNodeFromNameArray` function is fixed to return a valid value - when found.

## [0.3.1] - 2025-04-10

### Fixed

- Fixed a bug which accidentally detected data declarations as assignments.

## [0.3.0] - 2025-04-09

### Added

- Function call statements and logic to the grammar
- Grammar to detect file information from pss files
- More options to let user customize the formatting. User can now opt to have custom pattern formatting. The user can also keep the options empty to skip formatting the patterns. The user can now also let the formatter auto-add headers when updating saved ones.
- Grammar to detect address related operations and register usage.
- An advanced parser to parse and gather more information about a pss source file.
- There are new functions to use the advanced parser. These include a new goto definition provider, and an autocompletion provider.
- There is a new hover provider to provide basic information about a hovered object.
- Caching to speed-up the process of providing auto-completions and hover info for user.

### Fixed

- Fixed small grammar mistakes in recognizing some statements
- Updated semantic token generation logic
- Updated logic to get file paths
- Configuration options to let user have empty setting for patterns
- Formatting logic for patterns to only format standalone pattern. This also excludes formatting when lines have brackets or in string.
- The formatter now skips aligning contents inside brackets.
- The built-in keywords and function information is now improved with more information and relevant sections mentioned. The function signatures now also include the package they belong to.

### Removed

- Dropped colons from default alignment patterns.

## [0.2.2] - 2025-03-06

### Fixed

- The error listener from antlr is removed since it caused problems, flooding stderr with messages - it will be later taken care of.
- The goto definition provider logic was updated to provide proper goto definitions.
- Server now requests the client to refresh semantic tokens on document saves and initialization.
- Added checks for visitor to ensure that non-null objects aren't called.

### Changed

- The logic for reading of files from current folder is updated to ensure that it stays cross platform.

## [0.2.1] - 2025-03-06

### Added

- Added printing of version when `--version` is passed from command line.
- Updated functionality to capture workspace files, even if user doesn't give workspace info - this is because PSS code is multi-file dependent.

## [0.2.0] - 2025-03-05

### Added

- New grammar for doxygen style comments
- Added semantic highlighting
- Added go-to definition functionality

### Changed

- Dropped sending refresh diagnostics message on initialization.
- Updated logic to parse data in structure format from ast

## [0.1.6] - 2025-02-28

### Added

- Grammar to detect document blocks.
- Beautification of equals to blocks, colons and comments

### Fixed

- A minor bug fix where config refresh failed due to wrong check.
- Grammar Syntaxes for data_types.

## [0.1.5] - 2025-02-24

### Changed

- Dropped support for diagnostics completely.
- Formatter removes blank spaces in empty lines.

## [0.1.4] - 2025-02-24

### Fixed

- Formatter logic is Fixed to remove adding of additional newlines
- Logic for scanning of the files to get all .pss files in current workspace is Fixed to also work with file-paths having spaces
- Fixed Diagnostics Popup issue

## [0.1.3] - 2025-02-24

### Added

- Signatures for built-in functions

### Changed

- Updated diagnostics capabilities

## [0.1.2] - 2025-02-24

### Changed

- Updated formatter to keep empty lines as it is - earlier it used to keep spaces which was not necessary.
- Updated build sequence to make the binary executable by having the executable shebang in the binary.

## [0.1.1] - 2025-02-24

### Added

- Added formatting support to config
- Added enum items to autocompletion suggestions

### Changed

- Updated the logic to load builtin-keywords onto completions
- Fixed formatter logic

## [0.1.0] - 2025-02-21

### Added

- The base config for the project - with icon
- Changelog, gitignore, README, npmrc for the project
- Build scripts and configurations
- GitHub workflow to publish npm package
- Basic language server features - including completions (parsed from tree) and formatting
- Language Server now replies with built-in keywords too.
