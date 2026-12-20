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
 * (src/server/server.ts). Formatting, which works on the text alone, and its
 * settings stay here.
 */

import {
  createConnection,
  ProposedFeatures,
  DidChangeConfigurationNotification,
  TextEdit,
  type Connection,
  type DidChangeConfigurationParams,
  type InitializeParams,
} from 'vscode-languageserver/node';
import { fileURLToPath } from 'url';
import { formatDocument } from './providers/formattingProvider';
import { PSS_Config } from './definitions/dataTypes';
import { version } from './version';
import { notify } from './helpers';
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

let hasConfigurationCapability = false;

const { documents } = startServer(connection, {
  extraCapabilities: {
    documentFormattingProvider: true,
  },
  onInitialize: (params: InitializeParams) => {
    hasConfigurationCapability = !!params.capabilities.workspace?.configuration;
  },
  onInitialized: () => {
    if (hasConfigurationCapability) {
      // Register for all configuration changes.
      void connection.client.register(DidChangeConfigurationNotification.type, undefined);
    }
    notify(connection, "PSS Language Server Started :D");
  },
});

/* Default settings - in case config not supported */
const defaultSettings: PSS_Config = { tabspaces: 4, fileAuthor: "", formatPatterns: ["=", "//"], autoFormatHeader: false, wrapAt: 0 };
let globalSettings: PSS_Config = defaultSettings;

/* Cache the settings of all open documents */
const documentSettings = new Map<string, Thenable<PSS_Config>>();

/* When connection/config change */
connection.onDidChangeConfiguration((change: DidChangeConfigurationParams) => {
  documentSettings.clear();
  if (!hasConfigurationCapability) {
    globalSettings = change.settings.PSS || defaultSettings;
  }
});

function getSettings(connection: Connection, resource: string): Thenable<PSS_Config> {
  if (!hasConfigurationCapability) {
    return Promise.resolve(globalSettings);
  }

  let result = documentSettings.get(resource);
  if (!result) {
    result = Promise.all([
      connection.workspace.getConfiguration({ scopeUri: resource, section: 'PSS.tabspaces' }),
      connection.workspace.getConfiguration({ scopeUri: resource, section: 'PSS.fileAuthor' }),
      connection.workspace.getConfiguration({ scopeUri: resource, section: 'PSS.formatPatterns' }),
      connection.workspace.getConfiguration({ scopeUri: resource, section: 'PSS.autoFormatHeader' }),
      connection.workspace.getConfiguration({ scopeUri: resource, section: 'PSS.wrapAt' })
    ]).then(([tabspaces, fileAuthor, formatPatterns, autoFormatHeader, wrapAt]) => {
      // Validate tabspaces
      const validatedTabspaces = Math.min(Math.max(tabspaces ?? defaultSettings.tabspaces, 1), 9);
      return {
        tabspaces: validatedTabspaces,
        fileAuthor: fileAuthor ?? defaultSettings.fileAuthor,
        formatPatterns: formatPatterns ?? [],
        autoFormatHeader: autoFormatHeader ?? false,
        wrapAt: (wrapAt !== null && typeof wrapAt === 'number')
          ? (wrapAt < 69 && wrapAt > 0 ? 69 : wrapAt)
          : 0
      };
    });

    documentSettings.set(resource, result);
  }
  return result;
}

/* File has been closed - so drop that config */
documents.onDidClose(e => {
  documentSettings.delete(e.document.uri);
});

/* Provide formatting */
connection.onDocumentFormatting((params) => {
  const { textDocument } = params;

  const sourceDocument = documents.get(textDocument.uri);
  if (!sourceDocument) { return []; } /* File doesn't exist */

  /* Get contents of the document */
  const documentContents = sourceDocument.getText();

  /* Get the filename */
  const filePath = fileURLToPath(textDocument.uri);

  /* Get settings for author name and tabspaces and return formatted text */
  return getSettings(connection, sourceDocument.uri).then((settings) => {
    const formattedText = formatDocument(filePath, documentContents, settings.tabspaces, settings.fileAuthor, settings.formatPatterns, settings.autoFormatHeader, (typeof settings.wrapAt === 'number') ? settings.wrapAt : 0);
    const whole = { start: sourceDocument.positionAt(0), end: sourceDocument.positionAt(documentContents.length) };
    return [TextEdit.replace(whole, formattedText)];
  });
});

/* Start listening */
connection.listen();
