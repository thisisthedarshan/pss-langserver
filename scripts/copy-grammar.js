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
 * Copies the compiled PSS grammar into dist/, where the server looks for it
 * at run time (src/walker/parser.ts, findGrammarWasm). Fails with the command
 * to run when the grammar has not been built.
 */

const fs = require('fs');
const path = require('path');

const from = path.join(__dirname, '..', 'src', 'grammar', 'treesitter', 'tree-sitter-pss.wasm');
const to = path.join(__dirname, '..', 'dist', 'tree-sitter-pss.wasm');

if (!fs.existsSync(from)) {
  console.error(`${path.relative(process.cwd(), from)} is missing: run "npm run grammar:wasm" first.`);
  process.exit(1);
}
fs.mkdirSync(path.dirname(to), { recursive: true });
fs.copyFileSync(from, to);
console.log(`copied ${path.relative(process.cwd(), from)} to ${path.relative(process.cwd(), to)}`);
