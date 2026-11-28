/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

"use server";

import { sql } from "@/lib/db/server";
import { appRegistry } from "@/generated/app-registry";
import { revalidatePath } from "next/cache";
import { requireReadOnlySession } from "@/lib/auth/session";
import { requireAdmin, setAppActive } from "@/lib/apps/access";
import { recordAppReview, type AppTrust } from "@/lib/apps/app-review";
import { acknowledgeAnomalies, getObservedActivity, type ObservedActivity } from "@/lib/apps/detection";
import { getAppReachDetails, type AppReachDetails } from "@/lib/apps/app-reach";
import { approveCapabilities, setCapabilityDenied } from "@/lib/apps/capability-approvals";
import type { CapabilityKind } from "@/lib/apps/capabilities";
import {
  getMissingTenantConfigConnectors,
  missingConnectorSteps,
} from "@/lib/apps/connector-gates";
import {
  clearAppPassword,
  getAppPasswordMetadata,
  setAppPassword,
} from "@/lib/apps/app-password-store";
import { recordAdminAction } from "@/lib/apps/admin-audit";
import { appSchemaName } from "@/lib/apps/app-identifiers";
import { appUsesPassword } from "@/lib/apps/access-surfaces";
import { IS_GRANT_SQL } from "@/lib/apps/grant-rule";
import { revokeUserSessions } from "@/lib/auth/revocation";

/**
 * How many users hold a grant for each app, keyed by slug.
 *
 * One query for the whole registry rather than one per app: the admin apps
 * page renders every app at once, so the per-app version is N round trips to
 * answer a question a single scan already answers. Apps with no grants are
 * absent from the map — callers read a missing key as 0.
 *
 * Says nothing about a `global` app, which every user holds implicitly and
 * which therefore has no rows here at all. Reporting that as "0 users" would
 * be exactly backwards, so the caller checks `global` first.
 */
export async function getAppGrantCounts(): Promise<Record<string, number>> {
  const session = await requireReadOnlySession();
  await requireAdmin(session);

  // Grants only, decided as every access check decides them
  // (src/lib/apps/grant-rule.ts): a row that records only a role isn't one.
  const rows = await sql<{ app_slug: string; n: number }[]>`
    select g.app_slug, count(*)::int as n from public.user_app_grants g
     where ${sql.unsafe(IS_GRANT_SQL)}
     group by g.app_slug
  `;
  return Object.fromEntries(rows.map((r) => [r.app_slug, r.n]));
}

/**
 * How many tables each app's scoped database actually holds, keyed by slug.
 *
 * One query for the whole registry, for the same reason as getAppGrantCounts:
 * the list renders every app at once. Apps with no tables are absent — callers
 * read a missing key as 0.
 *
 * Each app's tables are its schema's (src/lib/apps/app-identifiers.ts), so a
 * table belongs to exactly one app by where it is, not by what it is called.
 */
export async function getAppTableCounts(): Promise<Record<string, number>> {
  const session = await requireReadOnlySession();
  await requireAdmin(session);

  const bySchema = new Map(
    appRegistry.filter((a) => a.database).map((a) => [appSchemaName(a.slug), a.slug]),
  );
  if (bySchema.size === 0) return {};

  const rows = await sql<{ table_schema: string; table_name: string }[]>`
    select table_schema, table_name from public.get_app_schema(${[...bySchema.keys()]})
  `;

  // One row per column; the set collapses them to one entry per table.
  const counts: Record<string, number> = {};
  for (const key of new Set(rows.map((r) => `${r.table_schema}.${r.table_name}`))) {
    const slug = bySchema.get(key.slice(0, key.indexOf(".")));
    if (slug) counts[slug] = (counts[slug] ?? 0) + 1;
  }
  return counts;
}

export interface AppSchemaColumn {
  name: string;
  type: string;
  /** False means `not null` — the column must be given a value. */
  nullable: boolean;
  /** The literal `column_default` expression, or null if there is none. */
  default: string | null;
  primaryKey: boolean;
  /**
   * What this column references, named the way the app's own migrations name
   * it. Null when the column is not a foreign key, and null when it points
   * outside the app's schema, since that target is not one of the tables being
   * listed and a bare name would look like one.
   */
  references: { table: string; column: string } | null;
}

export interface AppSchemaTable {
  name: string;
  columns: AppSchemaColumn[];
}

/**
 * Turn an app on or off for the whole instance.
 *
 * Deactivating is complete, not cosmetic: the app leaves every user's App
 * Manager and menu bar, its pages and API routes stop being served at any auth
 * tier, its widgets stop rendering and its scheduled jobs stop running. What it
 * does NOT touch is anyone's install, grants or data — reactivating puts
 * everyone back where they were, which is what makes this a switch rather than
 * a deletion.
 *
 * Audited like the other privileged app operations: who turned an app off for
 * everyone is exactly the question asked afterwards.
 */
/**
 * Record that this admin reviewed the code a Registry app runs now
 * (src/lib/apps/app-review.ts), so it may be activated. Audited as
 * `app.review` there. Returns what the tile shows afterwards.
 */
export async function recordAppReviewAction(slug: string): Promise<AppTrust> {
  const session = await requireReadOnlySession();
  const admin = await requireAdmin(session);
  if (!appRegistry.some((a) => a.slug === slug)) {
    throw new Error("App not found in registry");
  }
  const trust = await recordAppReview({ id: admin.id, email: admin.email }, slug);
  revalidatePath("/admin/apps");
  return trust;
}

/**
 * Mark an app's open anomalies as expected (src/lib/apps/detection.ts):
 * `ids`, or every open one. Audited there as `app.anomaly.acknowledge`.
 */
export async function acknowledgeAnomaliesAction(slug: string, ids: string[]): Promise<number> {
  const session = await requireReadOnlySession();
  const admin = await requireAdmin(session);
  if (!appRegistry.some((a) => a.slug === slug)) {
    throw new Error("App not found in registry");
  }
  const n = await acknowledgeAnomalies({ id: admin.id, email: admin.email }, slug, ids);
  revalidatePath("/admin/apps");
  return n;
}

/**
 * Approve what an app newly asks for (src/lib/apps/capability-approvals.ts),
 * audited there as `app.capabilities.approve`. For a local app, still on.
 */
export async function approveCapabilitiesAction(slug: string): Promise<void> {
  const session = await requireReadOnlySession();
  const admin = await requireAdmin(session);
  if (!appRegistry.some((a) => a.slug === slug)) throw new Error("App not found in registry");
  await approveCapabilities({ id: admin.id, email: admin.email }, slug);
  revalidatePath("/admin/apps");
}

/** Turn one of an app's capabilities off, or back on, while it runs. */
export async function setCapabilityDeniedAction(
  slug: string,
  kind: CapabilityKind,
  capability: string,
  denied: boolean,
): Promise<void> {
  const session = await requireReadOnlySession();
  const admin = await requireAdmin(session);
  if (!appRegistry.some((a) => a.slug === slug)) throw new Error("App not found in registry");
  await setCapabilityDenied({ id: admin.id, email: admin.email }, slug, kind, capability, denied);
  revalidatePath("/admin/apps");
}

/** What an app was seen doing in the last 30 days, for its Reach tab. Read on open, as its schema is. */
export async function getObservedActivityAction(slug: string): Promise<ObservedActivity> {
  const session = await requireReadOnlySession();
  await requireAdmin(session);
  if (!appRegistry.some((a) => a.slug === slug)) {
    throw new Error("App not found in registry");
  }
  return getObservedActivity(slug);
}

/** What the Reach tab in an app's details reads when it opens (./app-reach.ts). Admins only. */
export async function getAppReachAction(slug: string): Promise<AppReachDetails> {
  const session = await requireReadOnlySession();
  await requireAdmin(session);
  const app = appRegistry.find((a) => a.slug === slug);
  if (!app) throw new Error("App not found in registry");
  return getAppReachDetails(app);
}

export async function setAppActiveAction(
  slug: string,
  isActive: boolean,
  /** The slug as the admin typed it: an app that replaces a different extension needs it (setAppActive()). */
  typedSlug?: string,
): Promise<void> {
  const session = await requireReadOnlySession();
  const admin = await requireAdmin(session);

  if (!appRegistry.some((a) => a.slug === slug)) {
    throw new Error("App not found in registry");
  }

  // Enforced here, not only on the button. The tile disables Activate when a
  // declared connector is unconfigured, but the catalogue's "Install &
  // Activate" never touches that tile — and an app activated without its
  // connector is one that fails on its first request, for everyone, at once.
  // Deactivating is never blocked: the way out of a mistake must not be gated
  // on the thing that made it.
  if (isActive) {
    const missing = await getMissingTenantConfigConnectors(slug);
    if (missing.length > 0) {
      throw new Error(
        `${missingConnectorSteps(missing)} before activating this app.`,
      );
    }
  }

  const confirmed = await setAppActive(slug, isActive, typedSlug);

  await recordAdminAction(
    { id: admin.id, email: admin.email },
    {
      action: isActive ? "app.activate" : "app.deactivate",
      targetType: "app",
      targetId: slug,
      ...(confirmed ? { details: confirmed } : {}),
    },
  );

  // The app's own pages and routes read the flag per request, so only the
  // surfaces that cache a LIST of apps need clearing: the admin registry, the
  // App Manager, and the dashboard's menu bar.
  revalidatePath("/admin/apps");
  revalidatePath("/apps");
  revalidatePath("/", "layout");
}

export async function getAppSchema(slug: string): Promise<AppSchemaTable[]> {
  const session = await requireReadOnlySession();
  await requireAdmin(session);

  const app = appRegistry.find((a) => a.slug === slug);
  if (!app?.database) return [];
  const schema = appSchemaName(slug);
  const rows = await sql<
    {
      table_name: string;
      column_name: string;
      data_type: string;
      is_nullable: boolean;
      column_default: string | null;
      is_primary_key: boolean;
      foreign_schema: string | null;
      foreign_table: string | null;
      foreign_column: string | null;
    }[]
  >`select * from public.get_app_schema(${[schema]})`;

  const byTable = new Map<string, AppSchemaTable>();
  for (const r of rows) {
    let t = byTable.get(r.table_name);
    if (!t) {
      t = { name: r.table_name, columns: [] };
      byTable.set(r.table_name, t);
    }
    t.columns.push({
      name: r.column_name,
      type: r.data_type,
      nullable: r.is_nullable,
      default: r.column_default,
      primaryKey: r.is_primary_key,
      references:
        // Only references within this app's schema, which are the only kind
        // its migrations can make.
        r.foreign_schema === schema && r.foreign_table && r.foreign_column
          ? { table: r.foreign_table, column: r.foreign_column }
          : null,
    });
  }
  return Array.from(byTable.values());
}

export interface AppPasswordStatus {
  /** True when an `app_passwords` row exists for this slug. */
  set: boolean;
  /** When the password was last updated. ISO-8601 string or null. */
  updatedAt: string | null;
}

/**
 * Returns whether the app currently has a password set, and when it was
 * last updated. The hash is never returned — admins can only set or clear
 * it, never read it back.
 */
export async function getAppPasswordStatus(
  slug: string,
): Promise<AppPasswordStatus> {
  const session = await requireReadOnlySession();
  await requireAdmin(session);

  const meta = await getAppPasswordMetadata(slug);
  return {
    set: !!meta,
    updatedAt: meta?.updated_at ?? null,
  };
}

/**
 * Set or rotate the app-wide unlock password. Refuses if the manifest has
 * no `"password"`-marked pages or API routes — there's no reason to set
 * one in that case and silently storing a hash would be confusing.
 *
 * Note: rotating the password does NOT proactively invalidate existing
 * unlock cookies (they're stateless signed tokens). Existing cookies
 * remain valid until their 24h expiry. If you need to revoke now, clear
 * the password (which forces fail-closed on next request) and then re-set.
 */
export async function setAppPasswordAction(
  slug: string,
  plaintext: string,
): Promise<void> {
  const session = await requireReadOnlySession();
  const dbUser = await requireAdmin(session);

  const manifest = appRegistry.find((a) => a.slug === slug);
  if (!manifest) throw new Error("App not found in registry");
  if (!appHasPasswordVisibility(manifest)) {
    throw new Error(
      "This app has no password-protected pages or API routes in its manifest.",
    );
  }

  await setAppPassword({
    appSlug: slug,
    plaintext,
    setByUserId: dbUser.id,
  });

  // THAT a password was set, never the password.
  await recordAdminAction(
    { id: dbUser.id, email: dbUser.email },
    { action: "app.password.set", targetType: "app", targetId: slug },
  );

  revalidatePath("/admin/apps");
}

export async function clearAppPasswordAction(slug: string): Promise<void> {
  const session = await requireReadOnlySession();
  const admin = await requireAdmin(session);

  await clearAppPassword(slug);
  await recordAdminAction(
    { id: admin.id, email: admin.email },
    { action: "app.password.clear", targetType: "app", targetId: slug },
  );

  revalidatePath("/admin/apps");
}

/**
 * Whether anything in the app asks for the unlock password: a page whose
 * `pageVisibility` accepts `password`, or a route whose `defineRoute` does.
 * Read through the shared surface walk (./access-surfaces.ts), so the action
 * and the Access tab agree.
 */
function appHasPasswordVisibility(
  manifest: import("@/lib/apps/types").AppManifest,
): boolean {
  return appUsesPassword(manifest);
}

/**
 * Force-sign-out one user, everywhere, immediately.
 *
 * The offboarding lever. With `strategy: "jwt"` there is no session row to
 * delete, so clearing a cookie only ends the session on the device that asked;
 * this bumps `users.session_version`, which every session resolution compares
 * against (see src/lib/auth/config.ts). Every token minted before this moment
 * stops resolving on its next request.
 *
 * Scoped to one user on purpose. Rotating `AUTH_SECRET` is the platform-wide
 * equivalent and signs out everybody, which is the right answer for a suspected
 * secret leak and the wrong one for a departing employee.
 */
export async function revokeUserSessionsAction(userId: string): Promise<void> {
  const session = await requireReadOnlySession();
  const admin = await requireAdmin(session);

  const version = await revokeUserSessions(userId);

  await recordAdminAction(
    { id: admin.id, email: admin.email },
    {
      action: "user.sessions.revoke",
      targetType: "user",
      targetId: userId,
      details: { sessionVersion: version },
    },
  );

  revalidatePath("/admin/users");
}
