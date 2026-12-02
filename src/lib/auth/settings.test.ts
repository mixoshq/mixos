/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_AUTH_SETTINGS,
  effectiveMethods,
  newAccountAllowed,
  orderedOptions,
  parseAuthSettings,
  parseDomainList,
  signInChangeProblem,
  twoFactorRequired,
  validateAuthSettings,
  type AuthSettings,
} from "./settings";

const quiet = <T>(fn: () => T): T => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    return fn();
  } finally {
    console.warn = warn;
  }
};

function settings(methods: [string, boolean][], extra: Partial<AuthSettings> = {}): AuthSettings {
  return {
    ...DEFAULT_AUTH_SETTINGS,
    methods: methods.map(([id, enabled]) => ({ id, enabled })),
    ...extra,
  };
}

test("nothing stored, or something unreadable, is password only", () => {
  assert.deepEqual(parseAuthSettings(null), DEFAULT_AUTH_SETTINGS);
  assert.deepEqual(quiet(() => parseAuthSettings("not json")), DEFAULT_AUTH_SETTINGS);
  assert.deepEqual(quiet(() => parseAuthSettings('{"methods":"x"}')), DEFAULT_AUTH_SETTINGS);
});

test("a stored value round-trips, without duplicates", () => {
  const value = settings([["github", true], ["password", true], ["github", false]]);
  const parsed = parseAuthSettings(JSON.stringify(value));
  assert.deepEqual(parsed.methods, [
    { id: "github", enabled: true },
    { id: "password", enabled: true },
  ]);
});

test("the domains mode needs a domain", () => {
  const result = validateAuthSettings(
    settings([["password", true]], { newAccounts: { mode: "domains", domains: [] } }),
  );
  assert.equal(result.ok, false);
  assert.equal(validateAuthSettings({ nope: true }).ok, false);
  assert.equal(
    validateAuthSettings(settings([["password", true]], { newAccounts: { mode: "domains", domains: ["acme.com"] } })).ok,
    true,
  );
});

test("a typed domain list keeps the domains and names the rest", () => {
  assert.deepEqual(parseDomainList("acme.com, @Example.org  acme.com,,not a domain, x"), {
    domains: ["acme.com", "example.org"],
    invalid: ["not", "a", "domain", "x"],
  });
  assert.deepEqual(parseDomainList(""), { domains: [], invalid: [] });
});

test("options keep the admin's order; a new provider comes last, switched off", () => {
  const saved = settings([["google", true], ["password", true], ["gone", true]]);
  assert.deepEqual(orderedOptions(saved, ["github", "google"]), [
    { id: "google", enabled: true },
    { id: "password", enabled: true },
    { id: "github", enabled: false },
  ]);
  assert.deepEqual(orderedOptions(DEFAULT_AUTH_SETTINGS, []), [{ id: "password", enabled: true }]);
});

test("the sign-in page offers what's on and working, and never nothing", () => {
  const saved = settings([["google", true], ["password", false], ["github", true]]);
  assert.deepEqual(effectiveMethods(saved, new Set(["github", "google"])), ["google", "github"]);
  assert.deepEqual(effectiveMethods(saved, new Set(["github"])), ["github"]);
  assert.deepEqual(effectiveMethods(saved, new Set()), ["password"], "every provider broke: password comes back");
});

test("turning everything off is refused", () => {
  const next = settings([["password", false], ["github", false]]);
  assert.match(
    signInChangeProblem(next, new Set(["github"]), [{ hasPassword: true, providers: [] }])!,
    /At least one/,
  );
  const unusable = settings([["password", false], ["github", true]]);
  assert.match(
    signInChangeProblem(unusable, new Set(), [{ hasPassword: true, providers: ["github"] }])!,
    /At least one/,
    "a provider that isn't set up doesn't count",
  );
});

test("turning password off is refused until an admin has linked what's left on", () => {
  const next = settings([["password", false], ["github", true]]);
  const usable = new Set(["github"]);
  assert.match(
    signInChangeProblem(next, usable, [
      { hasPassword: true, providers: [] },
      { hasPassword: true, providers: ["google"] },
    ])!,
    /No administrator could sign in/,
  );
  assert.equal(
    signInChangeProblem(next, usable, [
      { hasPassword: true, providers: [] },
      { hasPassword: false, providers: ["github"] },
    ]),
    null,
  );
});

test("an admin with no password can't keep password sign-in as their only way in", () => {
  const next = settings([["password", true], ["github", false]]);
  assert.match(
    signInChangeProblem(next, new Set(["github"]), [{ hasPassword: false, providers: ["github"] }])!,
    /No administrator/,
  );
});

test("new accounts follow the setting", () => {
  const mode = (m: AuthSettings["newAccounts"]) => settings([["password", true]], { newAccounts: m });
  assert.equal(newAccountAllowed(mode({ mode: "existing", domains: [] }), "a@acme.com"), false);
  assert.equal(newAccountAllowed(mode({ mode: "anyone", domains: [] }), "a@acme.com"), true);
  const domains = mode({ mode: "domains", domains: ["acme.com"] });
  assert.equal(newAccountAllowed(domains, "a@ACME.com"), true);
  assert.equal(newAccountAllowed(domains, "a@sub.acme.com"), false);
  assert.equal(newAccountAllowed(domains, "a@acme.com.evil.io"), false);
  assert.equal(newAccountAllowed(domains, "nobody"), false);
});

test("a second factor is required by role", () => {
  const both = settings([["password", true]], { twoFactor: { requireForUsers: false, requireForAdmins: true } });
  assert.equal(twoFactorRequired(both, true), true);
  assert.equal(twoFactorRequired(both, false), false);
  assert.equal(twoFactorRequired(DEFAULT_AUTH_SETTINGS, true), false);
});
