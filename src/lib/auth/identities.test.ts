/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import type { SignInIdentity } from "@/lib/connectors/types";
import { linkIdentityTo, resolveProviderSignIn, type IdentityStore } from "./identities";
import { DEFAULT_AUTH_SETTINGS, type AuthSettings } from "./settings";

interface Fake {
  users: { id: string; email: string; is_admin: boolean }[];
  identities: { userId: string; provider: string; subject: string }[];
  created: string[];
}

function fakeStore(seed: Partial<Fake> = {}): { store: IdentityStore; db: Fake } {
  const db: Fake = { users: [], identities: [], created: [], ...seed };
  const store: IdentityStore = {
    async userForIdentity(provider, subject) {
      return db.identities.find((i) => i.provider === provider && i.subject === subject)?.userId ?? null;
    },
    async userByEmail(email) {
      return db.users.find((u) => u.email === email) ?? null;
    },
    async hasProviderLinked(userId, provider) {
      return db.identities.some((i) => i.userId === userId && i.provider === provider);
    },
    async link(userId, provider, identity) {
      if (db.identities.some((i) => i.provider === provider && i.subject === identity.subject)) return "taken";
      db.identities.push({ userId, provider, subject: identity.subject });
      return "linked";
    },
    async touch() {},
    async provision(identity, provider) {
      if (db.users.some((u) => u.email === identity.email)) return null;
      const id = `new-${db.users.length}`;
      db.users.push({ id, email: identity.email, is_admin: false });
      db.identities.push({ userId: id, provider, subject: identity.subject });
      db.created.push(id);
      return id;
    },
  };
  return { store, db };
}

const id = (over: Partial<SignInIdentity> = {}): SignInIdentity => ({
  subject: "gh-1",
  email: "ana@acme.com",
  emailVerified: true,
  name: "Ana",
  ...over,
});

const mode = (m: AuthSettings["newAccounts"]): AuthSettings => ({ ...DEFAULT_AUTH_SETTINGS, newAccounts: m });
const ANYONE = mode({ mode: "anyone", domains: [] });
const allEmails = () => true;

test("a linked identity signs in as its person, whatever the email says now", async () => {
  const { store } = fakeStore({
    users: [{ id: "u1", email: "ana@acme.com", is_admin: true }],
    identities: [{ userId: "u1", provider: "github", subject: "gh-1" }],
  });
  const result = await resolveProviderSignIn("github", id({ email: "other@x.com", emailVerified: false }), DEFAULT_AUTH_SETTINGS, allEmails, store);
  assert.deepEqual(result, { ok: true, userId: "u1", isNewUser: false });
});

test("a verified email reaches an existing person's account and links it", async () => {
  const { store, db } = fakeStore({ users: [{ id: "u1", email: "ana@acme.com", is_admin: false }] });
  const result = await resolveProviderSignIn("github", id(), DEFAULT_AUTH_SETTINGS, allEmails, store);
  assert.deepEqual(result, { ok: true, userId: "u1", isNewUser: false });
  assert.deepEqual(db.identities, [{ userId: "u1", provider: "github", subject: "gh-1" }]);
});

test("an unverified email reaches nothing and creates nothing", async () => {
  const { store, db } = fakeStore({ users: [{ id: "u1", email: "ana@acme.com", is_admin: false }] });
  const result = await resolveProviderSignIn("github", id({ emailVerified: false }), ANYONE, allEmails, store);
  assert.deepEqual(result, { ok: false, reason: "email-not-verified" });
  assert.equal(db.identities.length, 0);
  assert.equal(db.created.length, 0);
});

test("an admin's account is never reached by email", async () => {
  const { store, db } = fakeStore({ users: [{ id: "a1", email: "ana@acme.com", is_admin: true }] });
  const result = await resolveProviderSignIn("github", id(), ANYONE, allEmails, store);
  assert.deepEqual(result, { ok: false, reason: "no-account" });
  assert.equal(db.identities.length, 0);
});

test("a person who linked another account at this provider keeps that one", async () => {
  const { store } = fakeStore({
    users: [{ id: "u1", email: "ana@acme.com", is_admin: false }],
    identities: [{ userId: "u1", provider: "github", subject: "gh-other" }],
  });
  const result = await resolveProviderSignIn("github", id(), ANYONE, allEmails, store);
  assert.deepEqual(result, { ok: false, reason: "identity-in-use" });
});

test("no account: refused, created, or created only for listed domains", async () => {
  const existing = await resolveProviderSignIn("github", id(), DEFAULT_AUTH_SETTINGS, allEmails, fakeStore().store);
  assert.deepEqual(existing, { ok: false, reason: "no-account" });

  const { store, db } = fakeStore();
  const anyone = await resolveProviderSignIn("github", id(), ANYONE, allEmails, store);
  assert.deepEqual(anyone, { ok: true, userId: "new-0", isNewUser: true });
  assert.deepEqual(db.users, [{ id: "new-0", email: "ana@acme.com", is_admin: false }]);

  const domains = mode({ mode: "domains", domains: ["acme.com"] });
  assert.equal((await resolveProviderSignIn("github", id(), domains, allEmails, fakeStore().store)).ok, true);
  assert.deepEqual(
    await resolveProviderSignIn("github", id({ email: "eve@evil.io" }), domains, allEmails, fakeStore().store),
    { ok: false, reason: "not-allowed" },
  );
});

test("ALLOWED_EMAIL_DOMAINS still applies to a new account", async () => {
  const result = await resolveProviderSignIn("github", id(), ANYONE, () => false, fakeStore().store);
  assert.deepEqual(result, { ok: false, reason: "not-allowed" });
});

test("linking: one person per provider account, one provider account per person", async () => {
  const { store } = fakeStore({
    users: [
      { id: "u1", email: "ana@acme.com", is_admin: false },
      { id: "u2", email: "bo@acme.com", is_admin: true },
    ],
    identities: [{ userId: "u1", provider: "github", subject: "gh-1" }],
  });
  assert.deepEqual(await linkIdentityTo("u1", "github", id(), store), { ok: true }, "already theirs");
  assert.deepEqual(await linkIdentityTo("u2", "github", id(), store), { ok: false, reason: "identity-in-use" });
  assert.deepEqual(await linkIdentityTo("u1", "github", id({ subject: "gh-2" }), store), {
    ok: false,
    reason: "already-linked",
  });
  assert.deepEqual(await linkIdentityTo("u2", "github", id({ subject: "gh-2" }), store), { ok: true });
});
