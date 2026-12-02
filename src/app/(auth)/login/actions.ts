/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

"use server";

import { redirect } from "next/navigation";
import { AuthError } from "next-auth";
import { signIn } from "@/lib/auth";
import { offeredSignInOptions } from "@/lib/auth/providers";
import { TWO_FACTOR_PROVIDER_ID } from "@/lib/auth/settings";
import { isSignInRateLimited } from "@/lib/auth/sign-in-limit";
import {
  TWO_FACTOR_EXPIRED,
  TWO_FACTOR_REQUIRED,
  abandonTwoFactor,
  twoFactorCode,
} from "@/lib/auth/two-factor/sign-in";
import { twoFactorErrorMessage } from "./errors";

export interface CredentialsSignInState {
  error: string | null;
  /**
   * Counts submissions. The same error twice in a row is the same state
   * object to React, so without this the card could not tell a second
   * failure from the first and would shake only once.
   */
  attempt: number;
  /** What was typed, so a failed attempt does not also empty the field. */
  email: string;
}

/** Next.js implements a redirect from a server action as a thrown NEXT_REDIRECT. */
function isRedirect(err: unknown): boolean {
  return (
    !!err &&
    typeof err === "object" &&
    "digest" in err &&
    typeof (err as { digest?: unknown }).digest === "string" &&
    (err as { digest: string }).digest.startsWith("NEXT_REDIRECT")
  );
}

export async function signInWithCredentials(
  _prev: CredentialsSignInState,
  formData: FormData,
): Promise<CredentialsSignInState> {
  const attempt = _prev.attempt + 1;
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  if (!email || !password) {
    return { error: "Email and password are required.", attempt, email };
  }

  // The sign-in limit is charged once, inside the password check that
  // `signIn()` reaches, so this action does not charge it again
  // (src/lib/auth/sign-in-limit.ts).
  let secondStep = false;
  try {
    await signIn("credentials", {
      email,
      password,
      redirectTo: "/",
    });
    return { error: null, attempt, email };
  } catch (err) {
    if (isRedirect(err)) throw err;
    if (isSignInRateLimited(err)) {
      return {
        error: "Too many sign-in attempts. Please try again shortly.",
        attempt,
        email,
      };
    }
    // The password was right, and a second factor comes next: the page reads
    // the ticket the password step set and shows the code step.
    if (twoFactorCode(err) === TWO_FACTOR_REQUIRED) {
      secondStep = true;
    } else if (err instanceof AuthError) {
      return { error: "Invalid email or password.", attempt, email };
    } else {
      return { error: "Something went wrong. Please try again.", attempt, email };
    }
  }
  if (secondStep) redirect("/login");
  return { error: null, attempt, email };
}

export interface TwoFactorState {
  error: string | null;
  attempt: number;
}

/** The second step: the code, checked against the ticket the password step set. */
export async function signInWithTwoFactor(
  _prev: TwoFactorState,
  formData: FormData,
): Promise<TwoFactorState> {
  const attempt = _prev.attempt + 1;
  const code = String(formData.get("code") ?? "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(code)) {
    return { error: "Enter the 6-digit code from your authenticator app.", attempt };
  }
  let expired = false;
  try {
    await signIn(TWO_FACTOR_PROVIDER_ID, { code, redirectTo: "/" });
    return { error: null, attempt };
  } catch (err) {
    if (isRedirect(err)) throw err;
    const refused = twoFactorCode(err);
    if (refused === TWO_FACTOR_EXPIRED) {
      expired = true;
    } else {
      return { error: twoFactorErrorMessage(refused ?? ""), attempt };
    }
  }
  if (expired) redirect("/login?error=two-factor-expired");
  return { error: null, attempt };
}

/** Leave the code step: back to the first one. */
export async function cancelTwoFactor(): Promise<void> {
  await abandonTwoFactor();
  redirect("/login");
}

/**
 * Start signing in with a provider. Only an option the page offers right now
 * goes through: anything else, from a stale page or a hand-made request, is
 * sent back to the page.
 */
export async function signInWithProvider(providerId: string): Promise<void> {
  const offered = await offeredSignInOptions();
  if (!offered.some((o) => o.kind === "oauth" && o.id === providerId)) redirect("/login");
  await signIn(providerId, { redirectTo: "/" });
}
