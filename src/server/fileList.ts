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
 * File lists (`*.f`, `*.psf`): the files of one project, in source order.
 *
 * Plain text, tokens separated by spaces or line breaks. A token is a path,
 * or `-pss` followed by a path; `-f`/`-F` followed by a path, or a path
 * ending in `.f` or `.psf` on its own, includes another list (a cycle is
 * reported and broken). `//` and `#` start a comment to the end of the line;
 * paths may be quoted; `$VAR` and `${VAR}` are replaced from the environment,
 * and a path naming a variable that is not set is reported and skipped.
 * Relative paths are relative to the directory of the list that names them.
 * On Windows, a path on another computer (`\\\\host\\share`) is reported and
 * skipped, unless the list is on that computer or the path starts with a
 * variable whose value names it: a list alone does not decide which computers
 * this one connects to.
 * Paths that do not end in `.pss` (C or SystemVerilog sources the same list
 * feeds another tool) are ignored, and so are other options, which are
 * reported.
 */

import * as path from 'path';

export interface FileListProblem {
  list: string;
  message: string;
}

export interface FileList {
  /** The PSS files, absolute, in order, each once. */
  files: string[];
  /** Every list read (this one and the ones it includes). */
  lists: string[];
  problems: FileListProblem[];
}

const LIST_EXT = /\.(f|psf)$/i;
const MAX_NESTING = 100;

export const isFileList = (p: string): boolean => LIST_EXT.test(p);

/** Reads a file list and those it includes. `read` gives a file's text, or undefined when it cannot be read. */
export function readFileList(listPath: string, read: (p: string) => string | undefined, env: NodeJS.ProcessEnv = process.env, lib: path.PlatformPath = path): FileList {
  const out: FileList = { files: [], lists: [], problems: [] };
  const seen = new Set<string>();
  const done = new Set<string>();
  const visit = (list: string, stack: string[]): void => {
    if (stack.includes(list)) {
      out.problems.push({ list: stack[stack.length - 1]!, message: `${lib.basename(list)} includes itself (through ${stack.map((s) => lib.basename(s)).join(' → ')}); the inclusion is ignored.` });
      return;
    }
    if (done.has(list)) return; // its files are already in the project
    if (stack.length >= MAX_NESTING) {
      out.problems.push({ list: stack[stack.length - 1]!, message: `${lib.basename(list)} is skipped: file lists are nested more than ${MAX_NESTING} deep.` });
      return;
    }
    done.add(list);
    const text = read(list);
    if (text === undefined) {
      out.problems.push({ list: stack[stack.length - 1] ?? list, message: `Cannot read the file list ${list}.` });
      return;
    }
    out.lists.push(list);
    const dir = lib.dirname(list);
    const toks = tokens(text);
    /** The path a token names, or undefined (reported) when a variable is not set or it is on another computer. */
    const resolve = (raw: string): string | undefined => {
      const unset = [...raw.matchAll(VARIABLE)].map((m) => m[1] ?? m[2]!).filter((v) => env[v] === undefined);
      if (unset.length) {
        out.problems.push({ list, message: `${raw} is skipped: the environment variable${unset.length > 1 ? 's' : ''} ${unset.map((v) => '$' + v).join(', ')} ${unset.length > 1 ? 'are' : 'is'} not set.` });
        return undefined;
      }
      const p = lib.resolve(dir, raw.replace(VARIABLE, (_, a: string | undefined, b: string | undefined) => env[a ?? b!]!));
      const lead = /^\$(?:\{(\w+)\}|(\w+))/.exec(raw);
      const root = lead && env[(lead[1] ?? lead[2])!]!;
      // a share the user's own variable names in full
      const trusted = root && /^[\\/]{2}[^\\/]+[\\/]/.test(root) ? [list, root] : [list];
      if (otherHost(p, trusted, lib)) {
        out.problems.push({ list, message: `${raw} is skipped: it is on another computer. Use a mapped drive, or a variable set to the share.` });
        return undefined;
      }
      return p;
    };
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i]!;
      if (t === '-pss' || t === '-f' || t === '-F') {
        const raw = toks[++i];
        if (raw === undefined) {
          out.problems.push({ list, message: `${t} at the end of the list has no path.` });
          break;
        }
        const arg = resolve(raw);
        if (arg === undefined) continue;
        if (t === '-pss') add(arg);
        else visit(arg, [...stack, list]);
      } else if (t.startsWith('-') || t.startsWith('+')) {
        out.problems.push({ list, message: `Option ${t} is not used by the PSS language server and is skipped.` });
      } else {
        const arg = resolve(t);
        if (arg === undefined) continue;
        if (isFileList(arg)) visit(arg, [...stack, list]);
        else add(arg);
      }
    }
  };
  const add = (p: string) => {
    if (!p.toLowerCase().endsWith('.pss') || seen.has(p)) return;
    seen.add(p);
    out.files.push(p);
  };
  visit(lib.resolve(listPath), []);
  return out;
}

const VARIABLE = /\$\{(\w+)\}|\$(\w+)/g;

/** The tokens of a list: comments dropped, quotes removed. */
function tokens(text: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\/\/|#)[^\n]*|(\S+)/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m[3]) continue;
    out.push(m[1] ?? m[2] ?? m[4]!);
  }
  return out;
}

/** Whether, on Windows, `p` is a network path (`\\\\host\\share`) to a computer that none of the `known` paths is on: opening it would sign in there. */
export function otherHost(p: string, known: string[], lib: path.PlatformPath = path): boolean {
  if (lib.sep !== '\\') return false;
  const host = (x: string) => /^[\\/]{2}([^\\/]+)/.exec(x)?.[1]!.toLowerCase();
  const h = host(p);
  return h !== undefined && !known.some((k) => host(k) === h);
}
