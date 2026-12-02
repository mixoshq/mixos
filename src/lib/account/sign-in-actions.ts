/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

"use server";

/**
 * Account > Sign-in methods: a person's own providers and second factor.
 *
 * Every action acts on the session's user and nobody else; an admin's resets
 * are in src/lib/admin/user-actions.ts, behind requireAdmin.
 */

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { renderSVG } from "uqr";
import { signIn } from "@/lib/auth";
import { getUserById } from "@/lib/apps/access";
import { getBrandName } from "@/lib/branding/resolve";
import {
  LINK_INTENT_COOKIE,
  LINK_INTENT_MAX_AGE_SECONDS,
  sealLinkIntent,
  unlinkIdentity,
} from "@/lib/auth/identities";
import { offeredSignInOptions, twoFactorProvider } from "@/lib/auth/providers";
import { recheckOwnPassword, RECHECK_LIMITED_MESSAGE } from "@/lib/auth/recheck-limit";
import { requireServerSession } from "@/lib/auth/session";
import { canSignInWith, twoFactorRequired } from "@/lib/auth/settings";
import { readAuthSettings, userSignInAccess } from "@/lib/auth/settings-store";
import { AUTHENTICATOR_APP } from "@/lib/auth/two-factor/provider";
import { consumeCodeAttempt } from "@/lib/auth/two-factor/sign-in";
import { deleteFactor, getFactor, saveFactor } from "@/lib/auth/two-factor/store";
import { newTicket, openTicket, sealTicket, ticketCookieOptions } from "@/lib/auth/two-factor/ticket";
import { emitCoreEvent } from "@/lib/hooks/core-events";
import { safeErrorMessage } from "@/lib/safe-error";

export type SignInMethodResult = { ok: true; message: string } | { ok: false; error: string };

/**
 * Link a provider: mark the round trip as a link for this person (a sealed,
 * 10-minute cookie, ./identities.ts), then send them to the provider. The
 * sign-in callback links what comes back to them and returns them here.
 */
export async function linkProvider(provider: string): Promise<void> {
  const session = await requireServerSession();
  const offered = await offeredSignInOptions();
  if (!offered.some((o) => o.kind === "oauth" && o.id === provider)) redirect("/account?link=unavailable");
  (await cookies()).set(LINK_INTENT_COOKIE, sealLinkIntent(session.user.id, provider), {
    ...ticketCookieOptions(LINK_INTENT_MAX_AGE_SECONDS),
  });
  await signIn(provider, { redirectTo: "/account" });
}

/**
 * Unlink a provider. Refused when it would leave the person no way to sign in
 * with what this install offers. A session signed in with it ends on its next
 * request (src/lib/auth/config.ts), which may be this one.
 */
export async function unlinkProvider(provider: string): Promise<SignInMethodResult> {
  try {
    const session = await requireServerSession();
    const [access, offered] = await Promise.all([userSignInAccess(session.user.id), offeredSignInOptions()]);
    const remaining = { ...access, providers: access.providers.filter((p) => p !== provider) };
    if (!canSignInWith(remaining, offered.map((o) => o.id))) {
      return {
        ok: false,
        error: "That's your only way to sign in. Link another provider or set a password first.",
      };
    }
    if (!(await unlinkIdentity(session.user.id, provider))) {
      return { ok: false, error: "That provider isn't linked." };
    }
    emitCoreEvent("user-identity-unlinked", { userId: session.user.id, provider, by: "self" });
    revalidatePath("/account");
    const label = offered.find((o) => o.id === provider)?.label ?? "Provider";
    return { ok: true, message: `${label} unlinked.` };
  } catch (err) {
    return { ok: false, error: safeErrorMessage(err, "Couldn't unlink it. Try again.") };
  }
}

// ── Two-factor ──────────────────────────────────────────────────────────────

const SETUP_COOKIE = "mixos_two_factor_setup";

export type TwoFactorSetupStart =
  | { ok: true; qrSvg: string | null; manualKey: string | null }
  | { ok: false; error: string };

/** Start setting up an authenticator app: a new secret, held in a sealed cookie until a code confirms it. */
export async function startTwoFactorSetup(): Promise<TwoFactorSetupStart> {
  try {
    const session = await requireServerSession();
    const user = await getUserById(session.user.id);
    if (!user?.password_hash) {
      return { ok: false, error: "Two-factor authentication protects password sign-in. Set a password first." };
    }
    const provider = await twoFactorProvider(AUTHENTICATOR_APP);
    if (!provider) return { ok: false, error: "No second factor is available." };
    const started = await provider.enroll({ id: user.id, email: user.email }, await getBrandName());
    (await cookies()).set(
      SETUP_COOKIE,
      sealTicket(newTicket(user.id, { method: provider.id, ...started })),
      ticketCookieOptions(),
    );
    return {
      ok: true,
      qrSvg: started.uri ? renderSVG(started.uri, { border: 4 }) : null,
      manualKey: started.manualKey ?? null,
    };
  } catch (err) {
    return { ok: false, error: safeErrorMessage(err, "Couldn't start setting it up. Try again.") };
  }
}

/**
 * Turn it on: a code from the app proves it's set up, and the current
 * password proves it's the account's owner and not someone holding a
 * signed-in browser, who could otherwise lock the owner out.
 */
export async function confirmTwoFactorSetup(code: string, password: string): Promise<SignInMethodResult> {
  try {
    const session = await requireServerSession();
    const jar = await cookies();
    const ticket = openTicket(jar.get(SETUP_COOKIE)?.value);
    if (!ticket?.enroll || ticket.userId !== session.user.id) {
      return { ok: false, error: "That took too long. Start again." };
    }
    const user = await getUserById(session.user.id);
    if (!user?.password_hash) return { ok: false, error: "Set a password first." };
    const recheck = await recheckOwnPassword(user.id, password, user.password_hash);
    if (recheck === "limited") return { ok: false, error: RECHECK_LIMITED_MESSAGE };
    if (recheck === "wrong") return { ok: false, error: "Your password is incorrect." };
    if (!(await consumeCodeAttempt(user.id))) return { ok: false, error: "Too many codes tried. Wait a minute." };

    const provider = await twoFactorProvider(ticket.enroll.method);
    const step = provider ? await provider.verify(ticket.enroll.secret, code, null) : null;
    if (step === null) return { ok: false, error: "That code didn't work. Check the app and try again." };

    await saveFactor(user.id, ticket.enroll.method, ticket.enroll.secret, step);
    jar.delete(SETUP_COOKIE);
    emitCoreEvent("user-two-factor-enabled", { userId: user.id, method: ticket.enroll.method });
    revalidatePath("/account");
    return { ok: true, message: "Two-factor authentication is on." };
  } catch (err) {
    return { ok: false, error: safeErrorMessage(err, "Couldn't turn it on. Try again.") };
  }
}

/** Turn it off, with a current code. Refused while an admin requires it of this person. */
export async function removeTwoFactor(code: string): Promise<SignInMethodResult> {
  try {
    const session = await requireServerSession();
    const [settings, factor] = await Promise.all([readAuthSettings(), getFactor(session.user.id)]);
    if (!factor) return { ok: false, error: "Two-factor authentication isn't on." };
    if (twoFactorRequired(settings, session.user.isAdmin)) {
      return { ok: false, error: "An administrator requires it for your account, so it can't be turned off." };
    }
    if (!(await consumeCodeAttempt(session.user.id))) return { ok: false, error: "Too many codes tried. Wait a minute." };
    const provider = await twoFactorProvider(factor.method);
    const step = factor.secret && provider ? await provider.verify(factor.secret, code, factor.lastUsedStep) : null;
    if (step === null) return { ok: false, error: "That code didn't work." };

    await deleteFactor(session.user.id);
    emitCoreEvent("user-two-factor-disabled", { userId: session.user.id, method: factor.method, by: "self" });
    revalidatePath("/account");
    return { ok: true, message: "Two-factor authentication is off." };
  } catch (err) {
    return { ok: false, error: safeErrorMessage(err, "Couldn't turn it off. Try again.") };
  }
}
