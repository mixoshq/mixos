/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Check } from "lucide-react";
import { StatusPill } from "@/components/ui/status";
import { InfoTooltip } from "@/components/ui/info-tooltip";
import { Select, type SelectOption } from "@/components/ui/input";
import { useClientValue } from "@/lib/use-client-value";
import { formatRelative } from "@/lib/format-relative";
import { describeFailure, describeRefusal } from "@/lib/connectors/last-call";
import type { ConnectorAuthStrategy } from "@/lib/connectors/types";
import type { ConnectorLogEntry, ConnectorLogFacets, ConnectorLogFilter } from "@/lib/connectors/access";

/**
 * The connector dialog's Usage Logs tab: the latest calls, narrowed by app,
 * by user and by method.
 *
 * The page hands over the latest hundred, unfiltered, so the tab opens on
 * them without a round trip. A filter asks the server
 * (lib/connectors/log-actions.ts), which searches every call kept rather than
 * only those hundred: a call an hour older than the hundredth is still found.
 * What each filter offers comes from the server too, once per visit to the tab:
 * every app, user and method among the calls kept.
 */

/** The page's actions: the calls a filter matches, and what the filters offer. */
export interface ConnectorLogActions {
  read: (connectorName: string, filter: ConnectorLogFilter) => Promise<ConnectorLogEntry[] | null>;
  facets: (connectorName: string) => Promise<ConnectorLogFacets | null>;
}

/** One filter's choice: every call, the calls with none (no app, no user), or one value. */
type Choice = "all" | "none" | `=${string}`;

interface Choices {
  app: Choice;
  user: Choice;
  method: Choice;
}

const EVERY: Choices = { app: "all", user: "all", method: "all" };

const pick = (c: Choice): string | null | undefined => (c === "all" ? undefined : c === "none" ? null : c.slice(1));

/** The choices as the server reads them: a key left out matches every call. */
function toFilter(choices: Choices): ConnectorLogFilter {
  const filter: ConnectorLogFilter = {};
  const app = pick(choices.app);
  const user = pick(choices.user);
  const method = pick(choices.method);
  if (app !== undefined) filter.app = app;
  if (user !== undefined) filter.user = user;
  if (method) filter.method = method;
  return filter;
}

/**
 * What each dropdown offers, from the facets. Calls with no app or no user get
 * a choice of their own, last, only when there are some. A name two users share
 * carries each one's email, so the two can be told apart. Exported for its test.
 */
export function filterOptions(facets: ConnectorLogFacets | null): Record<keyof Choices, SelectOption[]> {
  const apps = facets?.apps ?? [];
  const users = facets?.users ?? [];
  const nameCount = new Map<string, number>();
  for (const u of users) if (u.name) nameCount.set(u.name, (nameCount.get(u.name) ?? 0) + 1);
  const userLabel = (u: ConnectorLogFacets["users"][number]) =>
    u.name && (nameCount.get(u.name) ?? 0) > 1 && u.email ? `${u.name} (${u.email})` : (u.name ?? u.email ?? "Unknown user");
  return {
    app: [
      { value: "all", label: "All apps" },
      ...apps.flatMap((a) => (a.slug ? [{ value: `=${a.slug}`, label: a.name ?? a.slug }] : [])),
      ...(apps.some((a) => a.slug === null) ? [{ value: "none", label: "No app" }] : []),
    ],
    user: [
      { value: "all", label: "All users" },
      ...users.flatMap((u) => (u.id ? [{ value: `=${u.id}`, label: userLabel(u) }] : [])),
      // The table's word for a call no user drove: a scheduled job, a webhook.
      ...(users.some((u) => u.id === null) ? [{ value: "none", label: "System (no user)" }] : []),
    ],
    method: [
      { value: "all", label: "All methods" },
      ...(facets?.methods ?? []).map((m) => ({ value: `=${m}`, label: m })),
    ],
  };
}

/** The tab's heading: how many calls show, and whether a filter chose them. */
export function logHeading(rows: ConnectorLogEntry[], filtered: boolean, limit = 100): string {
  if (!filtered) return `Last ${rows.length || limit} requests`;
  if (rows.length >= limit) return `Last ${limit} matching requests`;
  return `${rows.length} matching request${rows.length === 1 ? "" : "s"}`;
}

type Facets = { state: "loading" } | { state: "unknown" } | { state: "read"; facets: ConnectorLogFacets };

export default function ConnectorUsageLogs({
  connectorName,
  latest,
  strategy,
  actions,
}: {
  connectorName: string;
  /** The latest calls, unfiltered, as the page read them; null when it couldn't. */
  latest: ConnectorLogEntry[] | null;
  /** How the connector signs in, for a failure's advice. */
  strategy?: ConnectorAuthStrategy;
  /** Absent where nothing passes them (a test): then there are no filters. */
  actions?: ConnectorLogActions;
}) {
  const readFacets = actions?.facets;
  const [facets, setFacets] = useState<Facets>(readFacets ? { state: "loading" } : { state: "unknown" });
  const [choices, setChoices] = useState<Choices>(EVERY);
  /** What the server sent for the current choices; null while they are all "all". */
  const [matched, setMatched] = useState<{ rows: ConnectorLogEntry[] | null } | null>(null);
  /**
   * Whether the latest request is still out. Not a transition's pending flag:
   * that stays set until every request it started has answered, so clearing
   * the filters mid-read would leave the unfiltered rows dimmed.
   */
  const [reading, setReading] = useState(false);
  /** Only the latest request's answer is shown: an earlier one can arrive after it. */
  const request = useRef(0);

  useEffect(() => {
    if (!readFacets) return;
    let live = true;
    readFacets(connectorName).then(
      (f) => live && setFacets(f ? { state: "read", facets: f } : { state: "unknown" }),
      () => live && setFacets({ state: "unknown" }),
    );
    return () => {
      live = false;
    };
  }, [readFacets, connectorName]);

  function choose(next: Choices) {
    setChoices(next);
    const id = ++request.current;
    if (next.app === "all" && next.user === "all" && next.method === "all") {
      setMatched(null);
      setReading(false);
      return;
    }
    if (!actions) return;
    setReading(true);
    actions
      .read(connectorName, toFilter(next))
      .catch(() => null)
      .then((rows) => {
        if (id !== request.current) return;
        setMatched({ rows });
        setReading(false);
      });
  }

  const filtered = matched !== null;
  const rows = matched ? matched.rows : latest;
  const options = filterOptions(facets.state === "read" ? facets.facets : null);
  const any = choices.app !== "all" || choices.user !== "all" || choices.method !== "all";

  return (
    <section>
      <h3 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
        {rows ? logHeading(rows, filtered) : "Requests"}
      </h3>

      {actions && ((latest?.length ?? 0) > 0 || any) && (
        <div className="mt-2 space-y-1">
          <div className="grid grid-cols-1 items-end gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
            <LogFilter
              label="App"
              value={choices.app}
              options={options.app}
              disabled={facets.state !== "read"}
              onChange={(app) => choose({ ...choices, app })}
            />
            <LogFilter
              label="User"
              value={choices.user}
              options={options.user}
              disabled={facets.state !== "read"}
              onChange={(user) => choose({ ...choices, user })}
            />
            <LogFilter
              label="Method"
              value={choices.method}
              options={options.method}
              disabled={facets.state !== "read"}
              onChange={(method) => choose({ ...choices, method })}
            />
            <button
              type="button"
              onClick={() => choose(EVERY)}
              disabled={!any}
              className="h-9 px-1 text-xs font-medium text-primary underline underline-offset-2 hover:no-underline disabled:invisible"
            >
              Clear filters
            </button>
          </div>
          {facets.state === "unknown" && (
            <p className="text-xs text-muted-foreground">
              Couldn&apos;t read which apps, users and methods called it, so the filters are off.
            </p>
          )}
        </div>
      )}

      {rows === null ? (
        <p className="mt-2 text-sm text-muted-foreground">Couldn&apos;t read the calls. Try again in a moment.</p>
      ) : rows.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          {filtered ? "No call matches these filters." : "Nothing recorded yet. No app has called this connector."}
        </p>
      ) : (
        /*
          Scrolls inside itself rather than growing the dialog: the panel is a
          fixed height, and a hundred rows must not be the thing that decides
          how tall it is.
        */
        <div className={`mt-2 overflow-x-auto transition-opacity ${reading ? "opacity-60" : ""}`} aria-busy={reading}>
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-border text-xs uppercase tracking-wide text-muted-foreground">
                <th scope="col" className="py-1.5 pr-3 font-semibold">
                  When
                </th>
                <th scope="col" className="py-1.5 pr-3 font-semibold">
                  App
                </th>
                <th scope="col" className="py-1.5 pr-3 font-semibold">
                  User
                </th>
                <th scope="col" className="py-1.5 pr-3 font-semibold">
                  Method
                </th>
                <th scope="col" className="py-1.5 font-semibold">
                  Result
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((row, i) => (
                <tr key={`${row.at}-${i}`} className="align-top">
                  <td className="whitespace-nowrap py-1.5 pr-3 text-muted-foreground">
                    <LogTime at={row.at} />
                  </td>
                  <td className="py-1.5 pr-3 text-foreground" title={row.appSlug ?? undefined}>
                    {row.appName ?? row.appSlug ?? "—"}
                  </td>
                  <td className="py-1.5 pr-3 text-muted-foreground">
                    {/* No user means a scheduled job or a public surface
                        call, not a missing record. */}
                    {row.userName ?? "System"}
                  </td>
                  <td className="py-1.5 pr-3 font-mono text-xs text-foreground">{row.method}</td>
                  <td className="py-1.5">
                    <LogResult outcome={row.outcome} category={row.errorCategory} strategy={strategy} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function LogFilter({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: Choice;
  options: SelectOption[];
  disabled: boolean;
  onChange: (value: Choice) => void;
}) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="block text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
        {label}
      </label>
      <Select
        id={id}
        value={value}
        options={options}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as Choice)}
        className="mt-0.5 h-9"
      />
    </div>
  );
}

/**
 * A log timestamp, rendered only on the client.
 *
 * Both the relative phrasing and the local-time formatting depend on the
 * reader's clock and zone, so neither can be produced during the server pass —
 * and this dialog IS server-rendered when the OAuth return reopens it.
 * `useClientValue` is the sanctioned way to defer that without a hydration
 * mismatch; the dash is what the server renders.
 */
function LogTime({ at }: { at: number }) {
  const text = useClientValue(() => formatRelative(at), null);
  const exact = useClientValue(() => new Date(at).toLocaleString(), null);
  return <span title={exact ?? undefined}>{text ?? "—"}</span>;
}

/** A row's result: a tick, or why it failed or was blocked, in words. */
function LogResult({
  outcome,
  category,
  strategy,
}: {
  outcome: "ok" | "error" | "refused" | null;
  category: string | null;
  strategy?: ConnectorAuthStrategy;
}) {
  if (outcome === "ok") {
    return <Check role="img" aria-label="Succeeded" className="h-4 w-4 text-success" />;
  }
  if (outcome === "error" || outcome === "refused") {
    const { label, tip } = outcome === "error" ? describeFailure(category, strategy) : describeRefusal(category);
    return (
      <InfoTooltip tip={tip}>
        <StatusPill tone="danger">{label}</StatusPill>
      </InfoTooltip>
    );
  }
  return <span className="text-xs text-muted-foreground">—</span>;
}
