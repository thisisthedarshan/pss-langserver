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
 * The new-release check: once per start, the server asks GitHub for the
 * latest release of pss-langserver and tells the user when it is newer than
 * the running version. Nothing about the user or the workspace is sent; any
 * failure (offline, rate limit, an unexpected answer) is silent.
 */

export const RELEASES_API = 'https://api.github.com/repos/thisisthedarshan/pss-langserver/releases/latest';
const RELEASES_PAGE = 'https://github.com/thisisthedarshan/pss-langserver/releases/';

export interface Release {
  version: string;
  url: string;
}

/** `1.2.3` (with an optional `v`, and anything after a `-` or `+` ignored) as numbers. */
function parts(v: string): number[] | undefined {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:[-+].*)?$/.exec(v.trim());
  return m ? [m[1], m[2], m[3]].map((x) => Number(x ?? 0)) : undefined;
}

/** Whether release `latest` is newer than `current`; false when either is not a version. */
export function isNewer(latest: string, current: string): boolean {
  const a = parts(latest);
  const b = parts(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! > b[i]!;
  return false;
}

/** GitHub's answer for the latest release, checked: a version tag and a page of this project's releases. */
export function readRelease(body: unknown): Release | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const { tag_name: tag, html_url: url, draft, prerelease } = body as Record<string, unknown>;
  if (typeof tag !== 'string' || !parts(tag) || draft === true || prerelease === true) return undefined;
  const page = typeof url === 'string' && url.startsWith(RELEASES_PAGE) ? url : RELEASES_PAGE;
  return { version: tag.replace(/^v/, ''), url: page };
}

export type FetchJson = (url: string) => Promise<unknown>;

const fetchJson: FetchJson = async (url) => {
  const res = await fetch(url, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'pss-langserver' },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};

/** The latest release when it is newer than `current`, else undefined. */
export async function newerRelease(current: string, get: FetchJson = fetchJson): Promise<Release | undefined> {
  try {
    const r = readRelease(await get(RELEASES_API));
    return r && isNewer(r.version, current) ? r : undefined;
  } catch {
    return undefined;
  }
}

/** The message for a newer release. */
export function releaseMessage(r: Release, current: string): string {
  return `PSS Language Server ${r.version} is available (you have ${current}). Update with "npm install -g pss-langserver", or see ${r.url}`;
}
