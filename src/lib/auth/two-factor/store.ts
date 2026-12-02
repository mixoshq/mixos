/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { sql } from "@/lib/db/client";
import { decrypt, encrypt } from "@/lib/connectors/encryption";
import { platformKey } from "@/lib/env/keys";

/**
 * A person's second factor, in `user_two_factor`. The secret is encrypted with
 * USER_OAUTH_ENCRYPTION_KEY, the key for per-person secrets at rest.
 */

export interface StoredFactor {
  method: string;
  /**
   * The decrypted secret, or null when it no longer decrypts (the key was
   * rotated). A factor that can't be checked still counts as set up: the
   * person is refused rather than let through without it, and an admin
   * resets it (Admin > Users).
   */
  secret: string | null;
  lastUsedStep: number | null;
  createdAt: string;
}

export async function getFactor(userId: string): Promise<StoredFactor | null> {
  const [row] = await sql<
    { method: string; encrypted_secret: string; last_used_step: string | null; created_at: Date }[]
  >`
    select method, encrypted_secret, last_used_step, created_at
      from public.user_two_factor where user_id = ${userId}::uuid
  `;
  if (!row) return null;
  let secret: string | null = null;
  try {
    secret = decrypt(row.encrypted_secret, platformKey("userOauthEncryption"));
  } catch {
    console.warn(`[auth] a second factor for ${userId} doesn't decrypt; it needs resetting.`);
  }
  return {
    method: row.method,
    secret,
    lastUsedStep: row.last_used_step === null ? null : Number(row.last_used_step),
    createdAt: new Date(row.created_at).toISOString(),
  };
}

/** Whether the person has a second factor set up, without decrypting it. */
export async function hasFactor(userId: string): Promise<boolean> {
  const [row] = await sql<{ n: number }[]>`
    select 1 as n from public.user_two_factor where user_id = ${userId}::uuid
  `;
  return row !== undefined;
}

/**
 * Save a factor whose first code just checked out, replacing any before it.
 * `step` is that code's, so it can't be used again for the sign-in it was
 * typed into.
 */
export async function saveFactor(userId: string, method: string, secret: string, step: number): Promise<void> {
  const encrypted = encrypt(secret, platformKey("userOauthEncryption"));
  await sql`
    insert into public.user_two_factor (user_id, method, encrypted_secret, last_used_step)
    values (${userId}::uuid, ${method}, ${encrypted}, ${step})
    on conflict (user_id) do update
      set method = excluded.method,
          encrypted_secret = excluded.encrypted_secret,
          last_used_step = excluded.last_used_step,
          created_at = now()
  `;
}

/**
 * Record that a code for `step` was accepted. False when a code for that step
 * or a later one already was, which is the database settling a race between
 * two requests carrying the same code: only one of them signs in.
 */
export async function claimStep(userId: string, step: number): Promise<boolean> {
  const rows = await sql`
    update public.user_two_factor
       set last_used_step = ${step}
     where user_id = ${userId}::uuid
       and (last_used_step is null or last_used_step < ${step})
    returning 1
  `;
  return rows.length === 1;
}

export async function deleteFactor(userId: string): Promise<string | null> {
  const [row] = await sql<{ method: string }[]>`
    delete from public.user_two_factor where user_id = ${userId}::uuid returning method
  `;
  return row?.method ?? null;
}
