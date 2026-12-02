/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { decrypt, encrypt } from "@/lib/connectors/encryption";
import { platformKey } from "@/lib/env/keys";
import { getAppOrigin } from "@/lib/env/origin";

/**
 * The proof that a password was right, carried between the two steps of a
 * sign-in that needs a second factor.
 *
 * NO SESSION EXISTS UNTIL THE SECOND STEP. After a correct password the
 * credentials provider seals one of these into an HttpOnly cookie and
 * refuses; the `two-factor` provider opens it, checks the code, and only then
 * returns the user for Auth.js to mint a session. So nothing that reads a
 * session ever sees someone who has only half signed in.
 *
 * Sealed with AES-256-GCM, like the OAuth flow state
 * (src/lib/connectors/oauth.ts): opaque, and any change to it fails to open.
 * Ten minutes, as long as finding a phone and an app takes.
 */

export const TWO_FACTOR_COOKIE = "mixos_two_factor";
export const TWO_FACTOR_TTL_MS = 10 * 60 * 1000;

export interface TwoFactorTicket {
  userId: string;
  /** Epoch millis. */
  exp: number;
  /**
   * Set when the person must set up a second factor before signing in (the
   * policy requires one and they have none): the method and the new secret
   * they're scanning. Saved to their account only when a code from it checks
   * out.
   */
  enroll?: { method: string; secret: string; uri?: string; manualKey?: string };
}

export function newTicket(
  userId: string,
  enroll?: TwoFactorTicket["enroll"],
  now = Date.now(),
): TwoFactorTicket {
  return { userId, exp: now + TWO_FACTOR_TTL_MS, ...(enroll ? { enroll } : {}) };
}

export function sealTicket(ticket: TwoFactorTicket): string {
  return encrypt(JSON.stringify(ticket), platformKey("connectorEncryption"));
}

/** The ticket, or null when it's missing, tampered with, or expired. */
export function openTicket(sealed: string | undefined, now = Date.now()): TwoFactorTicket | null {
  if (!sealed) return null;
  try {
    const t = JSON.parse(decrypt(sealed, platformKey("connectorEncryption"))) as TwoFactorTicket;
    if (typeof t.userId !== "string" || !Number.isFinite(t.exp) || t.exp < now) return null;
    if (t.enroll !== undefined) {
      if (typeof t.enroll.method !== "string" || typeof t.enroll.secret !== "string") return null;
    }
    return t;
  } catch {
    return null;
  }
}

/** `Secure` whenever the install is served over https, as Auth.js decides its own. */
export function ticketCookieOptions(maxAgeSeconds = TWO_FACTOR_TTL_MS / 1000) {
  let secure = process.env.NODE_ENV === "production";
  try {
    secure = getAppOrigin().startsWith("https://");
  } catch {
    // No configured origin: the environment's guess stands.
  }
  return { httpOnly: true, sameSite: "lax" as const, path: "/", maxAge: maxAgeSeconds, secure };
}
