#!/usr/bin/env node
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
 * pss-format: the formatter from the command line. Options come from the
 * defaults, then a .pss-format.json file (--config, or the nearest one above
 * each file), then the flags.
 */

import * as fs from 'fs';
import * as path from 'path';
import { formatText } from './format/formatter';
import { updateHeader } from './format/header';
import { loadConfigFile, normalizeOptions, readConfig } from './format/options';
import { loadPssParser } from './walker/parser';

const USAGE = `usage: pss-format [options] <file.pss ...>

  --write                     rewrite the files (default: print the result of one file)
  --check                     exit 1 if any file would change, and list those files
  --config <file>             options file (default: nearest .pss-format.json above each file)
  --tabspaces <1-9>           spaces per indent level (default 4)
  --pattern <p>               align on this token; repeat for more, in order (default: = and //)
  --no-patterns               align nothing
  --align-scope chunk|global  align in chunks, or across each { } block (default chunk)
  --wrap-at <n>               wrap lines wider than n columns, at least 69; 0: never (default)
  --header                    add or update the doxygen file header
  --author <name>             author for the file header
  -h, --help                  show this help

The options file uses the setting names without "PSS.", for example
{ "tabspaces": 2, "formatPatterns": ["="], "alignScope": "global", "wrapAt": 100 }.
Exit status: 0 done, 1 --check found files to change, 2 bad options or unreadable files.
`;

interface Out { write(s: string): unknown }

class UsageError extends Error {}

function parseArgs(argv: string[]): { flags: Record<string, unknown>; files: string[]; write: boolean; check: boolean; config?: string; help: boolean } {
  const flags: Record<string, unknown> = {};
  const files: string[] = [];
  let write = false, check = false, help = false, config: string | undefined;
  const patterns: string[] = [];
  let noPatterns = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = (): string => {
      const v = argv[++i];
      if (v === undefined) throw new UsageError(`${a} needs a value`);
      return v;
    };
    const int = (lo: number, hi: number): number => {
      const v = value();
      if (!/^\d+$/.test(v) || +v < lo || +v > hi) throw new UsageError(`${a} expects a whole number from ${lo} to ${hi}, not "${v}"`);
      return +v;
    };
    switch (a) {
      case '--write': write = true; break;
      case '--check': check = true; break;
      case '--config': config = value(); break;
      case '--tabspaces': flags.tabspaces = int(1, 9); break;
      case '--pattern': patterns.push(value()); break;
      case '--no-patterns': noPatterns = true; break;
      case '--align-scope': {
        const v = value();
        if (v !== 'chunk' && v !== 'global') throw new UsageError(`--align-scope expects chunk or global, not "${v}"`);
        flags.alignScope = v;
        break;
      }
      case '--wrap-at': flags.wrapAt = int(0, 10000); break;
      case '--header': flags.autoFormatHeader = true; break;
      case '--author': flags.fileAuthor = value(); break;
      case '-h': case '--help': help = true; break;
      default:
        if (a.startsWith('-')) throw new UsageError(`unknown option ${a}`);
        files.push(a);
    }
  }
  if (noPatterns) flags.formatPatterns = [];
  else if (patterns.length) flags.formatPatterns = patterns;
  if (write && check) throw new UsageError('--write and --check cannot be used together');
  if (!help && !files.length) throw new UsageError('no files given');
  if (!help && !write && !check && files.length > 1) throw new UsageError('give one file to print, or use --write or --check');
  return { flags, files, write, check, config, help };
}

/** Runs pss-format with `argv` (without node and the script); returns the exit status. */
export async function main(argv: string[], out: Out = process.stdout, err: Out = process.stderr): Promise<number> {
  let args: ReturnType<typeof parseArgs>;
  let fixed: Record<string, unknown> | undefined;
  try {
    args = parseArgs(argv);
    if (args.help) { out.write(USAGE); return 0; }
    if (args.config) fixed = readConfig(args.config);
  } catch (e) {
    err.write(`pss-format: ${(e as Error).message}\n${e instanceof UsageError ? 'run pss-format --help for the options\n' : ''}`);
    return 2;
  }
  const parser = await loadPssParser();
  let status = 0;
  try {
    for (const file of args.files) {
      let text: string;
      let options;
      try {
        text = fs.readFileSync(file, 'utf8');
        options = normalizeOptions({ ...(fixed ?? loadConfigFile(path.dirname(path.resolve(file))) ?? {}), ...args.flags });
      } catch (e) {
        err.write(`pss-format: ${(e as Error).message}\n`);
        status = 2;
        continue;
      }
      const input = options.autoFormatHeader ? updateHeader(text, file, options.fileAuthor) : text;
      const r = formatText(input, (t) => parser.parse(t), options);
      if (r.refused) err.write(`pss-format: ${file}: left unchanged, ${r.refused}\n`);
      const result = r.refused ? text : r.text;
      if (args.check) {
        if (result !== text) { out.write(`${file}\n`); status ||= 1; }
      } else if (args.write) {
        if (result !== text) fs.writeFileSync(file, result);
      } else out.write(result);
    }
  } finally {
    parser.delete();
  }
  return status;
}

if (require.main === module) void main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
