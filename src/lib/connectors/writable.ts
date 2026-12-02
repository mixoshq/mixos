/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Whether a connector may change data on this install: always.
 *
 * There is no install-wide read-only switch. A connector may change data
 * wherever it declares a method that does (`mutates` in connector.json), so a
 * scope it requests with `"write"` is asked for at Connect (./oauth.ts) and
 * when a client-credentials token is minted (./http-connector.ts). A connector
 * that declares no such method has nothing to allow, and reads as Read-Only in
 * Admin > Connectors.
 *
 * Whether one app writes is decided per app, and only there: its entry has to
 * say `"access": "write"` (src/lib/apps/context.ts), an admin approves that
 * at install (src/lib/apps/capability-approvals.ts), and an admin's limits on
 * it can take its writes away again (./app-access.ts). An app that only reads
 * is narrowed to reads whatever the connector declares.
 *
 * Kept as the one question every gate asks, so those gates stay as they are:
 * each already treats a connector missing from the answer as read-only.
 */

/** Which of `names` may change data: every one. */
export async function getWritableConnectors(names: readonly string[]): Promise<Set<string>> {
  return new Set(names);
}

export async function isConnectorWritable(connectorName: string): Promise<boolean> {
  return (await getWritableConnectors([connectorName])).has(connectorName);
}
