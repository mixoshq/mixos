/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { cache } from "react";
import { sql } from "@/lib/db/client";
import {
  AUTH_SETTINGS_KEY,
  DEFAULT_AUTH_SETTINGS,
  parseAuthSettings,
  type AuthSettings,
  type SignInAccess,
} from "./settings";

/**
 * The authentication setting, read once per request.
 *
 * A read that fails is the default (password only, nothing required) and is
 * logged. The sign-in page then still offers a way in, and nobody is asked
 * for a second factor they'd otherwise have been asked for; the request after
 * reads it again. A database that can't be read can't check a password
 * either, so this is the same outage, not a new hole.
 */
export const readAuthSettings = cache(async (): Promise<AuthSettings> => {
  try {
    const [row] = await sql<{ value: string }[]>`
      select value from public.platform_settings where key = ${AUTH_SETTINGS_KEY}
    `;
    return parseAuthSettings(row?.value);
  } catch (err) {
    console.warn("[auth] couldn't read the authentication setting; using the default:", err);
    return DEFAULT_AUTH_SETTINGS;
  }
});

export async function saveAuthSettings(settings: AuthSettings): Promise<void> {
  await sql`
    insert into public.platform_settings (key, value)
    values (${AUTH_SETTINGS_KEY}, ${JSON.stringify(settings)})
    on conflict (key) do update set value = excluded.value, updated_at = now()
  `;
}

/** How each admin can sign in: a password they have, and the providers they linked. */
export async function adminSignInAccess(): Promise<(SignInAccess & { id: string; email: string })[]> {
  const rows = await sql<{ id: string; email: string; has_password: boolean; providers: string[] | null }[]>`
    select u.id, u.email, (u.password_hash is not null) as has_password,
           array_remove(array_agg(i.provider), null) as providers
      from public.users u
      left join public.user_identities i on i.user_id = u.id
     where u.is_admin
     group by u.id
  `;
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    hasPassword: r.has_password,
    providers: r.providers ?? [],
  }));
}

/** How one person can sign in. */
export async function userSignInAccess(userId: string): Promise<SignInAccess> {
  const [row] = await sql<{ has_password: boolean; providers: string[] | null }[]>`
    select (u.password_hash is not null) as has_password,
           array_remove(array_agg(i.provider), null) as providers
      from public.users u
      left join public.user_identities i on i.user_id = u.id
     where u.id = ${userId}::uuid
     group by u.id
  `;
  return { hasPassword: row?.has_password ?? false, providers: row?.providers ?? [] };
}

/**
 * For a session signed in with a provider, on every later request: is that
 * provider still linked to this person, and still switched on? One read.
 * Fails open on a database error, as the session check around it does: a blip
 * must not sign everyone out, and the next request asks again.
 */
export async function providerSessionStillValid(userId: string, provider: string): Promise<boolean> {
  try {
    const [row] = await sql<{ linked: boolean; settings: string | null }[]>`
      select exists(
               select 1 from public.user_identities
                where user_id = ${userId}::uuid and provider = ${provider}
             ) as linked,
             (select value from public.platform_settings where key = ${AUTH_SETTINGS_KEY}) as settings
    `;
    if (!row?.linked) return false;
    return parseAuthSettings(row.settings).methods.some((m) => m.id === provider && m.enabled);
  } catch (err) {
    console.warn("[auth] couldn't check a provider session, allowing this request:", err);
    return true;
  }
}
