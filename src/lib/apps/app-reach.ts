/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * What the Reach tab in an app's details shows beyond its manifest (and the
 * labels it earns, worked out from it) and what the apps page already passes
 * the dialog (its trust, its capabilities): where its code runs, what it did
 * in the last 30 days, an admin's limits and switches on its connectors, its
 * open anomalies, and its history. Read when the tab opens (getAppReachAction), from the platform's
 * own records, never from what a publisher says. Each part is read on its
 * own, so one that fails leaves the rest.
 */

import { connectorRegistry } from "@/generated/connector-registry";
import { sql } from "@/lib/db/client";
import { hostTier, type HostTier } from "./labels";
import { describeAnomaly } from "./anomaly";
import { getObservedActivity, getOpenAnomalies, type ObservedActivity } from "./detection";
import type { AppManifest } from "./types";
import { getAppNarrowings } from "@/lib/connectors/app-access";
import { getAppCredentialRows } from "@/lib/connectors/app-config";
import { getWritableConnectors } from "@/lib/connectors/writable";
import { getDisabledConnectors } from "@/lib/connectors/switch";
import { appIsolation } from "@/lib/runners/app-runners";
import { getUnreadyOptionalConnectors } from "./connector-gates";
import type { MissingConnector } from "./connector-readiness";

/** The audit actions that are an app's trust history. */
const HISTORY = [
  "app.activate",
  "app.deactivate",
  "app.review",
  "app.update.unreviewed",
  "app.review.required",
  "app.capabilities.grew",
  "app.capabilities.approve",
  "app.capability.deny",
  "app.capability.allow",
  "app.capability.expired",
  "app.anomaly.acknowledge",
  "app.identity.changed",
];

export interface AppReachDetails {
  /** Where its code runs on this host. */
  tier: HostTier;
  /** Connector and host activity in the last 30 days; null when it couldn't be read. */
  observed: ObservedActivity | null;
  /** Each connector it declares, by name, as admins know it. */
  connectorNames: Record<string, string>;
  /** Connectors an admin narrowed for it, and those where it may not change data. Null: unreadable. */
  limited: string[] | null;
  writesDenied: string[] | null;
  /** Connectors it has credentials of its own on. */
  ownCredentials: string[] | null;
  /** Connectors allowed to change data on this install. */
  writable: string[] | null;
  /** Connectors an admin disabled. */
  disabled: string[] | null;
  /**
   * Optional connectors that can't serve it yet, and why: the apps page
   * passes the dialog the required ones only, since they gate activation.
   * Null: unreadable.
   */
  optionalUnready: MissingConnector[] | null;
  /** Its open anomalies, in words. */
  anomalies: string[];
  /** Its history, newest first: what happened, who did it, when (ISO). */
  history: Array<{ action: string; actor: string; at: string }>;
}

async function safely<T>(read: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await read();
  } catch (err) {
    console.error("[reach] a section couldn't be read:", err);
    return fallback;
  }
}

/** Everything the Reach tab reads for one app. */
export async function getAppReachDetails(app: AppManifest): Promise<AppReachDetails> {
  const slug = app.slug;
  const connectorNames = app.connectorRequirements.map((r) => r.name);
  const [observed, anomalies, narrowings, own, writable, disabled, optionalUnready, history] = await Promise.all([
    safely(() => getObservedActivity(slug), null),
    safely(async () => (await getOpenAnomalies())[slug] ?? [], []),
    safely(() => getAppNarrowings(slug), null),
    safely(() => getAppCredentialRows(slug), null),
    safely(() => getWritableConnectors(connectorNames), null),
    safely(() => getDisabledConnectors(connectorNames), null),
    safely(() => getUnreadyOptionalConnectors(slug), null),
    safely(
      async () => [
        ...(await sql<{ action: string; actor_email: string; created_at: Date }[]>`
          select action, actor_email, created_at from public.admin_audit_log
           where target_type = 'app' and target_id = ${slug} and action = any(${HISTORY}::text[])
           order by created_at desc limit 50
        `),
      ],
      [] as Array<{ action: string; actor_email: string; created_at: Date }>,
    ),
  ]);
  const tier: HostTier = appIsolation(slug).on ? "isolated" : hostTier();
  return {
    tier,
    observed,
    connectorNames: Object.fromEntries(
      connectorNames.map((name) => [name, connectorRegistry.find((c) => c.name === name)?.displayName ?? name]),
    ),
    limited: narrowings ? [...narrowings.keys()] : null,
    writesDenied: narrowings ? [...narrowings].filter(([, n]) => n.writes === "deny").map(([name]) => name) : null,
    ownCredentials: own ? [...own.keys()] : null,
    writable: writable ? [...writable.keys()] : null,
    disabled: disabled ? [...disabled.keys()] : null,
    optionalUnready,
    anomalies: anomalies.map(describeAnomaly),
    history: history.map((h) => ({ action: h.action, actor: h.actor_email, at: new Date(h.created_at).toISOString() })),
  };
}
