/*
 * Copyright (C) 2025 Darshan(@thisisthedarshan)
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
 * The executable: creates the connection and starts the server
 * (src/server/server.ts).
 */

import { createConnection, ProposedFeatures } from 'vscode-languageserver/node';
import { currentVersion, version } from './version';
import { notify } from './helpers';
import { newerRelease, releaseMessage } from './server/releaseCheck';
import { startServer } from './server/server';

/* To make the process act like an actual executable */
const args = process.argv.slice(2);
if (args.includes('--version') || args.includes('-v')) {
  /* Show build information */
  version();
  process.exit(0);
}

/* Support all connection types - ipc, stdio, tcp */
const connection = createConnection(ProposedFeatures.all);

/* A client that updates the server itself (the VS Code extension bundles it) turns the release check off. */
let checkForUpdates = true;
startServer(connection, {
  onInitialize: (params) => {
    checkForUpdates = (params.initializationOptions as { checkForUpdates?: unknown } | undefined)?.checkForUpdates !== false;
  },
  onInitialized: () => {
    if (!checkForUpdates) return;
    const current = currentVersion();
    void newerRelease(current).then((r) => r && notify(connection, releaseMessage(r, current)));
  },
});

/* Start listening */
connection.listen();
