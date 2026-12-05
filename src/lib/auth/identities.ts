/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { sql } from "@/lib/db/client";
import { decrypt, encrypt } from "@/lib/connectors/encryption";
import { platformKey } from "@/lib/env/keys";
import type { SignInIdentity } from "@/lib/connectors/types";
import type { SignInFailureReason } from "@/lib/hooks/types";
import { emailDomain, newAccountAllowed, type AuthSettings } from "./settings";

/**
 * Who a provider sign-in is, in MixOS terms.
 *
 * An identity is `(provider, subject)`: the connector's name and the
 * provider's stable id for the account. Never an email: an email is how the
 * first sign-in FINDS a person's existing account, once, and after that the
 * identity row is the link, whatever the provider's email becomes.
 *
 * WHICH ACCOUNT A FIRST SIGN-IN REACHES (`resolveProviderSignIn`):
 *
 *   1. The account linked to this identity, if one is.
 *   2. Otherwise, an account whose email is the one the provider says it
 *      VERIFIED, unless that account is an admin's. An unverified email is a
 *      claim, and matches nothing. An admin account is reached only through a
 *      provider the admin linked while signed in (Account > Sign-in methods):
 *      an email takeover at a provider would be worth most against an admin,
 *      and linking keeps "which admins can sign in this way" an exact answer
 *      for the lockout rule (./settings.ts).
 *   3. Otherwise, a new account, when Admin > Configuration allows one for
 *      this email (and ALLOWED_EMAIL_DOMAINS does), never an admin's and with
 *      no password.
 *   4. Otherwise, refused.
 *
 * A row written in 2 or 3 makes later sign-ins case 1.
 */

export type ResolvedSignIn =
  | { ok: true; userId: string; isNewUser: boolean }
  | { ok: false; reason: SignInFailureReason };

interface UserRow {
  id: string;
  is_admin: boolean;
}

/** What `resolveProviderSignIn` reads and writes. Swappable for tests. */
export interface IdentityStore {
  userForIdentity(provider: string, subject: string): Promise<string | null>;
  userByEmail(email: string): Promise<UserRow | null>;
  hasProviderLinked(userId: string, provider: string): Promise<boolean>;
  link(userId: string, provider: string, identity: SignInIdentity): Promise<"linked" | "taken">;
  touch(provider: string, subject: string, email: string | null): Promise<void>;
  /** Create the account and its identity together; null when the email was taken meanwhile. */
  provision(identity: SignInIdentity & { email: string }, provider: string, displayName: string): Promise<string | null>;
}

export async function resolveProviderSignIn(
  provider: string,
  identity: SignInIdentity,
  settings: AuthSettings,
  envAllowsEmail: (email: string) => boolean,
  store: IdentityStore = DATABASE_STORE,
): Promise<ResolvedSignIn> {
  const known = await store.userForIdentity(provider, identity.subject);
  if (known) {
    await store.touch(provider, identity.subject, identity.email);
    return { ok: true, userId: known, isNewUser: false };
  }

  if (!identity.email || !identity.emailVerified) return { ok: false, reason: "email-not-verified" };
  const email = identity.email;

  const existing = await store.userByEmail(email);
  if (existing) {
    // An admin links; nobody reaches an admin account by email. A person who
    // already linked a different account at this provider keeps that one.
    if (existing.is_admin) return { ok: false, reason: "no-account" };
    if (await store.hasProviderLinked(existing.id, provider)) return { ok: false, reason: "identity-in-use" };
    const linked = await store.link(existing.id, provider, identity);
    if (linked === "taken") return { ok: false, reason: "identity-in-use" };
    return { ok: true, userId: existing.id, isNewUser: false };
  }

  if (!newAccountAllowed(settings, email)) {
    return { ok: false, reason: settings.newAccounts.mode === "domains" ? "not-allowed" : "no-account" };
  }
  if (!envAllowsEmail(email)) return { ok: false, reason: "not-allowed" };

  const displayName = identity.name ?? email.split("@")[0] ?? email;
  const created = await store.provision({ ...identity, email }, provider, displayName);
  if (!created) return { ok: false, reason: "no-account" };
  return { ok: true, userId: created, isNewUser: true };
}

/** Link a provider account to a signed-in person (Account > Sign-in methods). */
export async function linkIdentityTo(
  userId: string,
  provider: string,
  identity: SignInIdentity,
  store: IdentityStore = DATABASE_STORE,
): Promise<{ ok: true } | { ok: false; reason: "identity-in-use" | "already-linked" }> {
  const owner = await store.userForIdentity(provider, identity.subject);
  if (owner === userId) return { ok: true };
  if (owner) return { ok: false, reason: "identity-in-use" };
  if (await store.hasProviderLinked(userId, provider)) return { ok: false, reason: "already-linked" };
  const linked = await store.link(userId, provider, identity);
  return linked === "linked" ? { ok: true } : { ok: false, reason: "identity-in-use" };
}

const DATABASE_STORE: IdentityStore = {
  async userForIdentity(provider, subject) {
    const [row] = await sql<{ user_id: string }[]>`
      select user_id from public.user_identities where provider = ${provider} and subject = ${subject}
    `;
    return row?.user_id ?? null;
  },
  async userByEmail(email) {
    const [row] = await sql<UserRow[]>`
      select id, is_admin from public.users where email = ${email.trim().toLowerCase()}
    `;
    return row ?? null;
  },
  async hasProviderLinked(userId, provider) {
    const [row] = await sql`
      select 1 from public.user_identities where user_id = ${userId}::uuid and provider = ${provider}
    `;
    return row !== undefined;
  },
  async link(userId, provider, identity) {
    const rows = await sql`
      insert into public.user_identities (user_id, provider, subject, email, last_login_at)
      values (${userId}::uuid, ${provider}, ${identity.subject}, ${identity.email}, now())
      on conflict do nothing
      returning 1
    `;
    return rows.length === 1 ? "linked" : "taken";
  },
  async touch(provider, subject, email) {
    await sql`
      update public.user_identities
         set last_login_at = now(), email = coalesce(${email}, email)
       where provider = ${provider} and subject = ${subject}
    `;
  },
  async provision(identity, provider, displayName) {
    try {
      return await sql.begin(async (tx) => {
        const [user] = await tx<{ id: string }[]>`
          insert into public.users (email, display_name, is_admin, password_hash)
          values (${identity.email}, ${displayName}, false, null)
          returning id
        `;
        await tx`
          insert into public.user_identities (user_id, provider, subject, email, last_login_at)
          values (${user.id}::uuid, ${provider}, ${identity.subject}, ${identity.email}, now())
        `;
        return user.id;
      });
    } catch (err) {
      // A unique violation: the email or the identity was taken between the
      // read and this insert. Never merged; the next sign-in finds it.
      if ((err as { code?: string }).code === "23505") return null;
      throw err;
    }
  },
};

// ── The people's view ───────────────────────────────────────────────────────

export interface LinkedIdentity {
  provider: string;
  email: string | null;
  createdAt: string;
  lastLoginAt: string | null;
}

export async function identitiesOf(userId: string): Promise<LinkedIdentity[]> {
  const rows = await sql<
    { provider: string; email: string | null; created_at: Date; last_login_at: Date | null }[]
  >`
    select provider, email, created_at, last_login_at
      from public.user_identities where user_id = ${userId}::uuid
     order by created_at
  `;
  return rows.map((r) => ({
    provider: r.provider,
    email: r.email,
    createdAt: new Date(r.created_at).toISOString(),
    lastLoginAt: r.last_login_at ? new Date(r.last_login_at).toISOString() : null,
  }));
}

export async function unlinkIdentity(userId: string, provider: string): Promise<boolean> {
  const rows = await sql`
    delete from public.user_identities where user_id = ${userId}::uuid and provider = ${provider} returning 1
  `;
  return rows.length > 0;
}

/** Whether `userId` still has `provider` linked, for a session minted through it. */
export async function stillLinked(userId: string, provider: string): Promise<boolean> {
  const [row] = await sql`
    select 1 from public.user_identities where user_id = ${userId}::uuid and provider = ${provider}
  `;
  return row !== undefined;
}

// ── Link intent ─────────────────────────────────────────────────────────────

/**
 * "The signed-in person asked to link this provider", carried across the
 * provider round trip in a sealed, HttpOnly, 10-minute cookie.
 *
 * Minted only by the Account page's server action, for the session that
 * posted it; honoured only by the sign-in callback for the same provider and
 * the same signed-in person. A sign-in that arrives with one links the
 * provider account to that person instead of signing anyone in.
 */
export const LINK_INTENT_COOKIE = "mixos_link_intent";
const LINK_INTENT_TTL_MS = 10 * 60 * 1000;

export interface LinkIntent {
  userId: string;
  provider: string;
  exp: number;
}

export function sealLinkIntent(userId: string, provider: string, now = Date.now()): string {
  const intent: LinkIntent = { userId, provider, exp: now + LINK_INTENT_TTL_MS };
  return encrypt(JSON.stringify(intent), platformKey("connectorEncryption"));
}

export function openLinkIntent(sealed: string | undefined, now = Date.now()): LinkIntent | null {
  if (!sealed) return null;
  try {
    const intent = JSON.parse(decrypt(sealed, platformKey("connectorEncryption"))) as LinkIntent;
    if (typeof intent.userId !== "string" || typeof intent.provider !== "string") return null;
    if (!Number.isFinite(intent.exp) || intent.exp < now) return null;
    return intent;
  } catch {
    return null;
  }
}

export const LINK_INTENT_MAX_AGE_SECONDS = LINK_INTENT_TTL_MS / 1000;

/** For messages: the domain part of an email, never the address. */
export { emailDomain };
