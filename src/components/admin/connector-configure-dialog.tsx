/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

"use client";

import {
  Suspense,
  use,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import Image from "next/image";
import {
  BookOpen,
  Check,
  X,
  Copy,
  ExternalLink,
  HelpCircle,
  Link2,
  Plug,
  PlugZap,
} from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { Button, IconButton } from "@/components/ui/button";
import { CARD_SURFACE } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { Field } from "@/components/ui/field";
import { StatusPill } from "@/components/ui/status";
import FolderTabs from "@/components/ui/folder-tabs";
import { InfoTooltip } from "@/components/ui/info-tooltip";
import { Provenance, RemoveAction } from "./provenance";
import { useClientValue } from "@/lib/use-client-value";
import { formatRelative } from "@/lib/format-relative";
import type {
  ConnectorDocLink,
  ConnectorScope,
  ConnectorSetupGuide,
  ConnectorSetupStep,
  ConnectorTelemetryDefinition,
} from "@/lib/connectors/types";
import type { ConnectorConfigState } from "@/lib/connectors/status";
import type { ConnectorVerification } from "@/lib/connectors/config";
import type { ConnectorTestOutcome } from "@/lib/connectors/test-connection";
import { credentialFieldView, credentialNames as credentialNamesOf } from "@/lib/connectors/credential-form";
import {
  grantHoldsWriteScopes,
  isScopeRequested,
  writeMethods,
} from "@/lib/connectors/write-policy";
import type { LastMethodCalls, ObservedCalls } from "@/lib/connectors/reach";
import {
  describeLastCall,
  type LastCallBadge,
  type LastCallsState,
} from "@/lib/connectors/last-call";
import type { ConnectorWithStatus } from "./connector-registry-list";
import ConnectorReachSection from "./connector-reach-section";
import ConnectorUsageLogs, { type ConnectorLogActions } from "./connector-usage-logs";
import type { AppCredentialActions } from "./app-credentials-panel";
import type { SetAppLimits } from "./app-limits-panel";

type DialogTab = "configure" | "apps" | "methods" | "logs";

interface Props {
  connector: ConnectorWithStatus;
  open: boolean;
  onClose: () => void;
  /**
   * Which tab to land on. "configure" for every open, the way back from the
   * provider's consent screen included; "apps" on the way back from an app's
   * own Connect, where `initialApp` opens that app's row.
   */
  initialTab?: DialogTab;
  /** Returns whether the connector now holds a usable credential set. */
  configureAction: (formData: FormData) => Promise<boolean>;
  testAction: (connectorName: string) => Promise<ConnectorTestOutcome>;
  /** Opens the Remove dialog in this one's place, from the footer's Remove. */
  onRemove?: () => void;
  /** What apps called through each connector lately, for the Reach section; the page streams it. */
  observed?: Promise<ObservedCalls | null>;
  /** Each declared method's latest call, for the Methods tab's Last used badges; the page streams it. */
  lastCalls?: Promise<LastMethodCalls | null>;
  /** How many days of connector calls this install keeps; null for all of them. */
  callRetentionDays?: number | null;
  /** Give one app its own credentials, from its Reach row. */
  appCredentialActions?: AppCredentialActions;
  /** An app whose own credentials to open on arrival: set by the way back from its Connect. */
  initialApp?: string | null;
  /** Narrow one app's reach on this connector, from its Reach row. */
  setAppLimits?: SetAppLimits;
  /** Read the Usage Logs a filter matches, and what the filters offer. */
  logActions?: ConnectorLogActions;
}

/** "1 App", "23 Methods": a tab's label with how many it lists. */
export function counted(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

const STATUS_LABEL: Record<ConnectorConfigState, string> = {
  ready: "Configured",
  "needs-authorization": "Needs authorization",
  unconfigured: "Not configured",
};

const STATUS_TONE = {
  ready: "success",
  "needs-authorization": "warning",
  unconfigured: "neutral",
} as const;

/**
 * External link out to a provider's console. `rel="noreferrer noopener"` on
 * every one — these point at third-party admin consoles, and the opener
 * reference is not something to hand across that boundary. The URLs are proven
 * `https:` at build time by the manifest schema, so nothing sanitizes here.
 */
function DocLink({ link }: { link: ConnectorDocLink }) {
  return (
    <a
      href={link.url}
      target="_blank"
      rel="noreferrer noopener"
      className="inline-flex items-baseline gap-1 font-medium text-primary underline underline-offset-2 hover:no-underline"
    >
      {link.label}
      <ExternalLink className="h-3 w-3 shrink-0 self-center" aria-hidden />
    </a>
  );
}

/**
 * Index of `label` in `text` as a standalone phrase, or -1.
 *
 * Word-boundary checked rather than a bare indexOf, so a label like "API" does
 * not light up the middle of "APIs". Done with adjacency tests instead of a
 * lookbehind regex — the same result, without depending on a regex feature for
 * something this small.
 */
function findPhrase(text: string, label: string): number {
  const isWord = (c: string) => /\w/.test(c);
  for (let from = 0; ;) {
    const i = text.indexOf(label, from);
    if (i === -1) return -1;
    const before = i === 0 ? "" : text[i - 1];
    const after = text[i + label.length] ?? "";
    if (!isWord(before) && !isWord(after)) return i;
    from = i + 1;
  }
}

/**
 * A step's sentence, with its link woven in and its values emboldened.
 *
 * Both decorations are the same problem — find a phrase, wrap that span — so
 * they are collected as ranges and applied in one pass. Doing them as two
 * successive string replacements is what produces the classic bug where a value
 * sitting inside a link label gets a `<strong>` spliced through the anchor.
 *
 * Where the sentence names the link's destination — "On the OAuth consent
 * screen, set User type to Internal" — that phrase becomes the link, because
 * that is the thing being pointed at and the reader's eye is already on it. A
 * trailing "OAuth consent screen ↗" after the full stop makes them read the
 * name twice and click the second one. Where the label does not appear, the
 * link trails the sentence: a legitimate outcome for a destination the sentence
 * never names, not a fallback for a mistake.
 */
function StepText({ step }: { step: ConnectorSetupStep }) {
  const { text, link, values } = step;

  type Span = { start: number; end: number; kind: "link" | "value" };
  const spans: Span[] = [];
  const overlaps = (start: number, end: number) =>
    spans.some((sp) => start < sp.end && end > sp.start);

  // The link claims its range first: an anchor that also happens to be a value
  // should stay an anchor rather than being split by a nested <strong>.
  if (link) {
    const at = findPhrase(text, link.label);
    if (at >= 0)
      spans.push({ start: at, end: at + link.label.length, kind: "link" });
  }
  for (const value of values ?? []) {
    const at = findPhrase(text, value);
    if (at >= 0 && !overlaps(at, at + value.length)) {
      spans.push({ start: at, end: at + value.length, kind: "value" });
    }
  }
  spans.sort((a, b) => a.start - b.start);

  const linkInline = spans.some((sp) => sp.kind === "link");
  const parts: ReactNode[] = [];
  let cursor = 0;
  spans.forEach((sp, i) => {
    if (sp.start > cursor) parts.push(text.slice(cursor, sp.start));
    parts.push(
      sp.kind === "link" ? (
        <DocLink key={i} link={link!} />
      ) : (
        <strong key={i} className="font-semibold text-foreground">
          {text.slice(sp.start, sp.end)}
        </strong>
      ),
    );
    cursor = sp.end;
  });
  if (cursor < text.length) parts.push(text.slice(cursor));

  return (
    <>
      {parts}
      {link && !linkInline && (
        <>
          {" "}
          <DocLink link={link} />
        </>
      )}
    </>
  );
}

/**
 * The identifying tail of a scope, without the boilerplate.
 *
 * `https://www.googleapis.com/auth/gmail.readonly` is fourteen characters of
 * information wrapped in thirty of prefix that is identical on every row — and
 * the prefix is what wraps onto a second line in a dialog. The last path
 * segment is what a provider's own docs call the scope.
 *
 * Falls back to the host for a scope that is a bare origin
 * (`https://mail.google.com/`), and returns the input untouched for a provider
 * whose scopes are not URLs at all — Slack's `channels:read`, for instance.
 */
function shortScopeId(scope: string): string {
  try {
    const url = new URL(scope);
    // `new URL("channels:read")` does NOT throw — it parses as protocol
    // `channels:` with pathname `read`, so an unguarded version returned "read"
    // for a Slack scope and silently discarded half of it.
    if (url.protocol !== "https:" && url.protocol !== "http:") return scope;
    const segments = url.pathname.split("/").filter(Boolean);
    return segments.at(-1) ?? url.host;
  } catch {
    return scope;
  }
}

export type ScopeVerdict = "held" | "refused" | "unused";

/**
 * Whether one documented scope actually works for this connector.
 *
 * Read from `connector_scope_status`, which is written at the OAuth callback —
 * the only moment the answer can change. It is not re-derived here: the grant
 * lives server-side, and a screen that recomputed it from whatever lists it
 * happened to be handed is exactly how a permissions view starts disagreeing
 * with itself.
 *
 * "unused" carries most of the rows: a scope this connector never asks for is
 * not broken, it is simply not part of what this connector does. Rendering that
 * as a cross would report a dozen failures on a perfectly healthy connector.
 */
const STATUS_TO_VERDICT: Record<string, ScopeVerdict> = {
  granted: "held",
  refused: "refused",
  unknown: "unused",
};

function ScopeStatusIcon({ verdict }: { verdict: ScopeVerdict }) {
  if (verdict === "held") {
    return (
      <Check
        role="img"
        aria-label="Granted by the provider"
        className="h-4 w-4 shrink-0 text-success"
      />
    );
  }
  if (verdict === "refused") {
    return (
      <X
        role="img"
        aria-label="Requested but not granted — calls needing this will be refused"
        className="h-4 w-4 shrink-0 text-destructive"
      />
    );
  }
  return (
    <HelpCircle
      role="img"
      aria-label="Not requested by this connector"
      className="h-4 w-4 shrink-0 text-muted-foreground"
    />
  );
}

/**
 * The one thing about a method an admin most needs to know before an app calls
 * it, or null when nothing stands in its way. Exported for its test: the tip
 * renders only once the pill is hovered or focused.
 */
export function methodNote(
  m: ConnectorTelemetryDefinition,
  verdictOf: (scope: string) => ScopeVerdict,
  scopeOf: Map<string, ConnectorScope>,
  /**
   * Each person holds their own grant, and the verdict is the viewing
   * admin's: someone else's may hold the scope, so the tip says whose it is.
   */
  userScoped = false,
): { tone: "neutral" | "warning" | "danger"; label: string; tip: string } | null {
  const scopes = m.scopes ?? [];
  const refused = scopes.filter((s) => verdictOf(s) === "refused");
  if (refused.length > 0) {
    // In the provider's own words where the catalogue has them: what its
    // consent screen called the permission that was left unticked.
    const named = refused.map((s) => {
      const description = scopeOf.get(s)?.description;
      return description ? `${shortScopeId(s)} ("${description}")` : shortScopeId(s);
    });
    return {
      tone: "danger",
      label: "Scope refused",
      tip: userScoped
        ? `Your own grant doesn't include ${named.join(", ")}, so it fails when it runs as you. ` +
          "Everyone connects their own account, so theirs may hold it. Connect again and approve every permission."
        : `The provider didn't grant ${named.join(", ")}, so it fails. Connect again and approve every permission.`,
    };
  }
  return null;
}

/**
 * When a method was last called and how it went, as one badge: grey for none,
 * green with the app on a success, red with why on a failure or a refusal
 * (lib/connectors/last-call.ts). The time is relative to the reader's clock, so
 * it renders on the client, as `LogTime` does; the dash is the server's.
 */
function LastUsedBadge({ badge }: { badge: LastCallBadge }) {
  const relative = useClientValue(() => (badge.at !== null ? formatRelative(badge.at) : null), null);
  const exact = useClientValue(() => (badge.at !== null ? new Date(badge.at).toLocaleString() : null), null);
  const words =
    badge.kind === "called"
      ? `${relative ?? "—"}${badge.app ? ` · ${badge.app}` : ""}`
      : badge.label;
  // Who and when, beside why: a failure's badge carries no time of its own.
  const context =
    badge.at !== null && exact
      ? `${badge.kind === "called" ? "Called" : "Last call"} ${exact}${badge.app ? ` by ${badge.app}` : ""}.`
      : null;
  const tip = [badge.tip, context].filter(Boolean).join(" ");
  const pill = <StatusPill tone={badge.tone}>{words}</StatusPill>;
  return tip ? <InfoTooltip tip={tip}>{pill}</InfoTooltip> : pill;
}

/**
 * The Methods tab, with each method's last call once it arrives: the page
 * streams the history, so the list renders at once, each badge reading as
 * loading until then. Without one to read, as when it is rendered alone, the
 * badges say the history is unavailable rather than that nothing was called.
 */
function MethodsTab(props: Omit<MethodsPanelProps, "history"> & { lastCalls?: Promise<LastMethodCalls | null> }) {
  const { lastCalls, ...rest } = props;
  if (!lastCalls) return <MethodsPanel {...rest} history={{ state: "unknown" }} />;
  return (
    <Suspense fallback={<MethodsPanel {...rest} history={{ state: "loading" }} />}>
      <StreamedMethodsPanel {...rest} lastCalls={lastCalls} />
    </Suspense>
  );
}

function StreamedMethodsPanel({
  lastCalls,
  ...rest
}: Omit<MethodsPanelProps, "history"> & { lastCalls: Promise<LastMethodCalls | null> }) {
  const all = use(lastCalls);
  const calls = all?.[rest.connector.name];
  return <MethodsPanel {...rest} history={calls ? { state: "read", calls } : { state: "unknown" }} />;
}

interface MethodsPanelProps {
  connector: ConnectorWithStatus;
  catalogue: ConnectorScope[];
  statusByScope: Map<string, string>;
  authenticates: boolean;
  history: LastCallsState;
  /** How many days of connector calls this install keeps; null for all of them. */
  retentionDays: number | null;
}

/**
 * Every method an app can call, with what happened the last time one did, and
 * the one thing worth knowing before any does: a scope the provider refused.
 *
 * The latest call wins, whoever made it, across every app and every person. A
 * refused scope is read from the grant snapshot (`connector_scope_status`):
 * for a user-scoped connector that is the admin's own grant.
 */
function MethodsPanel({
  connector,
  catalogue,
  statusByScope,
  authenticates,
  history,
  retentionDays,
}: MethodsPanelProps) {
  const scopeOf = new Map(catalogue.map((s) => [s.scope, s]));
  /** The grant's verdict for one scope, on this install. */
  const verdictOf = (scope: string): ScopeVerdict => {
    const entry = scopeOf.get(scope);
    if (!entry || !isScopeRequested(entry, true)) return "unused";
    return STATUS_TO_VERDICT[statusByScope.get(scope) ?? ""] ?? "unused";
  };
  const scopesUrl = connector.auth?.scopesUrl;
  /*
    What a credential saved on Configuration may do, where only the provider's
    console says: an API key, or an account's Basic credentials. An OAuth
    connector's scopes come from the manifest instead, as "Scope refused" on
    a method reports, so it has no such note.
  */
  const strategy = connector.auth?.strategy;
  const consoleNote =
    strategy === "apiKey"
      ? "This connector authenticates with an API key. What that key is permitted to do was decided in the provider's own console and is not visible here — check it there."
      : strategy === "basic"
        ? "This connector signs in with HTTP Basic credentials. What that account is permitted to do was decided in the provider's own console and is not visible here — check it there."
        : null;

  /* Below the list, or in its place when there is none: neither is about a method. */
  const foot = (
    <>
      {consoleNote && (
        <p className="rounded-md border border-border bg-muted/50 px-3 py-2 text-sm text-foreground">
          {consoleNote}
        </p>
      )}

      {/* What the provider says each permission allows: the place to look
          when a method's scope was refused. */}
      {scopesUrl && (
        <p className="text-xs text-muted-foreground">
          Permissions:{" "}
          <DocLink
            link={{
              label: `${connector.displayName} API scopes documentation`,
              url: scopesUrl,
            }}
          />
        </p>
      )}
    </>
  );

  if (connector.telemetry.length === 0) {
    return (
      <div className="space-y-3 px-5 py-4">
        <p className="text-sm text-muted-foreground">This connector declares no methods, so apps can call nothing through it.</p>
        {foot}
      </div>
    );
  }

  /*
    No grant on record: then no method can read "Scope refused", and the list
    must not pass for one where every scope was granted. Only an OAuth
    connector an admin authorizes in the browser records a grant to check.
  */
  const declaresScopes = connector.telemetry.some((m) => m.scopes !== undefined);
  const grantUnknown = connector.oauth !== null && declaresScopes && !connector.access.grantedKnown;

  return (
    <div className="space-y-3 px-5 py-4">
      {grantUnknown && (
        <p className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-foreground">
          {connector.userScoped
            ? "You haven't connected your own account yet, so whether your grant holds the scopes each method needs is unknown. No method can read Scope refused until you do."
            : "Nobody has connected this yet, so whether the provider grants the scopes each method needs is unknown. No method can read Scope refused until someone does."}
        </p>
      )}

      {/* Striped rather than spaced, so the eye carries a method across to its
          badge. 60% is the ceiling, not a taste call: `text-muted-foreground`
          on `bg-muted/60` is 4.51:1 in this theme, 4.46:1 at 75%, and the
          floor is 4.5:1. */}
      <ul className="divide-y divide-border overflow-hidden rounded-md border border-border">
        {connector.telemetry.map((m, i) => {
          const note = methodNote(m, verdictOf, scopeOf, connector.userScoped === true);
          return (
            <li key={m.method} className={`px-3 py-2 ${i % 2 === 1 ? "bg-muted/60" : ""}`}>
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-mono text-sm text-foreground">{m.method}</span>
                <span className="font-mono text-xs text-muted-foreground">{m.operation}</span>
                {m.mutates && <StatusPill tone="warning">Changes data</StatusPill>}
                {note && (
                  <InfoTooltip tip={note.tip}>
                    <StatusPill tone={note.tone}>{note.label}</StatusPill>
                  </InfoTooltip>
                )}
              </span>
              {m.description && (
                <span className="mt-0.5 block text-xs text-muted-foreground">{m.description}</span>
              )}
              <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                <span className="text-muted-foreground">Last used</span>
                <LastUsedBadge badge={describeLastCall(history, m.method, retentionDays, strategy)} />
              </span>
            </li>
          );
        })}
      </ul>

      {!authenticates && (
        <p className="text-xs text-muted-foreground">
          This connector reaches a public API and authenticates with nothing, so its methods need no permissions.
        </p>
      )}

      {foot}
    </div>
  );
}

/** Ties the Save button, below the fields, to the form it submits. */
const CREDENTIALS_FORM_ID = "connector-credentials-form";

/** A note the manifest attaches to one of the platform's controls, shown at it. */
function StepNote({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-md border border-border bg-muted/50 px-3 py-2 text-sm text-foreground">
      {children}
    </p>
  );
}

/**
 * One line of the Configuration tab's summary: what the setup produced, and,
 * where something here can change it, that control at the row's right end.
 */
function SummaryRow({
  label,
  children,
  action,
}: {
  label: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className={`flex flex-col gap-0.5 px-3 py-2 sm:flex-row sm:gap-4 ${action ? "sm:items-center" : ""}`}>
      <dt className="shrink-0 text-muted-foreground sm:w-28">{label}</dt>
      <dd className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-2 text-foreground">
        <span className="min-w-0">{children}</span>
        {action}
      </dd>
    </div>
  );
}

/**
 * The provider-side steps: what an admin does in someone else's console
 * before there is anything to paste in. Each sentence with its link woven in,
 * its "why" behind a "?", and, under the step that asks for it, this
 * deployment's redirect URI with a copy button. Then the reference links.
 * Exported for its test: the panel it sits in renders only once opened.
 */
export function SetupSteps({
  setup,
  hasRedirect,
  redirectUri,
}: {
  setup: ConnectorSetupGuide;
  /** The connector registers a redirect URI: an OAuth or sign-in connector. */
  hasRedirect: boolean;
  /** Null when this deployment's origin isn't configured. */
  redirectUri: string | null;
}) {
  const [copied, setCopied] = useState(false);

  async function copyRedirectUri() {
    if (!redirectUri) return;
    try {
      await navigator.clipboard.writeText(redirectUri);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard access can be refused (permissions, insecure origin). The
      // input is readOnly-and-selectable precisely so this stays recoverable by
      // hand rather than being a dead end.
    }
  }

  return (
    <>
      <ol className="space-y-2">
        {setup.steps.map((step, i) => (
          <li key={i} className="flex gap-2.5 text-sm">
            <span
              aria-hidden
              className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold tabular-nums text-foreground"
            >
              {i + 1}
            </span>
            <span className="text-foreground">
              <StepText step={step} />
              {/*
                The rationale sits behind the "?" rather than in the sentence.
                InfoTooltip opens on focus as well as hover, so this is not a
                mouse-only explanation the way a `title=` would be.
              */}
              {step.why && (
                <>
                  {" "}
                  <InfoTooltip tip={step.why} className="align-text-bottom">
                    <HelpCircle
                      aria-label={`Why: ${step.text}`}
                      role="img"
                      className="h-4 w-4 text-muted-foreground hover:text-foreground"
                    />
                  </InfoTooltip>
                </>
              )}

              {/*
                Directly under the step that asks for it. This is the only value
                in the guide the manifest cannot carry — it is built from this
                deployment's origin — and it is worth nothing anywhere except
                beside the field it gets pasted into.
              */}
              {step.showRedirectUri && hasRedirect && (
                <span className="mt-2 block">
                  {redirectUri ? (
                    <span className="flex gap-2">
                      <input
                        readOnly
                        value={redirectUri}
                        aria-label="Redirect URI"
                        onFocus={(e) => e.currentTarget.select()}
                        className="min-w-0 flex-1 rounded-md border border-input bg-muted px-3 py-2 font-mono text-xs text-foreground shadow-sm"
                      />
                      <Button
                        size="sm"
                        onClick={copyRedirectUri}
                        icon={
                          copied ? (
                            <Check className="h-4 w-4" aria-hidden />
                          ) : (
                            <Copy className="h-4 w-4" aria-hidden />
                          )
                        }
                      >
                        {copied ? "Copied" : "Copy"}
                      </Button>
                    </span>
                  ) : (
                    <span className="block rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-foreground">
                      Set <code className="font-mono text-xs">NEXTAUTH_URL</code> to this
                      deployment&apos;s public URL — the redirect URI is built from it and
                      cannot be shown until it is set.
                    </span>
                  )}
                </span>
              )}
            </span>
          </li>
        ))}
      </ol>

      {/*
        Reference material, after the steps rather than inside one: a scope
        table under "Create a Google Cloud OAuth app" reads as part of that step
        and gets done or skipped accordingly. A link here has no sentence around
        it, so its "?" says when to open it.

        One line: the label, then the links side by side. When they run past
        the edge they wrap under the first link, not under the label, so the
        label stays a column of its own.
      */}
      {setup.docs && setup.docs.length > 0 && (
        <section className="mt-4 flex items-baseline gap-3 border-t border-border pt-3">
          <h4 className="shrink-0 text-xs font-semibold uppercase tracking-widest text-muted-foreground">
            Reference
          </h4>
          <ul className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1.5">
            {setup.docs.map((doc) => (
              <li key={doc.url} className="text-sm">
                <DocLink link={doc} />{" "}
                <InfoTooltip tip={doc.why} className="align-text-bottom">
                  <HelpCircle
                    aria-label={`When to open ${doc.label}`}
                    role="img"
                    className="h-4 w-4 text-muted-foreground hover:text-foreground"
                  />
                </InfoTooltip>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/**
 * "How to set up", top right of the Configuration tab, and the provider-side
 * steps in a large panel under it. Not a step of its own: the fields are what
 * the tab is for, and the steps stay one click away while they are filled in,
 * so a value copied from the provider's console goes straight into its field.
 *
 * ESCAPE CLOSES THIS LAYER AND ONLY THIS ONE. The dialog underneath closes on
 * Escape from a document listener, so the key is caught here in the capture
 * phase and stopped: one press, one layer. A press outside closes it too,
 * including one elsewhere in the dialog, which stays open.
 */
function SetupGuide(props: {
  setup: ConnectorSetupGuide;
  hasRedirect: boolean;
  redirectUri: string | null;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const title = props.setup.title ?? "Get your credentials";

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) buttonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    // Into the panel, so Tab carries on through its links and the copy button.
    panelRef.current?.focus();
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) close(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close(true);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, close]);

  return (
    <div ref={rootRef} className="relative shrink-0">
      <Button
        ref={buttonRef}
        size="sm"
        icon={<BookOpen className="h-4 w-4" aria-hidden />}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => (open ? close(false) : setOpen(true))}
      >
        How to set up
      </Button>

      {open && (
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-label={title}
          tabIndex={-1}
          className={cn(
            "mix-popover",
            CARD_SURFACE,
            "absolute right-0 top-full z-30 mt-1 max-h-[min(34rem,65vh)] w-[40rem] max-w-[calc(100vw-3rem)] overflow-y-auto p-4 shadow-lg focus:outline-none",
          )}
        >
          <div className="mb-3 flex items-start justify-between gap-3">
            <h3 className="pt-1.5 text-sm font-semibold text-foreground">{title}</h3>
            <IconButton
              size="sm"
              variant="ghost"
              label="Close"
              icon={<X className="h-4 w-4" aria-hidden />}
              onClick={() => close(true)}
            />
          </div>
          <SetupSteps {...props} />
        </div>
      )}
    </div>
  );
}

/** A Verify pressed in this dialog: what it said, and when it answered. */
type LiveCheck = { at: number } & (
  | { ok: true; detail: string | null }
  | { ok: false; message: string; adminHint: string | null; upstreamRequestId: string | null }
);

/** What the Verified row says. */
export type VerifyView =
  | { kind: "unverified" }
  | { kind: "passed"; at: number; detail: string | null }
  | {
      kind: "failed";
      at: number;
      message: string;
      adminHint: string | null;
      upstreamRequestId: string | null;
      /** The last pass before it, if any: "it worked on Tuesday" is still true. */
      lastPassedAt: number | null;
    };

/**
 * The latest check: this dialog's own Verify when one was pressed, since it is
 * newer than anything the page was rendered with, or else what is stored. A
 * stored failure is always newer than the stored pass, since a pass clears it
 * (lib/connectors/config.ts). Saving changed credentials clears both, so a
 * check of the credentials they replaced never reads as one of these.
 */
export function verifyView(stored: ConnectorVerification, live: LiveCheck | null): VerifyView {
  if (live?.ok) return { kind: "passed", at: live.at, detail: live.detail };
  if (live) {
    const { at, message, adminHint, upstreamRequestId } = live;
    return { kind: "failed", at, message, adminHint, upstreamRequestId, lastPassedAt: stored.verifiedAt };
  }
  if (stored.failure) return { kind: "failed", ...stored.failure, lastPassedAt: stored.verifiedAt };
  if (stored.verifiedAt !== null) return { kind: "passed", at: stored.verifiedAt, detail: stored.detail };
  return { kind: "unverified" };
}

/**
 * The Verified row's words: a pill, then when. The times are relative to the
 * reader's clock, so they render on the client; the server's pass has the
 * pill alone.
 */
function VerifiedValue({ view, note }: { view: VerifyView; note: string | null }) {
  const when = useClientValue(() => (view.kind === "unverified" ? null : formatRelative(view.at)), null);
  const lastPassed = useClientValue(
    () => (view.kind === "failed" && view.lastPassedAt !== null ? formatRelative(view.lastPassedAt) : null),
    null,
  );
  let pill: ReactNode;
  let words: string | null;
  if (view.kind === "unverified") {
    pill = <StatusPill tone="neutral">Not verified</StatusPill>;
    words = note;
  } else if (view.kind === "passed") {
    pill = <StatusPill tone="success">Verified</StatusPill>;
    words = [when && `Last verified ${when}`, view.detail].filter(Boolean).join(" — ") || null;
  } else {
    pill = <StatusPill tone="danger">Failed</StatusPill>;
    words = [when && `Checked ${when}`, lastPassed && `last verified ${lastPassed}`].filter(Boolean).join(" · ") || null;
  }
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {pill}
      {words && <span className="text-sm text-muted-foreground">{words}</span>}
    </span>
  );
}

export default function ConnectorConfigureDialog({
  connector,
  open,
  onClose,
  initialTab = "configure",
  configureAction,
  testAction,
  onRemove,
  observed,
  lastCalls,
  callRetentionDays = null,
  appCredentialActions,
  initialApp = null,
  setAppLimits,
  logActions,
}: Props) {
  const [tab, setTab] = useState<DialogTab>(initialTab);
  const [saving, startSave] = useTransition();
  const [testing, startTest] = useTransition();
  /**
   * The latest Verify pressed here, which the Verified row shows over what the
   * page was rendered with. A save clears it: it checked the credentials the
   * save replaced.
   */
  const [live, setLive] = useState<LiveCheck | null>(null);
  /**
   * Changing credentials already saved, from Re-configure: the form in the
   * summary's place until Save or Cancel. Nothing saved yet, and the form is
   * all the tab shows, so this is only ever about a second save.
   */
  const [editing, setEditing] = useState(false);

  const { oauth, setup, state, verification } = connector;
  const isOAuth = oauth !== null;
  // A sign-in connector registers a redirect URI too: Auth.js's callback.
  const hasRedirect = isOAuth || connector.signIn !== undefined;
  const redirectUri = isOAuth ? oauth.redirectUri : (connector.signInRedirectUri ?? null);
  /**
   * Every scope the provider documents, straight from the manifest. This is the
   * committed catalogue, so it is the same on every install and cannot be empty
   * because a third party's docs page moved.
   */
  const catalogue = useMemo(
    () => connector.auth?.scopes ?? [],
    [connector.auth],
  );
  /**
   * Only what this connector actually asks for, for the Access row: every
   * scope it requests, its write scopes included, since nothing here is
   * read-only (lib/connectors/writable.ts).
   */
  const requestedScopes = useMemo(
    () => catalogue.filter((s) => isScopeRequested(s, true)),
    [catalogue],
  );
  /** The methods that change data. None, and the connector is Read-Only. */
  const writes = writeMethods(connector);
  /**
   * Whether the grant holds the write scopes: false for one taken while
   * connectors were read-only until an admin allowed changes, which needs
   * connecting again.
   */
  const grantWrites = grantHoldsWriteScopes(
    connector.auth,
    connector.access.granted,
    connector.access.grantedKnown,
  );
  /** The grant snapshot, keyed for lookup while rendering rows. */
  const statusByScope = useMemo(
    () => new Map(connector.scopeStatus.map((r) => [r.scope, r.status])),
    [connector.scopeStatus],
  );

  const credentialsSaved = state !== "unconfigured";
  /*
    A grant without the write scopes, taken before this connector asked for
    them: the provider never granted them, so Connect has to run again.
  */
  const reconnectForWrites = isOAuth && oauth.connected && grantWrites === false;
  const authorized = isOAuth ? oauth.connected && !reconnectForWrites : true;
  const disabled = connector.disabledAt !== null;

  /*
    Both of these are relative to *now*, so neither can be computed during the
    server pass — this dialog is server-rendered whenever `initialOpen` is set,
    which is exactly what happens on the way back from the OAuth round trip.
  */
  const expiryText = useClientValue(
    () => (oauth?.expiresAt ? formatRelative(oauth.expiresAt) : null),
    null,
  );
  const configuredText = useClientValue(
    () =>
      verification.configuredAt
        ? formatRelative(verification.configuredAt)
        : null,
    null,
  );

  // The required fields by name: an optional one doesn't hold up a first save.
  const credentialNames = credentialNamesOf(connector.credentialFields);
  // A connector that declares no credential fields — a public API — has
  // nothing to save, so the tab is its summary from the start.
  const hasCredentials = connector.credentialFields.length > 0;
  const savedCredentialNames = connector.credentialFields
    .filter((f) => connector.savedCredentialKeys.includes(f.key))
    .map((f) => f.label)
    .join(" and ");
  /** Nothing saved yet, or the saved set being changed: the form, and nothing else. */
  const formVisible = hasCredentials && (!credentialsSaved || editing);

  /** A public API: no credential, so no permissions and no scope page. */
  const authenticates = (connector.auth?.strategy ?? "none") !== "none";

  const view = verifyView(verification, live);
  /*
    Verify calls the provider with the grant, so an OAuth connector needs one
    first: the deployment's, or for a user-scoped one, this admin's own.
  */
  const verifyBlocked = isOAuth && !oauth.connected;

  function verify() {
    startTest(async () => {
      try {
        const outcome = await testAction(connector.name);
        setLive(
          outcome.ok
            ? { at: Date.now(), ok: true, detail: outcome.detail }
            : {
                at: Date.now(),
                ok: false,
                message: outcome.message,
                adminHint: outcome.adminHint,
                upstreamRequestId: outcome.upstreamRequestId,
              },
        );
      } catch {
        // The action itself didn't answer: a dropped connection, or a session
        // that ended. Nothing was checked, but the row must not go on
        // claiming a pass from before the press.
        setLive({
          at: Date.now(),
          ok: false,
          message: "Verify didn't finish: MixOS didn't answer.",
          adminHint: "Reload the page and try again.",
          upstreamRequestId: null,
        });
      }
    });
  }

  // Apps and Methods say how many: what a change here reaches, before opening them.
  const tabs: Array<{ key: DialogTab; label: string }> = [
    { key: "configure", label: "Configuration" },
    { key: "apps", label: counted(connector.reach.apps.length, "App") },
    { key: "methods", label: counted(connector.telemetry.length, "Method") },
    { key: "logs", label: "Usage Logs" },
  ];

  const guide = setup ? (
    <SetupGuide setup={setup} hasRedirect={hasRedirect} redirectUri={redirectUri} />
  ) : null;

  const connectHref = `/api/connectors/${encodeURIComponent(connector.name)}/oauth/start?return=${encodeURIComponent(
    `/admin/connectors?connector=${connector.name}`,
  )}`;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="xl"
      title={connector.displayName}
      /*
        What the connector's methods allow, from its manifest: nothing an
        admin sets. Only the read-only case is called out; one that can change
        data says how in the Configuration summary and on the Methods tab.
      */
      titleAside={
        writes.length === 0 ? <StatusPill tone="neutral">Read-Only</StatusPill> : undefined
      }
      subtitle={connector.description}
      fixedHeight
      footer={<Provenance lastUpdated={connector.lastUpdated} authors={connector.authors} />}
      /*
        Where this connector's source lives, alongside the provenance the footer
        already carries, then Remove. Same slot, same wording as the app
        registry's dialog — an admin moving between the two registries should
        not have to learn two places to find an item's path, or its Remove.
      */
      footerAside={
        <span className="flex items-center gap-4">
          <code className="font-mono text-xs text-muted-foreground">
            /connectors/{connector.name}/
          </code>
          {onRemove && <RemoveAction name={connector.displayName} onClick={onRemove} />}
        </span>
      }
      tabs={
        // The band, not a panel: status belongs to the connection rather than to
        // any one tab, so it stays put while the tabs switch beneath it.
        <div className="flex items-center justify-between gap-3">
          <FolderTabs
            items={tabs}
            active={tab}
            onChange={setTab}
            surface="card"
          />
          <span className="flex shrink-0 items-center gap-1.5">
            {disabled && <StatusPill tone="warning">Disabled</StatusPill>}
            <StatusPill tone={STATUS_TONE[state]}>
              {STATUS_LABEL[state]}
            </StatusPill>
          </span>
        </div>
      }
      icon={
        <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-background">
          {connector.icon ? (
            <Image
              src={connector.icon}
              alt=""
              width={32}
              height={32}
              className="h-6 w-6 object-contain"
            />
          ) : (
            <Plug className="h-4 w-4 text-muted-foreground" aria-hidden />
          )}
        </span>
      }
    >
      <div className="space-y-4">
        {/*
          Every app that declares it, whether it runs, what MixOS lets it call
          and what it called lately: what a change here affects, and what one
          of them could do with it. Also where an app is given credentials of
          its own, and where its reach is narrowed.
        */}
        {tab === "apps" && (
          <ConnectorReachSection
            reach={connector.reach}
            connectorName={connector.name}
            observed={observed}
            declaredWrites={writes.length}
            disabled={disabled}
            userScoped={connector.userScoped === true}
            authenticates={authenticates}
            writeGrantMissing={reconnectForWrites && connector.userScoped !== true}
            ownCredentials={connector.ownCredentials}
            ownCredentialsSetup={
              connector.userScoped !== true && authenticates && appCredentialActions
                ? {
                    displayName: connector.displayName,
                    fields: connector.credentialFields,
                    isOAuth,
                    actions: appCredentialActions,
                  }
                : undefined
            }
            initialApp={initialApp}
            limitsSetup={
              setAppLimits
                ? {
                    methods: connector.telemetry.map((m) => ({ method: m.method, mutates: m.mutates === true })),
                    setLimits: setAppLimits,
                  }
                : undefined
            }
          />
        )}

        {tab === "methods" && (
          <MethodsTab
            connector={connector}
            catalogue={catalogue}
            statusByScope={statusByScope}
            authenticates={authenticates}
            lastCalls={lastCalls}
            retentionDays={callRetentionDays}
          />
        )}

        {tab === "logs" && (
          <ConnectorUsageLogs
            connectorName={connector.name}
            latest={connector.access.log}
            strategy={connector.auth?.strategy}
            actions={logActions}
          />
        )}

        {/*
          Hidden rather than unmounted, so half-typed credentials survive a
          look at another tab.
        */}
        <section hidden={tab !== "configure"}>
          {/*
            The credentials, first: what the tab is for until they are saved.
            The provider's steps are behind How to set up, and what an app can
            call is the Methods tab's. Save is the one way on, and saving is
            all it does: Connect and Verify are the summary's, once there is
            something to connect or verify.
          */}
          {formVisible && (
            <div>
              <div className="flex items-start justify-between gap-3">
                <h3 className="pt-1.5 text-sm font-semibold text-foreground">
                  Save your {credentialNames}
                </h3>
                {guide}
              </div>

              <div className="mt-3 space-y-3">
                {setup?.notes?.credentials && (
                  <StepNote>{setup.notes.credentials}</StepNote>
                )}
                <form
                  id={CREDENTIALS_FORM_ID}
                  action={(formData) =>
                    startSave(async () => {
                      // Nothing typed, on a set already saved: there is
                      // nothing to save. Saving an empty form writes nothing
                      // and audits a save that didn't happen.
                      const typed = connector.credentialFields.some(
                        (f) => String(formData.get(f.key) ?? "").length > 0,
                      );
                      if (!typed && credentialsSaved) {
                        setEditing(false);
                        return;
                      }
                      // Whether a usable set is now stored is the server's to
                      // say: the required fields stop an empty first save in
                      // the browser, and a save that leaves none keeps the
                      // form up.
                      const saved = await configureAction(formData);
                      if (saved) {
                        setEditing(false);
                        setLive(null);
                      }
                    })
                  }
                  className="space-y-4"
                >
                  <input type="hidden" name="connectorName" value={connector.name} />
                  {connector.credentialFields.map((field) => {
                    // Required only while nothing is stored, and an optional field
                    // never: blank keeps what is there (lib/connectors/credential-form.ts).
                    const fieldView = credentialFieldView(field, {
                      any: credentialsSaved,
                      field: connector.savedCredentialKeys.includes(field.key),
                    });
                    return (
                      <Field key={field.key} label={fieldView.label} required={fieldView.required} hint={fieldView.hint}>
                        {(args) => (
                          <input
                            {...args}
                            type={field.type === "password" ? "password" : "text"}
                            name={field.key}
                            required={fieldView.required}
                            autoComplete="off"
                            placeholder={fieldView.placeholder}
                            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground shadow-sm focus:outline-none focus:ring-1 focus:ring-ring"
                          />
                        )}
                      </Field>
                    );
                  })}
                </form>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
                {editing && credentialsSaved && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="mr-auto"
                    onClick={() => setEditing(false)}
                  >
                    Cancel
                  </Button>
                )}
                <Button
                  type="submit"
                  form={CREDENTIALS_FORM_ID}
                  variant="primary"
                  size="sm"
                  busy={saving}
                  busyLabel="Saving…"
                >
                  Save
                </Button>
              </div>
            </div>
          )}

          {/*
            Saved: what the setup produced, a row each, and where something
            here can change a row, its control at the row's end: Connect on the
            account, Verify on Verified.
          */}
          {!formVisible && (
            <div className="space-y-4">
              {/* Nothing to save means no form to carry it: here instead. */}
              {!hasCredentials && guide && <div className="flex justify-end">{guide}</div>}

              <dl className="divide-y divide-border rounded-md border border-border text-sm">
                {configuredText && (
                  <SummaryRow label="Configured">
                    {configuredText}
                    {verification.configuredBy ? ` by ${verification.configuredBy}` : ""}
                  </SummaryRow>
                )}
                {hasCredentials && (
                  <SummaryRow label="Credentials">
                    {/* Only the fields holding a value: a connector whose
                        fields are all optional is set up with none saved. */}
                    {savedCredentialNames ? `${savedCredentialNames} saved` : "None saved. Every field is optional."}
                  </SummaryRow>
                )}
                {isOAuth && (
                  <SummaryRow
                    label={connector.userScoped ? "Your account" : "Account"}
                    /*
                      A plain anchor: this starts a full-page navigation out to
                      the provider and back, and `return` carries the connector
                      name so the dialog reopens on the way back.
                    */
                    action={
                      <a
                        href={connectHref}
                        className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md px-3 text-sm font-medium shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                          authorized
                            ? "bg-secondary text-secondary-foreground hover:bg-secondary/80"
                            : "bg-primary text-primary-foreground hover:bg-primary/90"
                        }`}
                      >
                        <Link2 className="h-4 w-4" aria-hidden />
                        {oauth.connected ? "Reconnect" : "Connect"}
                      </a>
                    }
                  >
                    {!oauth.connected
                      ? connector.userScoped
                        ? "Not connected. Each person connects their own account from My Connections; connect yours so Verify can test with it."
                        : `Not connected. Connect sends you to ${connector.displayName} to approve; the account you approve with is the one the whole deployment acts as.`
                      : reconnectForWrites
                        ? `Connected, without write access. ${connector.displayName} now asks for it too: connect again so the provider grants it.`
                        : `Connected${expiryText ? ` — the access token expires ${expiryText} and refreshes itself.` : "."}${
                            connector.userScoped ? " Everyone else connects their own from My Connections." : ""
                          }`}
                    {!authorized && setup?.notes?.authorize && (
                      <span className="mt-1 block text-sm text-muted-foreground">{setup.notes.authorize}</span>
                    )}
                  </SummaryRow>
                )}
                {isOAuth && requestedScopes.length > 0 && (
                  <SummaryRow label="Access">
                    <span className="flex flex-wrap gap-x-3 gap-y-1">
                      {requestedScopes.map((sc) => (
                        <span key={sc.scope} className="inline-flex items-center gap-1">
                          {/* Granted or refused is the grant's to say: none yet, no mark. */}
                          {oauth.connected && (
                            <ScopeStatusIcon
                              verdict={
                                STATUS_TO_VERDICT[statusByScope.get(sc.scope) ?? ""] ??
                                "unused"
                              }
                            />
                          )}
                          <span className="font-mono text-xs" title={sc.scope}>
                            {shortScopeId(sc.scope)}
                          </span>
                        </span>
                      ))}
                    </span>
                  </SummaryRow>
                )}
                <SummaryRow label="Changes data">
                  {writes.length > 0
                    ? `Yes, through ${writes.length === 1 ? "1 method" : `${writes.length} methods`}, for apps that ask to.`
                    : "No. Every method only reads."}
                </SummaryRow>
                {/*
                  Last, so a failure's reason, under the table, sits right
                  below it. Verify makes one real call to the provider: what
                  turns "configured" from a claim into a fact.
                */}
                <SummaryRow
                  label="Verified"
                  action={
                    <Button
                      size="sm"
                      variant={view.kind === "passed" ? "secondary" : "primary"}
                      onClick={verify}
                      disabled={verifyBlocked}
                      busy={testing}
                      busyLabel="Verifying…"
                      icon={<PlugZap className="h-4 w-4" aria-hidden />}
                    >
                      {view.kind === "unverified" ? "Verify" : "Re-verify"}
                    </Button>
                  }
                >
                  <VerifiedValue
                    view={view}
                    note={
                      verifyBlocked
                        ? connector.userScoped
                          ? "Connect your account first: Verify tests with it."
                          : "Connect first: Verify tests with the grant."
                        : (setup?.notes?.verify ?? null)
                    }
                  />
                </SummaryRow>
              </dl>

              {view.kind === "failed" && (
                <div className="space-y-1 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-foreground">
                  <p className="font-medium">{view.message}</p>
                  {view.adminHint && <p>{view.adminHint}</p>}
                  {view.upstreamRequestId && (
                    <p className="font-mono text-xs">Reference: {view.upstreamRequestId}</p>
                  )}
                </div>
              )}

              {/* The form's corner: where its Save was. */}
              {hasCredentials && (
                <div className="flex justify-end border-t border-border pt-3">
                  <Button size="sm" onClick={() => setEditing(true)}>
                    Re-configure
                  </Button>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </Dialog>
  );
}
