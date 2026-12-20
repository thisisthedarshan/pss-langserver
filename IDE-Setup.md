# IDE Setup Guide for PSS Language Server

This guide is aimed to help you setup the PSS Language server for your favourite IDE.

> [!NOTE]
> Before integrating with any IDE (Other than VS Code), please ensure you have installed the language server globally by running:
>
>```bash
> npm install -g pss-langserver
>```
>
> This installs the `pss-langserver` command, which you can start using the `--stdio` option (among others).
>
> Before running the above command, ensure NodeJS is installed on your system.
> If not, just get it [from here](https://nodejs.org/en/download)

-------------------------------------------------------------------------

## Instructions for

1. [Visual Studio Code](#visual-studio-code)
2. [Vim or GViM](#vim-or-gvim)
3. [NeoVim](#neovim)
4. [Emacs](#emacs)
5. [Notepad++](#notepad)
6. [Sublime Text](#sublime-text)

### [Visual Studio Code](https://code.visualstudio.com/)

- **Extension:** Install via one of these methods:
  - VS Code Marketplace: Search `Darshan.dsp-vsc-pss` in Extensions view (`Ctrl+Shift+X` or `Cmd+Shift+X`) and click **Install**.
  - Quick Open: Run `ext install darshan.dsp-vsc-pss` in `Ctrl+P`.
  - Repository: Follow [Installation Guide](https://github.com/thisisthedarshan/vscode-pss/blob/main/INSTALL.md).
- **Config:** Add to `settings.json`:

  ```json
  {
    "PSS.tabspaces": 4,
    "PSS.formatPatterns": ["=", "//"],
    "PSS.alignScope": "chunk",
    "PSS.wrapAt": 0,
    "PSS.autoFormatHeader": false,
    "PSS.fileAuthor": "",
    "PSS.primaryFileList": ""
  }
  ```

  The same settings are on the settings page under **Extensions → PSS**, each with an example of what it does.

### [Vim](https://www.vim.org/) or GViM

Tested with Vim 9.1 and [vim-lsp](https://github.com/prabirshrestha/vim-lsp): diagnostics, hover, completion, signature help, go to definition, references, semantic highlighting and formatting all work (the server has no rename yet).

1. **Install vim-lsp.** With [vim-plug](https://github.com/junegunn/vim-plug), add it between `plug#begin()` and `plug#end()` in your `~/.vimrc`, then run `:PlugInstall`:

   ```vim
   call plug#begin()
   Plug 'prabirshrestha/vim-lsp'
   call plug#end()
   ```

   Without a plugin manager: `git clone https://github.com/prabirshrestha/vim-lsp ~/.vim/pack/plugins/start/vim-lsp`.

2. **Register the server.** Add this to `~/.vimrc`, after `plug#end()`:

   ```vim
   autocmd BufNewFile,BufRead *.pss setfiletype pss
   let g:lsp_semantic_enabled = 1

   " The project root: the nearest folder above the file holding a file list (.f, .psf) or .git.
   function! PssRoot() abort
     let l:dir = expand('%:p:h')
     while 1
       if !empty(glob(l:dir . '/*.f', 1, 1)) || !empty(glob(l:dir . '/*.psf', 1, 1)) || isdirectory(l:dir . '/.git')
         return l:dir
       endif
       let l:up = fnamemodify(l:dir, ':h')
       if l:up ==# l:dir | return getcwd() | endif
       let l:dir = l:up
     endwhile
   endfunction

   augroup pss_lsp
     autocmd!
     autocmd User lsp_setup call lsp#register_server({
           \ 'name': 'pss',
           \ 'cmd': {server_info -> ['pss-langserver', '--stdio']},
           \ 'root_uri': {server_info -> lsp#utils#path_to_uri(PssRoot())},
           \ 'allowlist': ['pss'],
           \ 'initialization_options': {'lexicalTokens': v:true},
           \ 'workspace_config': {'PSS': {
           \   'tabspaces': 4,
           \   'formatPatterns': ['=', '//'],
           \   'alignScope': 'chunk',
           \   'wrapAt': 0,
           \   'primaryFileList': '',
           \ }},
           \ })
     autocmd User lsp_buffer_enabled call s:pss_buffer()
   augroup END

   function! s:pss_buffer() abort
     if &filetype !=# 'pss' | return | endif
     setlocal omnifunc=lsp#complete signcolumn=yes
     nmap <buffer> gd <plug>(lsp-definition)
     nmap <buffer> gD <plug>(lsp-declaration)
     nmap <buffer> gy <plug>(lsp-type-definition)
     nmap <buffer> gi <plug>(lsp-implementation)
     nmap <buffer> gr <plug>(lsp-references)
     nmap <buffer> K <plug>(lsp-hover)
     nmap <buffer> [g <plug>(lsp-previous-diagnostic)
     nmap <buffer> ]g <plug>(lsp-next-diagnostic)
     command! -buffer PssFormat LspDocumentFormatSync
   endfunction
   ```

   To run a build of this repository instead of the npm package, use `'cmd': {server_info -> ['node', '/path/to/pss-langserver/dist/pss-langserver.js', '--stdio']}`.

3. **Check it.** Open a `.pss` file and run `:LspStatus`: `pss` should be `running`. Then `K` shows a hover, `gd` jumps to a declaration, `gy` to the type of the name under the cursor, `gi` lists the extensions and derived types of a type, `gr` lists references, `<C-x><C-o>` completes, and `:PssFormat` formats the file.

**Notes**

- The settings go under `workspace_config` as one `PSS` dictionary, with the setting names of the VS Code extension without `PSS.`: `tabspaces`, `formatPatterns`, `alignScope` (`chunk` or `global`), `wrapAt` (`0`: never wrap), `autoFormatHeader`, `fileAuthor`, and `primaryFileList`. The server reads them when it starts; restart it (`:LspStopServer`, then reopen the file) after changing them.
- The root decides which files are indexed. With several file lists in the root, each is a project of its own; set `primaryFileList` (relative to the root, or absolute) to make one of them the project. `:echo lsp#send_request('pss', {'method': 'pss/fileLists', 'params': {}, 'on_notification': {d -> execute('echomsg string(d.response.result)', '')}})` shows the lists the server found.
- Environment variables in file lists (`$LAB_DIR/top.f`) come from the environment Vim was started in.
- All highlighting comes from the server. `lexicalTokens` asks it to send keywords, strings, numbers, operators and comments as semantic tokens too, on top of the names (types, fields, functions, enum items), so no PSS syntax file is needed. vim-lsp colours them through the `LspSemantic*` highlight groups (`LspSemanticKeyword`, `LspSemanticString`, `LspSemanticDeclarationClass`, ...), linked to the usual groups; relink any of them to change a colour, for example `highlight link LspSemanticKeyword Keyword`. The option works the same in any editor that has no PSS grammar of its own.
- When a newer release is out on GitHub, the server says so once when it starts (in `:messages`). Add `'checkForUpdates': v:false` to `initialization_options` to turn that off.
- To format on save: `autocmd BufWritePre *.pss LspDocumentFormatSync`.
- Problems: `let g:lsp_log_file = expand('~/vim-lsp.log')` logs every message between Vim and the server.

### [NeoVim](https://neovim.io/)

- **Plugin:** `use 'neovim/nvim-lspconfig'`
- **Config:** Add to `init.lua`:

  ```lua
  require('lspconfig').pss_langserver.setup({
    cmd = {'pss-langserver', '--stdio'},
    filetypes = {'pss'},
    settings = {
      ["PSS.tabspaces"] = 4,
      ["PSS.fileAuthor"] = "",
      ["PSS.formatPatterns"] = {"=", "//"},
      ["PSS.autoFormatHeader"] = false,
      ["PSS.wrapAt"] = 0
    }
  })
  vim.filetype.add({extension = {pss = 'pss'}})
  ```

### [Emacs](https://www.gnu.org/software/emacs/)

- **Plugin:** Install `lsp-mode` from MELPA
- **Config:** Add to Emacs config:

  ```elisp
  (require 'lsp-mode)
  (lsp-register-client
   (make-lsp-client :new-id 'pss
                    :new-command '("pss-langserver" "--stdio")
                    :new-root-language-id "pss"
                    :new-file-types '("pss")))
  (setq lsp-clients-configuration
        `(pss (:settings (("PSS.tabspaces" . 4)
                          ("PSS.fileAuthor" . "")
                          ("PSS.formatPatterns" . ("=" "//"))
                          ("PSS.autoFormatHeader" . nil)
                          ("PSS.wrapAt" . 0)))))
  (add-to-list 'auto-mode-alist '("\\.pss\\'" . pss-mode))
  ```

### [Notepad++](https://notepad-plus-plus.org/)

- **Plugin:** Install `npp-lsp` via Plugin Manager
- **Config:** In `npp-lsp` Settings > Servers:
  - Name: `PSS`, Command: `pss-langserver --stdio`, Extensions: `.pss`
  - Initialization Options:

    ```json
    {
      "PSS.tabspaces": 4,
      "PSS.fileAuthor": "",
      "PSS.formatPatterns": ["=", "//"],
      "PSS.autoFormatHeader": false,
      "PSS.wrapAt": 0
    }
    ```

### [Sublime Text](https://www.sublimetext.com/)

- **Plugin:** Install `LSP` from Package Control
- **Config:** In `LSP.sublime-settings`:

  ```json
  {
    "clients": {
      "pss": {
        "command": ["pss-langserver", "--stdio"],
        "selector": "source.pss",
        "settings": {
          "PSS.tabspaces": 4,
          "PSS.fileAuthor": "",
          "PSS.formatPatterns": ["=", "//"],
          "PSS.autoFormatHeader": false,
          "PSS.wrapAt": 0
        }
      }
    }
  }
  ```
