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
 * A harness for the intellisense engine. Sources may be unfinished, as they
 * are while typing; `‸` marks the cursor (one file of a project has it).
 */

import { getParser } from '../walker/helpers';
import { summarizeWithRecovery } from '../../src/walker/recovery';
import { ProjectIndex, type FileId } from '../../src/index/projectIndex';
import { Resolver } from '../../src/index/resolver';
import { Typer } from '../../src/index/typer';
import { addCoreLibrary } from '../../src/index/coreLibrary';
import { Engine } from '../../src/intellisense/engine';

export const CURSOR = '‸';

export interface Setup {
  engine: Engine;
  index: ProjectIndex;
  typer: Typer;
  ids: Map<string, FileId>;
  texts: Map<string, string>;
  /** The file with the cursor, and the cursor's offset in its text. */
  file: FileId;
  offset: number;
}

export async function setup(files: Record<string, string> | string, opts: { core?: boolean; standardTokenTypes?: boolean } = {}): Promise<Setup> {
  const all = typeof files === 'string' ? { 'test.pss': files } : files;
  const parser = await getParser();
  const index = new ProjectIndex();
  if (opts.core) addCoreLibrary(index, parser);
  const typer = new Typer(new Resolver(index));
  const ids = new Map<string, FileId>();
  const texts = new Map<string, string>();
  let file = -1;
  let offset = -1;
  for (const [path, raw] of Object.entries(all)) {
    const at = raw.indexOf(CURSOR);
    const text = raw.replace(CURSOR, '');
    const tree = parser.parse(text);
    const id = index.setFile(path, summarizeWithRecovery(parser, tree, text));
    typer.setTree(id, tree);
    ids.set(path, id);
    texts.set(path, text);
    if (at >= 0) {
      file = id;
      offset = at;
    }
  }
  const byId = new Map([...ids].map(([p, id]) => [id, texts.get(p)!]));
  const engine = new Engine({ parser, index, typer, textOf: (f) => byId.get(f), standardTokenTypes: opts.standardTokenTypes ?? false });
  return { engine, index, typer, ids, texts, file, offset };
}

/** The labels completion offers at the cursor, in order. */
export async function labels(files: Record<string, string> | string, opts: { core?: boolean } = {}): Promise<string[]> {
  const s = await setup(files, opts);
  return s.engine.complete(s.file, s.offset).items.map((i) => i.label);
}
