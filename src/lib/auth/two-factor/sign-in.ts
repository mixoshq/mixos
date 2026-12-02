/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { cookies } from "next/headers";
import { CredentialsSignin, type User } from "next-auth";
import { renderSVG } from "uqr";
import { getBrandName } from "@/lib/branding/resolve";
import { sql } from "@/lib/db/client";
import { emitCoreEvent } from "@/lib/hooks/core-events";
import { createRateLimiter } from "@/lib/rate-limit";
import { twoFactorProvider } from "../providers";
import { twoFactorRequired, TWO_FACTOR_PROVIDER_ID } from "../settings";
import { readAuthSettings } from "../settings-store";
import { AUTHENTICATOR_APP } from "./provider";
import { claimStep, getFactor, hasFactor, saveFactor } from "./store";
import {
  TWO_FACTOR_COOKIE,
  newTicket,
  openTicket,
  sealTicket,
  ticketCookieOptions,
  type TwoFactorTicket,
} from "./ticket";

/**
 * The second step of a password sign-in. See ./ticket.ts for why there is no
 * session in between.
 *
 * Asked after a PASSWORD sign-in only: someone signing in with a provider
 * proves who they are there, with whatever second factor that provider asks
 * for.
 */

export const TWO_FACTOR_REQUIRED = "two_factor_required";
export const TWO_FACTOR_INVALID = "two_factor_invalid";
export const TWO_FACTOR_EXPIRED = "two_factor_expired";
export const TWO_FACTOR_LIMITED = "two_factor_limited";

/** The password was right; a second factor comes next. Not a failure. */
export class TwoFactorRequired extends CredentialsSignin {
  code = TWO_FACTOR_REQUIRED;
  constructor() {
    super("Second factor required");
  }
}

class TwoFactorRefused extends CredentialsSignin {
  constructor(code: string) {
    super("Second factor refused");
    this.code = code;
  }
}

export function twoFactorCode(err: unknown): string | null {
  return err instanceof CredentialsSignin && typeof err.code === "string" && err.code.startsWith("two_factor")
    ? err.code
    : null;
}

/**
 * After a right password: does this person need a second factor? When they
 * do, set the ticket and throw `TwoFactorRequired`; the sign-in card moves to
 * the code (or, for someone the policy requires it of who has none yet, to
 * setting one up). When they don't, return, and they're signed in.
 */
export async function requireSecondStep(account: { id: string; email: string; is_admin?: boolean }): Promise<void> {
  const [enrolled, settings] = await Promise.all([hasFactor(account.id), readAuthSettings()]);
  if (!enrolled && !twoFactorRequired(settings, account.is_admin === true)) return;

  let enroll: TwoFactorTicket["enroll"];
  if (!enrolled) {
    const provider = await twoFactorProvider(AUTHENTICATOR_APP);
    if (!provider) return;
    const started = await provider.enroll({ id: account.id, email: account.email }, await getBrandName());
    enroll = { method: provider.id, ...started };
  }
  (await cookies()).set(TWO_FACTOR_COOKIE, sealTicket(newTicket(account.id, enroll)), ticketCookieOptions());
  throw new TwoFactorRequired();
}

/**
 * Codes per person: five in a burst, then one every 30 seconds, whichever
 * address they come from. Six digits is a million codes; this makes guessing
 * one take months.
 */
const codeLimiter = createRateLimiter({
  scope: "user",
  name: "two-factor-code",
  maxTokens: 5,
  refillRatePerSecond: 1 / 30,
});

/** Charge one code attempt to a person; false when they've used their budget. */
export async function consumeCodeAttempt(userId: string): Promise<boolean> {
  return (await codeLimiter.consume(userId)).allowed;
}

/**
 * The `two-factor` credentials provider's `authorize()`: the ticket from the
 * password step, and a code. Returns the user, for Auth.js to mint the
 * session, only when both check out.
 */
export async function authorizeSecondFactor(raw: Partial<Record<string, unknown>>): Promise<User | null> {
  const jar = await cookies();
  const ticket = openTicket(jar.get(TWO_FACTOR_COOKIE)?.value);
  if (!ticket) throw new TwoFactorRefused(TWO_FACTOR_EXPIRED);

  if (!(await consumeCodeAttempt(ticket.userId))) throw new TwoFactorRefused(TWO_FACTOR_LIMITED);

  const code = typeof raw?.code === "string" ? raw.code : "";
  const refuse = () => {
    emitCoreEvent("user-login-failed", { method: "password", reason: "two-factor-failed" });
    return new TwoFactorRefused(TWO_FACTOR_INVALID);
  };

  if (ticket.enroll) {
    const provider = await twoFactorProvider(ticket.enroll.method);
    const step = provider ? await provider.verify(ticket.enroll.secret, code, null) : null;
    if (step === null) throw refuse();
    await saveFactor(ticket.userId, ticket.enroll.method, ticket.enroll.secret, step);
    emitCoreEvent("user-two-factor-enabled", { userId: ticket.userId, method: ticket.enroll.method });
  } else {
    const factor = await getFactor(ticket.userId);
    const provider = factor ? await twoFactorProvider(factor.method) : null;
    if (!factor?.secret || !provider) throw refuse();
    const step = await provider.verify(factor.secret, code, factor.lastUsedStep);
    if (step === null || !(await claimStep(ticket.userId, step))) throw refuse();
  }

  const [user] = await sql<{ id: string; email: string; display_name: string | null }[]>`
    select id, email, display_name from public.users where id = ${ticket.userId}::uuid
  `;
  jar.delete(TWO_FACTOR_COOKIE);
  if (!user) return null;
  return { id: user.id, email: user.email, name: user.display_name ?? user.email };
}

/** What the sign-in page shows while a ticket is open. */
export interface PendingTwoFactor {
  mode: "verify" | "enroll";
  /** Enrolment: the QR code, as SVG markup this module rendered. */
  qrSvg?: string;
  manualKey?: string;
}

export async function pendingTwoFactor(): Promise<PendingTwoFactor | null> {
  const ticket = openTicket((await cookies()).get(TWO_FACTOR_COOKIE)?.value);
  if (!ticket) return null;
  if (!ticket.enroll) return { mode: "verify" };
  return {
    mode: "enroll",
    ...(ticket.enroll.uri ? { qrSvg: renderSVG(ticket.enroll.uri, { border: 4 }) } : {}),
    ...(ticket.enroll.manualKey ? { manualKey: ticket.enroll.manualKey } : {}),
  };
}

/** Start over: drop the ticket. */
export async function abandonTwoFactor(): Promise<void> {
  (await cookies()).delete(TWO_FACTOR_COOKIE);
}

export { TWO_FACTOR_PROVIDER_ID };
