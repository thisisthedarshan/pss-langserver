# Walkers

The walkers turn PSS source into the data the language server's features use.
They run on the Tree-sitter grammar in `src/grammar/treesitter/`, loaded as
WebAssembly through `web-tree-sitter`, so one build works on every platform.

| File | What it does |
| --- | --- |
| `parser.ts` | Loads the grammar (`tree-sitter-pss.wasm`) and parses text, fully or incrementally after an edit. Positions are UTF-16 offsets. |
| `pssWalker.ts` | `summarize(tree, text)`: builds a file's summary. |
| `recovery.ts` | `summarizeWithRecovery(parser, tree, text, { edited })`: the same, but when an unfinished statement makes the parser lose the file's structure, it blanks that statement and parses again. |
| `doxygen.ts` | `parseDocComment(text, base)` and `docOf(summary, text, decl)`: read a doc comment (Doxygen, plus the vscode-pss parameter hints `@default`, `@range`, `@min`, `@max`). |
| `docTable.ts` | `buildDocTable(summary, text)`: the doc comments of a file, parsed and linked to declarations and parameters, with doc problems; `docEntryOf`, `paramDocOf`, `docHitAt`, `docRefsTo`. Built apart from the summary, on demand. |
| `docRender.ts` | Markdown for hover (`declMarkdown`, `paramMarkdown`), signature help (`signatureDocs`) and completion (`completionDetail`). |
| `summary.ts` | The summary's types. |
| `builder.ts`, `expressions.ts`, `diagnostics.ts`, `interfaceHash.ts` | Parts of the walker: building the tables, constant folding and `compile if` conditions, syntax diagnostics, the interface hash. |

## The summary

One `FileSummary` per file, with no reference to the tree:

- **Scopes**: file, package, component, action, struct, function, exec, activity, blocks, loops,
  each with its range, parent, owning declaration, package path and `compile if` branch.
- **Declarations**: their kind, name and position, statement range, scope, modifiers, type, value
  (folded to a constant where possible), template parameters, function parameters, doc comment
  range, annotations, `compile if` branch. Declarations other files can see are numbered
  (`iface`); locals are not.
- **References**: one row per name used, with its role (type, read, write, call, traversal,
  import, extend, bind, ...) and flags (`::` step, global, constraint, template, called,
  indexed). A chain `a.b.c` is three rows sharing a head.
- **Imports**, **extensions**, **assignments**, **`compile if` conditions**, **syntax diagnostics**.
- **Interface hash**: changes only when something other files can see changes. Edits inside
  function, exec and constraint bodies, comments and moved text leave it as it is.
- **repaired**: the ranges the recovery blanked, if any.

## Tests

```
npm run grammar:wasm      # build the grammar (once, and after grammar changes)
npm run test:walker       # all walker tests
npm run test:walker:update  # regenerate the golden .expected files after a deliberate change
```

- `test/walker/golden/`: PSS inputs written for these tests, each with its expected summary,
  checked by hand. Review every changed `.expected` file before committing it. Inputs that must
  not be committed (LRM examples, labs) can be kept in `test/walker/golden/local/`, which git
  ignores.
- `walker.test.ts`, `doxygen.test.ts`, `docTable.test.ts`: one rule per test. Each golden input with doc comments also
  has a `NAME.docs.expected` file: its doc table, the hover text and the doc problems.
- `corpus.test.ts`: every grammar corpus section, and the LRM examples and labs when present
  locally, through a structural audit (`audit.ts`), with timings.
- `robustness.test.ts`: random truncations and edits (seeded: `PSS_FUZZ_SEED`,
  `PSS_FUZZ_ROUNDS`); incremental reparses must give the same summary as fresh ones.
