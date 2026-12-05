/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The Last used badge's words: grey when nothing was called (with the
 * retention, or "No recorded calls" where every call is kept), green with the app
 * on a success, red with a failure's category in words, and red, worded apart,
 * when MixOS refused the call. The latest call is the whole answer.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { describeFailure, describeLastCall, describeRefusal, type LastCallsState } from "./last-call";
import type { LastMethodCall } from "./reach";

const AT = Date.UTC(2026, 11, 1, 21, 0);

const call = (over: Partial<LastMethodCall> = {}): LastMethodCall => ({
  appSlug: "pipeline",
  appName: "Pipeline",
  outcome: "ok",
  category: null,
  at: AT,
  ...over,
});

const read = (calls: Record<string, LastMethodCall>): LastCallsState => ({ state: "read", calls });

test("a method nobody called says how far back calls are kept", () => {
  assert.deepEqual(describeLastCall(read({}), "listDeals", 90), {
    kind: "text",
    tone: "neutral",
    label: "No calls in 90 days",
    app: null,
    at: null,
    tip: "No app has called it in the last 90 days, which is as far back as calls are kept.",
  });
});

test("where every call is kept, a method with none says none is on record, not that it was never used", () => {
  // Kept forever now, but maybe not before: an install that kept 90 days, or
  // whose setting stopped parsing, has lost its older calls.
  const badge = describeLastCall(read({}), "listDeals", null);
  assert.equal(badge.kind, "text");
  assert.equal(badge.tone, "neutral");
  assert.equal(badge.kind === "text" && badge.label, "No recorded calls");
});

test("a retention too large to be a number of days reads as keeping every call", () => {
  const badge = describeLastCall(read({}), "listDeals", Infinity);
  assert.equal(badge.kind === "text" && badge.label, "No recorded calls");
  assert.doesNotMatch(badge.tip ?? "", /Infinity/);
});

test("a success reads as when, then which app", () => {
  assert.deepEqual(describeLastCall(read({ listDeals: call() }), "listDeals", 90), {
    kind: "called",
    tone: "success",
    app: "Pipeline",
    at: AT,
    tip: null,
  });
});

test("an app this build doesn't carry is named by its slug, and no app by nothing", () => {
  const gone = describeLastCall(read({ listDeals: call({ appName: null, appSlug: "old-app" }) }), "listDeals", 90);
  assert.equal(gone.app, "old-app");
  const none = describeLastCall(read({ listDeals: call({ appName: null, appSlug: null }) }), "listDeals", 90);
  assert.equal(none.app, null);
});

test("a call whose outcome wasn't recorded is neither green nor red", () => {
  const badge = describeLastCall(read({ listDeals: call({ outcome: null }) }), "listDeals", 90);
  assert.equal(badge.kind, "called");
  assert.equal(badge.tone, "neutral");
  assert.match(badge.tip ?? "", /wasn't recorded/);
});

test("a failure is red, in words, never the raw category", () => {
  const badge = describeLastCall(
    read({ listDeals: call({ outcome: "error", category: "rate_limited" }) }),
    "listDeals",
    90,
  );
  assert.deepEqual(
    { kind: badge.kind, tone: badge.tone, label: badge.kind === "text" && badge.label, app: badge.app, at: badge.at },
    { kind: "text", tone: "danger", label: "Rate limited", app: "Pipeline", at: AT },
  );
  assert.match(badge.tip ?? "", /rate limit/);
});

const CATEGORIES = [
  "unconfigured",
  "auth_failed",
  "forbidden",
  "rate_limited",
  "not_found",
  "invalid_request",
  "conflict",
  "payload_too_large",
  "timeout",
  "upstream_error",
  "network_error",
  "unexpected_response",
];

const REASONS = ["narrowed", "write-not-asked", "write-not-allowed", "budget", "disabled"];

test("every failure category has its own words, and an unknown one says it failed", () => {
  const labels = CATEGORIES.map((c) => describeFailure(c).label);
  assert.equal(new Set(labels).size, CATEGORIES.length, "no two read the same");
  for (const label of labels) assert.doesNotMatch(label, /_|^Failed$/);
  assert.equal(describeFailure("something_new").label, "Failed");
  assert.equal(describeFailure(null).label, "Failed");
});

test("Permission denied says where the permission is granted, by how the connector signs in", () => {
  assert.match(describeFailure("forbidden", "oauth2_authorization_code").tip, /Connect again and approve every permission\.$/);
  for (const strategy of ["apiKey", "basic", "oauth2_client_credentials"] as const) {
    const { tip } = describeFailure("forbidden", strategy);
    assert.match(tip, /in the provider's console\.$/);
    assert.doesNotMatch(tip, /Connect again/);
  }
  // Not knowing how it signs in, it names both.
  assert.match(describeFailure("forbidden").tip, /Connect again .* or give it that permission in the provider's console/);
  // The badge passes it through.
  const badge = describeLastCall(
    read({ listDeals: call({ outcome: "error", category: "forbidden" }) }),
    "listDeals",
    90,
    "apiKey",
  );
  assert.match(badge.tip ?? "", /provider's console/);
});

test("a name Object already has is no entry: a method, a category or a reason", () => {
  // A category is whatever string a thrown error carried.
  for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
    assert.equal(describeFailure(name).label, "Failed");
    assert.equal(describeRefusal(name).label, "Blocked by MixOS");
    const badge = describeLastCall(read({}), name, 90);
    assert.equal(badge.kind === "text" && badge.label, "No calls in 90 days");
  }
});

test("a refusal is red, and says MixOS blocked it, with why", () => {
  const badge = describeLastCall(
    read({ createDeal: call({ outcome: "refused", category: "narrowed" }) }),
    "createDeal",
    90,
  );
  assert.equal(badge.tone, "danger");
  assert.equal(badge.kind === "text" && badge.label, "Blocked by MixOS: this app's limits leave it out");
  assert.match(badge.tip ?? "", /Apps tab/);
});

test("every refusal reason has its words, and an unknown one still says MixOS blocked it", () => {
  assert.deepEqual(
    REASONS.map((r) => describeRefusal(r).label),
    [
      "Blocked by MixOS: this app's limits leave it out",
      "Blocked by MixOS: the app didn't ask to change data",
      "Blocked by MixOS: changes weren't allowed",
      "Blocked by MixOS: budget used up",
      "Blocked by MixOS: connector disabled",
    ],
  );
  assert.equal(describeRefusal("undeclared").label, "Blocked by MixOS");
  assert.equal(describeRefusal(null).label, "Blocked by MixOS");
});

test("a tip that sends the admin to a tab names one the connector dialog has", () => {
  // The dialog's tabs, as prose names them: its band counts the middle two.
  const tabs = ["Configuration", "Apps", "Methods", "Usage Logs"];
  const tips = [
    ...CATEGORIES.map((c) => describeFailure(c).tip),
    describeFailure("forbidden", "oauth2_authorization_code").tip,
    ...REASONS.map((r) => describeRefusal(r).tip),
  ];
  let named = 0;
  for (const tip of tips) {
    for (const [, tab] of tip.matchAll(/the ([A-Z][A-Za-z]*(?: [A-Z][A-Za-z]*)*) tab\b/g)) {
      named++;
      assert.ok(tabs.includes(tab), `"${tab} tab" in: ${tip}`);
    }
  }
  assert.ok(named > 0, "some tip names a tab");
});

test("while the history streams it says so, and when it can't be read it says that, not that nothing was called", () => {
  const loading = describeLastCall({ state: "loading" }, "listDeals", 90);
  assert.equal(loading.kind === "text" && loading.label, "Reading calls…");
  const unknown = describeLastCall({ state: "unknown" }, "listDeals", 90);
  assert.equal(unknown.kind === "text" && unknown.label, "Call history unavailable");
  assert.equal(unknown.tone, "neutral");
});
