/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import type { ConnectorErrorCategory } from "./errors";
import type { LastMethodCall } from "./reach";
import type { ConnectorAuthStrategy } from "./types";

/**
 * What the Last used badge on the connector dialog's Methods tab says about one
 * method, from its latest recorded call (./observed.ts). The latest call wins,
 * whoever made it: a method that worked yesterday and failed an hour ago reads
 * as failed.
 *
 * Words only, from what the call record holds: an outcome, and a category on a
 * failure or a refusal. No HTTP status is recorded, since one method can make
 * several requests, and no error message, since the instrumentation sees the
 * method name and nothing else (`instrumentConnector`,
 * src/lib/apps/telemetry.ts). So success means the method settled without
 * throwing.
 *
 * A refusal is worded apart from a failure: MixOS stopped the call before the
 * connector ran it, so the provider never saw it, and what unblocks it is
 * MixOS's to change, not the provider's.
 *
 * Pure and safe on the client.
 */

/**
 * The badge. `called` reads as when, then who: the relative time depends on
 * the reader's clock, so the component renders it, from `at`. `text` reads as
 * its label.
 */
export type LastCallBadge =
  | {
      kind: "called";
      tone: "success" | "neutral";
      /** The app that made the call, as the badge names it; null when none was recorded. */
      app: string | null;
      at: number;
      tip: string | null;
    }
  | {
      kind: "text";
      tone: "danger" | "neutral";
      label: string;
      app: string | null;
      /** Epoch millis of the call, for the tooltip; null when there was none. */
      at: number | null;
      tip: string | null;
    };

/** The call history as the dialog has it: still streaming, unreadable, or read. */
export type LastCallsState =
  | { state: "loading" }
  | { state: "unknown" }
  | { state: "read"; calls: Record<string, LastMethodCall> };

/** A failure in a few words, and what an admin can do about it. */
const FAILURES: Record<ConnectorErrorCategory, { label: string; tip: string }> = {
  unconfigured: {
    label: "Not set up",
    tip: "The connector had no credentials. Finish its setup on the Configuration tab.",
  },
  auth_failed: {
    label: "Credentials rejected",
    tip: "The provider rejected the credentials. Re-enter them, or connect again, on the Configuration tab, then verify.",
  },
  forbidden: {
    label: "Permission denied",
    // What to do depends on how it signs in: see `forbiddenTip`.
    tip: "The credentials work but lack a permission this call needs.",
  },
  rate_limited: {
    label: "Rate limited",
    tip: "The provider's rate limit was hit. If it keeps happening, call less often or ask the provider for a higher quota.",
  },
  not_found: {
    label: "Not found",
    tip: "The provider had no such item, or the connector points at the wrong environment.",
  },
  invalid_request: {
    label: "Invalid request",
    tip: "The provider rejected the request itself: a bug in the connector or in the app that called it.",
  },
  conflict: {
    label: "Conflict",
    tip: "The provider refused the change because its data had changed in the meantime.",
  },
  payload_too_large: {
    label: "Request too large",
    tip: "The request was larger than the provider accepts.",
  },
  timeout: {
    label: "Timed out",
    tip: "The provider didn't answer in time. If it keeps happening, check the provider's status page.",
  },
  upstream_error: {
    label: "Provider error",
    tip: "The provider answered with a server error. Check the provider's status page.",
  },
  network_error: {
    label: "Couldn't reach the provider",
    tip: "DNS, TLS or the connection failed before the provider answered. Check that its address is right.",
  },
  unexpected_response: {
    label: "Unexpected response",
    tip: "The provider answered with something the connector didn't expect, which usually means its API changed.",
  },
};

const UNKNOWN_FAILURE = { label: "Failed", tip: "The call failed, and no reason was recorded." };

/** Why MixOS refused a call, as the refused row records it (`ConnectorRefusal`). */
const REFUSALS: Record<string, { reason: string; tip: string }> = {
  narrowed: {
    reason: "this app's limits leave it out",
    tip: "An admin limited this app on this connector. Its limits are on the Apps tab.",
  },
  "write-not-asked": {
    reason: "the app didn't ask to change data",
    tip: 'The app\'s entry for this connector doesn\'t ask for "access": "write", so it may only read. Its developer has to add it.',
  },
  "write-not-allowed": {
    reason: "changes weren't allowed",
    tip: "The connector wasn't allowed to change data when this call was made.",
  },
  budget: {
    reason: "budget used up",
    tip: "The request had already made as many connector calls as the app's route declares it may make in one.",
  },
  disabled: {
    reason: "connector disabled",
    tip: "The connector was disabled, so every call to it is refused until it is enabled.",
  },
};

const UNKNOWN_REFUSAL = { tip: "MixOS refused the call before the connector ran it." };

/**
 * Where a missing permission is granted. Through Connect for a connector an
 * admin authorizes in the browser; in the provider's console for an API key,
 * an account's Basic credentials, or a client-credentials app registration,
 * none of which has a consent screen here.
 */
function forbiddenTip(strategy: ConnectorAuthStrategy | undefined): string {
  const base = FAILURES.forbidden.tip;
  if (strategy === "oauth2_authorization_code") return `${base} Connect again and approve every permission.`;
  if (strategy !== undefined) return `${base} Give the credential that permission in the provider's console.`;
  return `${base} Connect again and approve every permission, or give it that permission in the provider's console.`;
}

/**
 * A key of `table` itself, never one it inherits. The category is whatever
 * string a thrown error carried (`categoryOf`, src/lib/apps/telemetry.ts), so
 * `constructor` or `__proto__` must read as unknown, not as Object's own.
 */
function own<T>(table: Record<string, T>, key: string | null): T | undefined {
  return key !== null && Object.hasOwn(table, key) ? table[key] : undefined;
}

/**
 * A failure's words, for the badge and for Usage Logs. `strategy` is how the
 * connector signs in, which decides what a missing permission asks for.
 */
export function describeFailure(
  category: string | null,
  strategy?: ConnectorAuthStrategy,
): { label: string; tip: string } {
  const known = own<{ label: string; tip: string }>(FAILURES, category);
  if (!known) return UNKNOWN_FAILURE;
  return category === "forbidden" ? { label: known.label, tip: forbiddenTip(strategy) } : known;
}

/** A refusal's words, for the badge and for Usage Logs. */
export function describeRefusal(category: string | null): { label: string; tip: string } {
  const known = own(REFUSALS, category);
  return known
    ? { label: `Blocked by MixOS: ${known.reason}`, tip: known.tip }
    : { label: "Blocked by MixOS", tip: UNKNOWN_REFUSAL.tip };
}

/**
 * The badge for one method.
 *
 * `retentionDays` is how long this install keeps connector calls
 * (`connectorTelemetryRetention().days`). Null, or a number too large to be
 * one (`Infinity`, from a setting of hundreds of digits), means nothing is
 * deleted now. Not that nothing ever was: an install that kept 90 days and
 * then keeps all, or whose setting stopped parsing, has lost its older calls.
 * So with no call on record the badge says that, never "not used".
 *
 * `strategy` is how the connector signs in, for a failure's advice.
 */
export function describeLastCall(
  history: LastCallsState,
  method: string,
  retentionDays: number | null,
  strategy?: ConnectorAuthStrategy,
): LastCallBadge {
  if (history.state === "loading") {
    return { kind: "text", tone: "neutral", label: "Reading calls…", app: null, at: null, tip: null };
  }
  if (history.state === "unknown") {
    return {
      kind: "text",
      tone: "neutral",
      label: "Call history unavailable",
      app: null,
      at: null,
      tip: "The record of calls couldn't be read, so whether this was called is unknown.",
    };
  }
  const call = own(history.calls, method);
  if (!call) {
    return retentionDays === null || !Number.isFinite(retentionDays)
      ? {
          kind: "text",
          tone: "neutral",
          label: "No recorded calls",
          app: null,
          at: null,
          tip: "No call to it is on record.",
        }
      : {
          kind: "text",
          tone: "neutral",
          label: `No calls in ${retentionDays} days`,
          app: null,
          at: null,
          tip: `No app has called it in the last ${retentionDays} days, which is as far back as calls are kept.`,
        };
  }
  // The registry's name for the app, its slug for one this build doesn't carry.
  const app = call.appName ?? call.appSlug;
  if (call.outcome === "error") {
    const { label, tip } = describeFailure(call.category, strategy);
    return { kind: "text", tone: "danger", label, app, at: call.at, tip };
  }
  if (call.outcome === "refused") {
    const { label, tip } = describeRefusal(call.category);
    return { kind: "text", tone: "danger", label, app, at: call.at, tip };
  }
  return {
    kind: "called",
    tone: call.outcome === "ok" ? "success" : "neutral",
    app,
    at: call.at,
    tip: call.outcome === "ok" ? null : "How this call went wasn't recorded.",
  };
}
