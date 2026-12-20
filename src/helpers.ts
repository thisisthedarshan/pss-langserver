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

import { _Connection } from "vscode-languageserver/node";

/** Shows a message in the client. A client that cannot show it must not bring the server down. */
export function notify(conn: _Connection, message: string, err: boolean = false) {
  const shown = err ? conn.window.showErrorMessage(message) : conn.window.showInformationMessage(message);
  Promise.resolve(shown).catch(() => undefined);
}
