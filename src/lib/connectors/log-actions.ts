/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

"use server";

/**
 * The connector dialog's Usage Logs, read on demand: the calls a filter
 * matches, and what the filters offer. Reads, never changes, so nothing here
 * revalidates or audits. Each one checks the caller is an admin, because a
 * server action is a public endpoint whatever page imports it, and takes only
 * a connector this build carries.
 */

import { connectorRegistry } from "@/generated/connector-registry";
import { requireReadOnlySession } from "@/lib/auth/session";
import { requireAdmin } from "@/lib/apps/access";
import {
  getConnectorLog,
  getConnectorLogFacets,
  parseLogFilter,
  type ConnectorLogEntry,
  type ConnectorLogFacets,
  type ConnectorLogFilter,
} from "./access";

const known = (name: unknown): name is string =>
  typeof name === "string" && connectorRegistry.some((c) => c.name === name);

/** The latest calls `filter` matches, or null when they can't be read. */
export async function readConnectorLog(
  connectorName: string,
  filter: ConnectorLogFilter,
): Promise<ConnectorLogEntry[] | null> {
  const session = await requireReadOnlySession();
  await requireAdmin(session);
  const parsed = parseLogFilter(filter);
  if (!known(connectorName) || !parsed) return null;
  return getConnectorLog(connectorName, parsed);
}

/** Every app, user and method among the calls kept, or null when they can't be read. */
export async function readConnectorLogFacets(connectorName: string): Promise<ConnectorLogFacets | null> {
  const session = await requireReadOnlySession();
  await requireAdmin(session);
  if (!known(connectorName)) return null;
  return getConnectorLogFacets(connectorName);
}
