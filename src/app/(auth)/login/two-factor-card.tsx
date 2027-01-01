/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

"use client";

import { useActionState, useState } from "react";
import { cn } from "@/lib/utils";
import LegalLinks from "@/components/legal/legal-links";
import LoginLockup from "@/components/login-lockup";
import type { BrandLogo } from "@/lib/branding/types";
import type { PendingTwoFactor } from "@/lib/auth/two-factor/sign-in";
import { cancelTwoFactor, signInWithTwoFactor, type TwoFactorState } from "./actions";

const INITIAL: TwoFactorState = { error: null, attempt: 0 };

/**
 * The second step of a password sign-in: a code from an authenticator app.
 * For someone an admin requires a second factor of who has none yet, first a
 * QR code to scan (or a key to type), then the code it shows, which both
 * proves the app is set up and signs them in.
 *
 * Same frame, fade and shake as the sign-in card, so the step reads as the
 * same card moving on rather than a new page.
 */
export default function TwoFactorCard({
  logo,
  name,
  pending,
  legalLinks = false,
}: {
  logo: BrandLogo | null;
  name: string;
  pending: PendingTwoFactor;
  /** Link to the Privacy Policy and Terms of Service: they're published. */
  legalLinks?: boolean;
}) {
  const [state, formAction, submitting] = useActionState(signInWithTwoFactor, INITIAL);
  const [seenAttempt, setSeenAttempt] = useState(state.attempt);
  const [shaking, setShaking] = useState(false);
  if (state.attempt !== seenAttempt) {
    setSeenAttempt(state.attempt);
    if (state.error) setShaking(true);
  }
  const faded = submitting ? "opacity-0" : "opacity-100";
  const enrolling = pending.mode === "enroll";

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-brand px-4 py-12">
      <div
        className={cn("relative w-full max-w-sm p-8 text-center", shaking && "login-shake")}
        onAnimationEnd={() => setShaking(false)}
      >
        <div
          aria-hidden
          className={cn(
            "absolute inset-0 rounded-lg border border-white/10 bg-white/5 shadow-lg backdrop-blur transition-opacity duration-300",
            faded,
          )}
        />
        <div className="relative">
          <LoginLockup logo={logo} name={name} nameShown={!submitting} />
          <div className={cn("mt-8 space-y-4 text-left transition-opacity duration-300", faded)}>
            <div>
              <h1 className="text-base font-semibold text-white">
                {enrolling ? "Set up two-factor authentication" : "Two-factor authentication"}
              </h1>
              <p className="mt-1 text-sm text-white/70">
                {enrolling
                  ? "Signing in here needs a second step. Scan this code with an authenticator app, then enter the 6-digit code it shows."
                  : "Enter the 6-digit code from your authenticator app."}
              </p>
            </div>

            {enrolling && pending.qrSvg && (
              <div
                className="mx-auto w-44 overflow-hidden rounded-md"
                role="img"
                aria-label="QR code to scan with an authenticator app"
                // Rendered on the server by uqr from the setup link, white quiet
                // zone included so it scans in a dark theme: paths and
                // rects only, nothing from anyone's input but the link itself.
                dangerouslySetInnerHTML={{ __html: pending.qrSvg }}
              />
            )}
            {enrolling && pending.manualKey && (
              <p className="text-center text-xs text-white/60">
                Can&apos;t scan it? Enter this key:
                <span className="mt-1 block select-all font-mono text-sm tracking-wider text-white">
                  {pending.manualKey}
                </span>
              </p>
            )}

            <form action={formAction} className="space-y-4">
              <div>
                <label
                  htmlFor="code"
                  className="mb-1 block text-xs font-medium uppercase tracking-wider text-white/60"
                >
                  Code
                </label>
                <input
                  id="code"
                  name="code"
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9 ]*"
                  autoComplete="one-time-code"
                  maxLength={7}
                  required
                  autoFocus
                  className="w-full rounded-md border border-white/20 bg-white/10 px-3 py-2 text-center font-mono text-lg tracking-[0.4em] text-white placeholder:text-white/30 focus:border-white/40 focus:outline-none"
                  placeholder="000000"
                />
              </div>
              {state.error && (
                <p
                  role="alert"
                  className="rounded-md border border-destructive/60 px-3 py-2 text-sm text-brand-foreground"
                >
                  {state.error}
                </p>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-foreground px-4 py-2.5 text-sm font-medium text-brand shadow-sm transition-colors hover:bg-brand-foreground/90 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submitting ? "Checking…" : enrolling ? "Turn on and sign in" : "Verify"}
              </button>
            </form>
            <form action={cancelTwoFactor} className="text-center">
              <button type="submit" className="text-xs text-white/60 underline-offset-2 hover:text-white hover:underline">
                Sign in as someone else
              </button>
            </form>
          </div>
        </div>
      </div>
      {/* Out of the flow, so the card, and the mark the welcome tour picks up, stay where they are. */}
      {legalLinks && (
        <LegalLinks
          className={cn("absolute inset-x-4 bottom-4 text-white/60 transition-opacity duration-300", faded)}
        />
      )}
    </div>
  );
}
