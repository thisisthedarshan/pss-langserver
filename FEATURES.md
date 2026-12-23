# PSS Language Server: features and settings

This page is for people setting the server up in an editor, or writing a client for it. For installing, see the [README](README.md); for editor-specific steps, the [IDE setup guide](IDE-Setup.md).

- [Projects and file lists](#projects-and-file-lists)
- [Settings](#settings)
- [Initialization options](#initialization-options)
- [Language features](#language-features)
- [Doc comments](#doc-comments)
- [Formatting](#formatting)
- [Custom requests and notifications](#custom-requests-and-notifications)

## Projects and file lists

The server indexes every `.pss` file under the workspace folders. Names resolve across files the way PSS 3.1 says: through packages, imports, `extend` and the core library.

To say which files make up a project, use a file list (`.f` or `.psf`). It names `.pss` files and other lists, separated by spaces or line breaks:

```f
// the shared types
common.f
-f ip/blocks.f
src/top.pss  src/env.pss
-pss ${PROJ_ROOT}/shared/types.pss
```

- A path ending in `.f` or `.psf`, or one after `-f`/`-F`, includes that list; a cycle is broken. Problems with a list go to the server's log.
- Relative paths are relative to the list that names them. Paths may be quoted.
- `$VAR` and `${VAR}` come from the server's environment. A path that uses a variable that is not set is skipped.
- A path on another computer (`\\host\share`) is skipped, unless the list is there too or the path starts with a variable that is set to that share.
- `//` and `#` start a comment. Paths that do not end in `.pss` (C or SystemVerilog sources for another tool) and other options are ignored.

Files named by the same list see each other; a list included by another belongs to that project. When there are several top-level lists, each is a project of its own, unless the setting `PSS.primaryFileList` picks one.

## Settings

The server reads the `PSS` section of the workspace configuration (`workspace/configuration`), and reads it again when the client says it changed. Every setting is optional.

| Setting | Type | Default | What it does |
| --- | --- | --- | --- |
| `PSS.tabspaces` | number, 1 to 9 | `4` | Spaces per indent level. |
| `PSS.formatPatterns` | string array | `["=", "//"]` | Tokens lined up across nearby lines, in the order given. A pattern matches whole tokens only: `=` never matches `<=` or `==`. |
| `PSS.alignScope` | `chunk` or `global` | `chunk` | `chunk`: a group of aligned lines ends after 3 lines without the pattern. `global`: the whole `{ }` block lines up. |
| `PSS.wrapAt` | number | `0` | Wrap lines wider than this, at 69 columns or more. `0` never wraps. |
| `PSS.autoFormatHeader` | boolean | `false` | Add or update the Doxygen file header when formatting. |
| `PSS.fileAuthor` | string | `""` | Author for the file header. |
| `PSS.primaryFileList` | string | `""` | The file list that is the project, absolute or relative to the first workspace folder. Empty: every top-level list is a project. |

## Initialization options

Options a client passes in `initializationOptions` when it starts the server:

| Option | Default | What it does |
| --- | --- | --- |
| `lexicalTokens: true` | off | Send keywords, strings, numbers, operators and comments as semantic tokens too, for editors with no PSS grammar of their own (Vim, for one). |
| `semanticTokenTypes: "pss"` or `"standard"` | from the client's capabilities | Use the PSS token types (`component`, `action`, `buffer`, ...) or only the standard LSP ones. By default the server uses the PSS types unless the client lists the types it knows and they are not among them. |
| `checkForUpdates: false` | on | Don't check GitHub for a newer release. A client that ships the server, like the VS Code extension, turns it off. |
| `numberBitEdits: { command, token }` | off | Make each bit in a number's hover a link that runs `command` to flip that bit. `token` (16 characters or more) goes with every link, so the client can refuse links it did not ask for. |

## Language features

| LSP request | What it gives |
| --- | --- |
| Diagnostics | Syntax errors, names that don't resolve, type mismatches, values outside a field's domain, misplaced declarations. |
| Hover | A name's declaration and doc comment; a package's purpose and contents; a number in decimal, hex and binary. |
| Completion | Names in scope, members after `.`, package contents after `::`, what fits in a constraint, keywords, and Doxygen commands inside doc comments. |
| Signature help | Parameters of the function being called, with their doc comments. |
| Definition, declaration | Where a name is declared. For a package, every `package` statement of it. |
| Type definition | Where the type of a field, handle, parameter or function call is declared. |
| Implementation | For a type, its `extend` statements and the types derived from it. |
| References | Every use of a name across the project, including `@param` mentions in doc comments. |
| Semantic tokens | Full, range and delta. Names by kind, with modifiers (declaration, written, static, abstract, deprecated, core library, `rand`, the kind of type a value holds), and switched-off `compile if` branches as inactive. |
| Formatting | See [Formatting](#formatting). |

When a newer release is out on GitHub, the server says so once after it starts. It fetches only the public release list and sends nothing about you or your project; a failed check is silent.

## Doc comments

The server reads Doxygen comments, `/** */`, `/*! */`, `///`, `//!` and `///<` after a member, and shows them in hover and completion. A comment documents the declaration right after it, or, with `<`, the one before it on the same line.

## Formatting

The formatter changes whitespace only, and checks that: if a result would change any token, it gives back the file as it was.

- Braces in the Google style: `{` on the line of its header, `}` on its own line.
- One space after commas and around binary operators, the user's blank lines kept.
- Strings, triple-quoted code and lines it cannot parse are left exactly as written.
- `formatPatterns` line up visually, measured as the editor shows them (tabs and wide characters included).
- With `wrapAt`, long calls break after `(` and each comma, one indent past where the call starts; long expressions break before their lowest-precedence operator.

`pss-format` runs the same formatter from the command line; see the [README](README.md#formatting-from-the-command-line).

## Custom requests and notifications

### `pss/fileLists` (request, and notification from the server)

The file lists the server found, and the primary one if it is set: `{ lists: string[], primary?: string }`, with absolute paths. A client sends the request with no parameters; the server sends the same object as a notification whenever the lists change. The VS Code extension uses it for its status bar picker.

### `dsp/RequestDoxygenGeneration` (request)

A Doxygen comment template for the declaration on a line.

- Parameters: `{ line: string, lineNumber: number, fileURI: string }`, where `lineNumber` is one-based and `line` is the text of that line.
- Result: `{ keyword: string, content: string }`: the name documented (empty when the line declares nothing) and the comment to insert above the line.
