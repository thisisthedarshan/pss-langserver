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

import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { isNewer, newerRelease, readRelease, RELEASES_API, releaseMessage } from '../../src/server/releaseCheck';

const github = (tag: string, extra: Record<string, unknown> = {}) => async (url: string) => {
  assert.equal(url, RELEASES_API);
  return { tag_name: tag, html_url: `https://github.com/thisisthedarshan/pss-langserver/releases/tag/${tag}`, ...extra };
};

test('versions: numeric parts compared in order, a leading v and suffixes ignored, nonsense never newer', () => {
  assert.ok(isNewer('v0.4.2', '0.4.1'));
  assert.ok(isNewer('0.10.0', '0.9.9'), 'numbers, not text');
  assert.ok(isNewer('1.0', '0.99.99'));
  assert.ok(!isNewer('v0.4.2', '0.4.2'));
  assert.ok(!isNewer('0.4.1', '0.4.2'));
  assert.ok(!isNewer('0.5.0-beta', '0.5.0'));
  assert.ok(!isNewer('latest', '0.1.0'));
  assert.ok(!isNewer('1.0.0', 'dev'));
});

test('release: a newer one is reported with its page; the same, an older or a broken answer is not', async () => {
  const r = await newerRelease('0.1.0', github('v0.4.2'));
  assert.deepEqual(r, { version: '0.4.2', url: 'https://github.com/thisisthedarshan/pss-langserver/releases/tag/v0.4.2' });
  assert.match(releaseMessage(r!, '0.1.0'), /0\.4\.2 is available \(you have 0\.1\.0\)/);
  assert.equal(await newerRelease('0.4.2', github('v0.4.2')), undefined);
  assert.equal(await newerRelease('0.5.0', github('v0.4.2')), undefined);
  assert.equal(await newerRelease('0.1.0', async () => { throw new Error('offline'); }), undefined);
  assert.equal(await newerRelease('0.1.0', async () => 'not json'), undefined);
  assert.equal(await newerRelease('0.1.0', github('v9.0.0', { prerelease: true })), undefined);
});

test('release: a page outside this project is replaced by the releases page', () => {
  assert.equal(readRelease({ tag_name: 'v1.0.0', html_url: 'https://example.com/x' })?.url, 'https://github.com/thisisthedarshan/pss-langserver/releases/');
});
