/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { identityFromProfile, signInProviders } from "./providers";

test("an OIDC profile is the ID token's sub, and its email only counts when verified", () => {
  assert.deepEqual(
    identityFromProfile("oidc", { sub: "1080", email: "Ana@Example.com", email_verified: true, name: " Ana " }),
    { subject: "1080", email: "ana@example.com", emailVerified: true, name: "Ana" },
  );
  assert.equal(identityFromProfile("oidc", { sub: "1", email: "a@b.co", email_verified: "true" }).emailVerified, false);
  assert.equal(identityFromProfile("oidc", { sub: "1", email: "a@b.co" }).emailVerified, false);
});

test("an oauth2 profile is what signInIdentity() said, re-checked", () => {
  assert.deepEqual(identityFromProfile("oauth2", { subject: 583231, email: "x@y.io", emailVerified: true, name: null }), {
    subject: "583231",
    email: "x@y.io",
    emailVerified: true,
    name: null,
  });
  // No email, no verified email.
  assert.equal(identityFromProfile("oauth2", { subject: "1", email: null, emailVerified: true }).emailVerified, false);
});

test("a profile with no subject fails, rather than Auth.js inventing one", () => {
  assert.throws(() => identityFromProfile("oidc", { email: "a@b.co", email_verified: true }));
  assert.throws(() => identityFromProfile("oauth2", { subject: "" }));
  assert.throws(() => identityFromProfile("oauth2", { subject: "x".repeat(256) }));
  assert.throws(() => identityFromProfile("oauth2", null));
});

test("password and every sign-in connector are on the sign-in-providers hook, once each", async () => {
  const providers = await signInProviders();
  assert.equal(providers[0].id, "password");
  const ids = providers.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const p of providers.slice(1)) assert.equal(p.kind, "oauth");
});
