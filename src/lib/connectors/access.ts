/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { sql } from "@/lib/db/client";
import { appRegistry } from "@/generated/app-registry";
import { TOKEN_KEYS, splitScopes } from "./oauth";

/**
 * What a connector is actually allowed to do, and what it has actually done.
 *
 * Two separate questions, kept separate on purpose. The grant answers the
 * first: it is the authoritative list of what the provider handed over, and it
 * can be narrower than what the manifest asks for. Recorded calls answer the
 * second, and can never answer the first — a scope nobody has exercised is not
 * a scope that was refused.
 */

/** One recorded call, newest first. */
export interface ConnectorLogEntry {
  /** The connector method — the closest thing recorded to "which endpoint". */
  method: string;
  /** Slug of the app that made the call. */
  appSlug: string | null;
  /** That app's name, when this build carries it. */
  appName: string | null;
  /** Display name of the user whose request drove it, when there was one. */
  userName: string | null;
  /** `refused`: the platform stopped it before the connector ran it. */
  outcome: "ok" | "error" | "refused" | null;
  /** A failure's ConnectorError category, or why the platform refused it. */
  errorCategory: string | null;
  at: number;
}

export interface ConnectorAccess {
  /**
   * Scopes the provider actually granted, split from the string it returned
   * (space- or comma-separated; see `splitScopes`). Empty when the connector is
   * not OAuth, or when no scope is stored — which is not the same as "granted
   * nothing", so `grantedKnown` distinguishes them rather than an empty list
   * being read as a fact.
   */
  granted: string[];
  grantedKnown: boolean;
  /**
   * The most recent calls, newest first; null when they couldn't be read, which
   * the Usage Logs tab must not show as "nothing recorded yet".
   */
  log: ConnectorLogEntry[] | null;
}

/**
 * Which calls the Usage Logs show. A key left out matches every call; null
 * matches the calls with none: no app, or no user (a scheduled job, a webhook,
 * or an account since deleted).
 */
export interface ConnectorLogFilter {
  app?: string | null;
  /** A user's id. */
  user?: string | null;
  method?: string;
}

/** Every app, user and method among the calls kept, for the Usage Logs' filters. */
export interface ConnectorLogFacets {
  /** `slug` null: calls no app made. */
  apps: { slug: string | null; name: string | null }[];
  /** `id` null: calls no user drove. */
  users: { id: string | null; name: string | null; email: string | null }[];
  methods: string[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A filter as a client sent it, or null when it isn't one. A server action's
 * arguments are whatever the request carried, so each key is checked: a string
 * of sane length, or null where null means "none". An id that isn't a UUID is
 * refused here rather than left to fail Postgres's cast.
 */
export function parseLogFilter(input: unknown): ConnectorLogFilter | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  const text = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 200;
  const filter: ConnectorLogFilter = {};
  for (const key of Object.keys(raw)) {
    if (key !== "app" && key !== "user" && key !== "method") return null;
  }
  if (raw.app !== undefined) {
    if (raw.app !== null && !text(raw.app)) return null;
    filter.app = raw.app as string | null;
  }
  if (raw.user !== undefined) {
    if (raw.user !== null && !(text(raw.user) && UUID.test(raw.user as string))) return null;
    filter.user = raw.user as string | null;
  }
  if (raw.method !== undefined) {
    if (!text(raw.method)) return null;
    filter.method = raw.method as string;
  }
  return filter;
}

export function grantedScopes(
  credentials: Record<string, string> | null | undefined,
): { granted: string[]; grantedKnown: boolean } {
  const granted = splitScopes(credentials?.[TOKEN_KEYS.scope]);
  return { granted, grantedKnown: granted.length > 0 };
}

/**
 * The most recent calls through one connector, of those `filter` matches.
 * Null when the table can't be read.
 *
 * Capped rather than paged: this is a "what has been happening" panel inside a
 * dialog, not an audit export. A deployment needing full history has the
 * telemetry table itself. The filter searches every call kept, not only the
 * latest hundred, so an older call is found.
 *
 * `event_name` is the connector METHOD, not a URL path — that is what the
 * instrumentation records, and it is the more useful of the two here: one
 * method maps to one upstream operation, where a path repeats across several.
 */
export async function getConnectorLog(
  connectorName: string,
  filter: ConnectorLogFilter = {},
  limit = 100,
): Promise<ConnectorLogEntry[] | null> {
  const { app, user, method } = filter;
  try {
    const rows = await sql<
      {
        event_name: string;
        caller_app_slug: string | null;
        display_name: string | null;
        outcome: "ok" | "error" | "refused" | null;
        error_category: string | null;
        created_at: Date;
      }[]
    >`
      select e.event_name,
             e.caller_app_slug,
             u.display_name,
             e.outcome,
             e.error_category,
             e.created_at
        from public.telemetry_events e
        left join public.users u on u.id = e.user_id
       where e.source_type = 'connector'
         and e.source_slug = ${connectorName}
         ${app === undefined ? sql`` : app === null ? sql`and e.caller_app_slug is null` : sql`and e.caller_app_slug = ${app}`}
         ${user === undefined ? sql`` : user === null ? sql`and e.user_id is null` : sql`and e.user_id = ${user}::uuid`}
         ${method === undefined ? sql`` : sql`and e.event_name = ${method}`}
       order by e.created_at desc
       limit ${limit}
    `;
    const nameOf = new Map(appRegistry.map((a) => [a.slug, a.name]));
    return rows.map((r) => ({
      method: r.event_name,
      appSlug: r.caller_app_slug,
      appName: r.caller_app_slug ? (nameOf.get(r.caller_app_slug) ?? null) : null,
      userName: r.display_name,
      outcome: r.outcome,
      errorCategory: r.error_category,
      at: new Date(r.created_at).getTime(),
    }));
  } catch (err) {
    // The log is supporting detail, not the answer. A telemetry table that is
    // unreachable must not take the dialog down with it.
    console.error(`[connectors] ${connectorName}: could not read its calls:`, err);
    return null;
  }
}

/**
 * Every app, user and method among one connector's calls kept, for the Usage
 * Logs' filters: one pass over its rows, grouped three ways. Null when the
 * table can't be read.
 *
 * `grouping()` tells a group's own null (no app, no user) from the null a
 * grouping set leaves in the columns it doesn't group by. The users are joined
 * after grouping, so the join sees one row per user, not one per call.
 */
export async function getConnectorLogFacets(connectorName: string): Promise<ConnectorLogFacets | null> {
  try {
    const rows = await sql<
      {
        by_app: boolean;
        by_user: boolean;
        caller_app_slug: string | null;
        user_id: string | null;
        event_name: string | null;
        display_name: string | null;
        email: string | null;
      }[]
    >`
      with f as (
        select grouping(caller_app_slug) = 0 as by_app,
               grouping(user_id) = 0 as by_user,
               caller_app_slug,
               user_id,
               event_name
          from public.telemetry_events
         where source_type = 'connector'
           and source_slug = ${connectorName}
         group by grouping sets ((caller_app_slug), (user_id), (event_name))
      )
      select f.by_app, f.by_user, f.caller_app_slug, f.user_id, f.event_name, u.display_name, u.email
        from f
        left join public.users u on f.by_user and u.id = f.user_id
    `;
    const nameOf = new Map(appRegistry.map((a) => [a.slug, a.name]));
    const byLabel = (a: string | null, b: string | null) => (a ?? "").localeCompare(b ?? "");
    return {
      apps: rows
        .filter((r) => r.by_app)
        .map((r) => ({
          slug: r.caller_app_slug,
          name: r.caller_app_slug ? (nameOf.get(r.caller_app_slug) ?? null) : null,
        }))
        .sort((a, b) => byLabel(a.name ?? a.slug, b.name ?? b.slug)),
      users: rows
        .filter((r) => r.by_user)
        .map((r) => ({ id: r.user_id, name: r.display_name, email: r.email }))
        .sort((a, b) => byLabel(a.name ?? a.email, b.name ?? b.email)),
      methods: rows
        .filter((r) => !r.by_app && !r.by_user && r.event_name !== null)
        .map((r) => r.event_name as string)
        .sort((a, b) => a.localeCompare(b)),
    };
  } catch (err) {
    console.error(`[connectors] ${connectorName}: could not read who called it:`, err);
    return null;
  }
}
