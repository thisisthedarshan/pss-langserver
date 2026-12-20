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
 * Which files of the workspace see each other.
 *
 * A file named in one or more file lists (`*.f`, `*.psf`) sees the files of
 * those lists and the core library, nothing else. A file in no list sees
 * every file that is in no list either: the workspace folder is one project
 * (PSS has no cross-folder rules), as when there are no lists at all.
 *
 * Within what a file sees, a folder often holds several projects that each
 * declare the same names (a series of labs, each extending the same
 * component). When a name has declarations in several files, the ones
 * nearest the referring file win: fewest directory steps between the two.
 * Conflicts (two fields of one name, a name declared twice) are reported
 * only between files that are surely in one project: they share a file
 * list, or, with no lists, one's directory contains the other's.
 */

import * as path from 'path';
import { isCorePath } from './coreLibrary';

export class ProjectScope {
  /** List file → the files it names (absolute paths). */
  private readonly lists = new Map<string, ReadonlySet<string>>();
  /** File → the lists naming it. */
  private listsOf = new Map<string, string[]>();
  private dirs = new Map<string, string[]>();
  /** Incremented when the lists change. */
  revision = 0;

  setList(listPath: string, files: readonly string[]): void {
    this.lists.set(listPath, new Set(files));
    this.rebuild();
  }

  removeList(listPath: string): void {
    if (this.lists.delete(listPath)) this.rebuild();
  }

  /** The file lists, by list file. */
  allLists(): ReadonlyMap<string, ReadonlySet<string>> {
    return this.lists;
  }

  /** The lists naming a file. */
  listsContaining(file: string): readonly string[] {
    return this.listsOf.get(file) ?? [];
  }

  private rebuild(): void {
    this.listsOf = new Map();
    for (const [list, files] of this.lists) {
      for (const f of files) {
        const l = this.listsOf.get(f);
        if (l) l.push(list);
        else this.listsOf.set(f, [list]);
      }
    }
    this.revision++;
  }

  /** Whether code in `from` can see declarations in `to`. */
  visible(from: string, to: string): boolean {
    if (from === to || isCorePath(to) || isCorePath(from)) return true;
    const a = this.listsOf.get(from);
    const b = this.listsOf.get(to);
    if (!a) return !b;
    if (!b) return false;
    return a.some((l) => this.lists.get(l)!.has(to));
  }

  /** Directory steps from one file to another (0: the same directory; core library files are nearest). */
  distance(from: string, to: string): number {
    if (isCorePath(to) || isCorePath(from)) return 0;
    const a = this.dirOf(from);
    const b = this.dirOf(to);
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    return a.length - i + (b.length - i);
  }

  /** Whether two files are surely in one project, so a conflict between them is an error. */
  related(a: string, b: string): boolean {
    if (a === b || isCorePath(a) || isCorePath(b)) return true;
    const la = this.listsOf.get(a);
    const lb = this.listsOf.get(b);
    if (la || lb) return !!la && !!lb && la.some((l) => lb.includes(l));
    const da = this.dirOf(a);
    const db = this.dirOf(b);
    const n = Math.min(da.length, db.length);
    for (let i = 0; i < n; i++) if (da[i] !== db[i]) return false;
    return true;
  }

  private dirOf(file: string): string[] {
    let d = this.dirs.get(file);
    if (!d) {
      d = path.dirname(file).split(/[\\/]+/).filter(Boolean);
      this.dirs.set(file, d);
    }
    return d;
  }
}

/**
 * Keeps, of declarations of one name found in several files, those visible
 * from `from` and, among them, those nearest it.
 */
export function nearest<T>(scope: ProjectScope, from: string, items: readonly T[], pathOf: (t: T) => string | undefined): T[] {
  if (!items.length) return items as T[];
  let best = Infinity;
  const kept: { t: T; d: number }[] = [];
  for (const t of items) {
    const p = pathOf(t);
    if (p === undefined) {
      kept.push({ t, d: -1 });
      continue;
    }
    if (!scope.visible(from, p)) continue;
    const d = scope.distance(from, p);
    kept.push({ t, d });
    if (d < best) best = d;
  }
  return kept.filter((k) => k.d < 0 || k.d === best).map((k) => k.t);
}
