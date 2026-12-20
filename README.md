# Language server for PSS

[![NPM Version](https://img.shields.io/npm/v/pss-langserver)](https://www.npmjs.com/package/pss-langserver)
![NPM Downloads](https://img.shields.io/npm/d18m/pss-langserver?label=NPM%20Downloads)
[![NPM License](https://img.shields.io/npm/l/pss-langserver)](LICENSE)

A [Language Server Protocol](https://microsoft.github.io/language-server-protocol/) server for Accellera's [Portable Test and Stimulus Standard](https://www.accellera.org/downloads/standards/portable-stimulus) (PSS), following the PSS 3.1 language reference manual. It works in any editor with an LSP client: VS Code (through the [PSS extension](https://github.com/thisisthedarshan/vscode-pss), which bundles it), Vim, Neovim, Emacs, Sublime Text and others.

It parses PSS with a [Tree-sitter](https://tree-sitter.github.io/) grammar, indexes every file of the project and resolves names the way the standard does: packages and imports, `extend`, inheritance, templates, and the core library.

## What it does

- **Diagnostics** as you type: syntax errors, names that don't resolve, types that don't match, values outside a field's domain, misplaced declarations, and more.
- **Hover**: a name's declaration and doc comment; a number's value in decimal, hex and binary.
- **Completion** that knows the scope: members after `.`, package contents after `::`, what fits inside a constraint, Doxygen commands in doc comments. **Signature help** for functions, core library included.
- **Navigation**: go to definition, declaration, type definition and implementation (a type's `extend` statements and derived types), and find references.
- **Semantic highlighting**: names coloured by what they are, and switched-off `compile if` branches greyed out. Editors without a PSS grammar can ask for keywords, strings, numbers and comments too.
- **Formatting** that only changes whitespace and never touches strings, triple-quoted code or lines it cannot parse. The same formatter runs from the command line as `pss-format`.
- **Projects from file lists** (`.f`, `.psf`), nested, with environment variables.

[FEATURES.md](FEATURES.md) describes each of these, the settings, and the server's custom requests.

## Installing

You need [Node.js](https://nodejs.org/en/download) 18 or later.

```bash
npm install -g pss-langserver
```

This installs two commands: `pss-langserver`, which your editor starts with `pss-langserver --stdio`, and `pss-format`. Update with `npm update -g pss-langserver`; the server also tells you when a newer release is out on GitHub.

The [IDE setup guide](IDE-Setup.md) shows how to set it up in each editor. If yours is missing, a pull request with the steps is welcome.

## Formatting from the command line

```bash
pss-format top.pss                 # print the formatted file
pss-format --write src/*.pss       # format in place
pss-format --check src/*.pss       # list files that would change; exit 1 if any
```

Options come from flags, or from the nearest `.pss-format.json` above each file, which uses the setting names without `PSS.`:

```json
{ "tabspaces": 2, "formatPatterns": ["="], "alignScope": "global", "wrapAt": 100 }
```

Run `pss-format --help` for every flag.

## Building from source

```bash
git clone https://github.com/thisisthedarshan/pss-langserver.git
cd pss-langserver
npm install
npm run rebuild      # generates the grammar, builds it to WebAssembly, compiles the server
```

`npm run build` recompiles the server alone once the grammar is built, and `npm run dev` recompiles on every change. The tests are in suites: `npm run test:walker`, `test:index`, `test:intellisense`, `test:server` and `test:format`, and `npm run grammar:test` runs the grammar's own tests. To try a build in an editor, point it at `node /path/to/pss-langserver/dist/pss-langserver.js --stdio`.

## Contributing

Bug reports, ideas and pull requests are welcome on [GitHub](https://github.com/thisisthedarshan/pss-langserver/issues). The [changelog](CHANGELOG.md) lists what changed in each release.

## License

Released under the [GNU General Public License v3.0](LICENSE).
