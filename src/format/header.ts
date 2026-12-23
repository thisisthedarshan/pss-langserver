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
 * The doxygen file header that PSS.autoFormatHeader keeps up to date: @file,
 * @date (the file's creation time), @author and "Last Modified on:". Moved
 * unchanged from the old formatter.
 */

import * as fs from 'fs';
import * as path from 'path';

export function formatDate(date: Date): string {
  const options: Intl.DateTimeFormatOptions = {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZoneName: 'short',
  };
  return date.toLocaleString('en-US', options).replace(/,/, '').replace(/(\d+):(\d+) (AM|PM)/, '$1:$2 $3');
}

/** `text` with its header added or updated for `filePath` (which need not exist on disk). */
export function updateHeader(text: string, filePath: string, author: string, now = new Date()): string {
  let born = now;
  try { born = fs.statSync(filePath).birthtime; } catch { /* unsaved file: created now */ }
  return formatFileHeader(text, path.basename(filePath), formatDate(born), formatDate(now), author);
}

export function formatFileHeader(content: string, fileName: string, creationDate: string, lastModifiedDate: string, author: string): string {
  const headerRegex = /^\/\*\*[\s\S]*?\*\/\n?/;

  if (headerRegex.test(content)) {
    const header = content.match(headerRegex)![0];
    const headerLines = header
      .replace(/^\/\*\*\s*\n/, '')
      .trimEnd().slice(0, -2).trimEnd() // the closing */
      .split('\n')
      .map(line => line.replace(/^\s*\*\s?/, ''))
      .filter(line => line !== '');

    const hasFileTag = headerLines.some(line => line.trim().startsWith('@file'));
    const hasAuthorTag = headerLines.some(line => line.trim().startsWith('@author'));
    const hasDateTag = headerLines.some(line => line.trim().startsWith('@date'));
    const hasLastModified = headerLines.some(line => line.trim().startsWith('Last Modified on:'));

    let newHeaderLines = [];
    if (!hasFileTag) {
      newHeaderLines.push(`@file ${fileName}`);
    }
    for (const line of headerLines) {
      if (!line.trim().startsWith('@author') &&
        !line.trim().startsWith('Last Modified on:') &&
        (hasDateTag || !line.trim().startsWith('@date'))) {
        newHeaderLines.push(line);
      }
    }
    if (!hasDateTag) {
      newHeaderLines.push(`@date ${creationDate}`);
    }
    if (!hasAuthorTag) {
      newHeaderLines.push(`@author ${author}`);
    } else {
      const authorLine = headerLines.find(line => line.trim().startsWith('@author'));
      newHeaderLines.push(authorLine || `@author ${author}`);
    }
    newHeaderLines.push(`Last Modified on: ${lastModifiedDate}`);

    const newHeader = [
      '/**',
      ...newHeaderLines.map(line => ` * ${line}`),
      ' */'
    ].join('\n') + '\n';

    return content.replace(headerRegex, () => newHeader); // a function: `$&` in the header is text
  }

  const newHeader = `/**
 * @file ${fileName}
 * @brief 
 * @date ${creationDate}
 * @author ${author}
 * Last Modified on: ${lastModifiedDate}
 */
`;
  return newHeader + content;
}
