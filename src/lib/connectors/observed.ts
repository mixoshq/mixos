/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { appRegistry } from "@/generated/app-registry";
import { sql } from "@/lib/db/client";
import { OBSERVED_DAYS, type LastMethodCalls, type ObservedCalls } from "./reach";

/**
 * What apps have actually called through each connector lately, for the Reach
 * section of Admin → Connectors, beside what each one may call
 * (./reach.ts).
 *
 * Read from `telemetry_events`, which records a call to a declared method when
 * it settles, with the app that made it (`instrumentConnector`,
 * src/lib/apps/telemetry.ts). So it is evidence, not a full account:
 *
 *   - a call the platform refused never reached the connector, and is counted
 *     apart, in `refused` (src/lib/apps/detection.ts records it);
 *   - recording is best-effort, so a call can be missing;
 *   - an app's own SQL can't write the table, since it runs as the app's role
 *     (docs/security-architecture.md §8), but code that gets around the build's
 *     checks runs as the platform and could.
 */

/**
 * The calls made through each of `names` in the last `OBSERVED_DAYS` days,
 * grouped by app and method. Null when the table can't be read: the section
 * then says it doesn't know, rather than that nothing was called.
 *
 * One query for the whole page, bounded by the
 * `(source_type, source_slug, created_at)` index.
 */
export async function getObservedConnectorCalls(
  names: readonly string[],
): Promise<ObservedCalls | null> {
  const out: ObservedCalls = Object.fromEntries(names.map((n) => [n, []]));
  if (names.length === 0) return out;
  try {
    const rows = await sql<
      {
        source_slug: string;
        caller_app_slug: string | null;
        event_name: string;
        calls: number;
        errors: number;
        refused: number;
      }[]
    >`
      select source_slug,
             caller_app_slug,
             event_name,
             (count(*) filter (where outcome is distinct from 'refused'))::int as calls,
             (count(*) filter (where outcome = 'error'))::int as errors,
             (count(*) filter (where outcome = 'refused'))::int as refused
        from public.telemetry_events
       where source_type = 'connector'
         and source_slug = any(${[...names]}::text[])
         and created_at >= now() - make_interval(days => ${OBSERVED_DAYS})
       group by source_slug, caller_app_slug, event_name
       order by source_slug, calls desc, caller_app_slug nulls last, event_name
    `;
    const nameOf = new Map(appRegistry.map((a) => [a.slug, a.name]));
    for (const r of rows) {
      out[r.source_slug]?.push({
        appSlug: r.caller_app_slug,
        appName: r.caller_app_slug ? (nameOf.get(r.caller_app_slug) ?? null) : null,
        method: r.event_name,
        calls: Number(r.calls),
        errors: Number(r.errors),
        refused: Number(r.refused),
      });
    }
    return out;
  } catch (err) {
    console.error("[connectors] could not read which methods apps called:", err);
    return null;
  }
}

/**
 * The latest call to each declared method of each connector, whoever made it
 * and however it went, for the Last used badge on the Methods tab. Null when
 * the table can't be read: the badges then say so, rather than that nothing
 * was called.
 *
 * Only the methods asked for, which the caller takes from the manifests, so a
 * call to one the connector doesn't declare (an `undeclared` refusal) never
 * reaches a badge. A refused call counts as the latest like any other: the
 * badge says MixOS stopped it.
 *
 * No time window: the prune keeps the table to this install's retention
 * (src/lib/apps/telemetry-retention.ts), which is what "no calls in N days" means. One
 * query for the whole page, one probe per method through
 * `idx_telemetry_events_connector_method` (migration 0012).
 */
export async function getLastMethodCalls(
  connectors: ReadonlyArray<{ name: string; methods: readonly string[] }>,
): Promise<LastMethodCalls | null> {
  const out: LastMethodCalls = Object.fromEntries(connectors.map((c) => [c.name, {}]));
  const pairs = connectors.flatMap((c) => c.methods.map((method) => [c.name, method] as const));
  if (pairs.length === 0) return out;
  try {
    const rows = await sql<
      {
        connector: string;
        method: string;
        caller_app_slug: string | null;
        outcome: "ok" | "error" | "refused" | null;
        error_category: string | null;
        created_at: Date;
      }[]
    >`
      select m.connector, m.method,
             e.caller_app_slug, e.outcome, e.error_category, e.created_at
        from unnest(${pairs.map(([name]) => name)}::text[], ${pairs.map(([, method]) => method)}::text[])
               as m(connector, method)
        cross join lateral (
          select caller_app_slug, outcome, error_category, created_at
            from public.telemetry_events
           where source_type = 'connector'
             and source_slug = m.connector
             and event_name = m.method
           order by created_at desc
           limit 1
        ) e
    `;
    const nameOf = new Map(appRegistry.map((a) => [a.slug, a.name]));
    for (const r of rows) {
      const calls = out[r.connector];
      if (!calls) continue;
      calls[r.method] = {
        appSlug: r.caller_app_slug,
        appName: r.caller_app_slug ? (nameOf.get(r.caller_app_slug) ?? null) : null,
        outcome: r.outcome,
        category: r.error_category,
        at: new Date(r.created_at).getTime(),
      };
    }
    return out;
  } catch (err) {
    console.error("[connectors] could not read each method's last call:", err);
    return null;
  }
}
