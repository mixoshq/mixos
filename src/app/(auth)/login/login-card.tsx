/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

"use client";

import { useActionState, useState, useTransition } from "react";
import { cn } from "@/lib/utils";
import LegalLinks from "@/components/legal/legal-links";
import LoginLockup from "@/components/login-lockup";
import type { BrandLogo } from "@/lib/branding/types";
import CredentialsFields from "./credentials-fields";
import {
  signInWithCredentials,
  signInWithProvider,
  type CredentialsSignInState,
} from "./actions";

const INITIAL: CredentialsSignInState = { error: null, attempt: 0, email: "" };

/** One way in, as the page offers it: in the order an admin set. */
export interface LoginOption {
  id: string;
  label: string;
  kind: "password" | "oauth";
  icon: string | null;
}

/**
 * The sign-in card.
 *
 * ON SUBMIT, EVERYTHING BUT THE MARK FADES. The frame, the fields and the
 * wordmark go to opacity 0 while the request is pending. On success the
 * server redirects to the dashboard, where the welcome tour (for a first
 * sign-in) draws the same mark at the same spot and no wordmark — so the fade
 * here is the first beat of the tour, and the mark is the one thing that never
 * moves. On failure everything fades back in and the card shakes.
 *
 * THE SHAKE IS KEYED ON THE ATTEMPT, NOT THE ERROR. Two wrong passwords in a
 * row produce the same message; `attempt` is what makes the second one
 * shake too. It is adjusted during render (React's prop-derived-state
 * pattern) rather than in an effect, and cleared by the animation's own end.
 *
 * THE OPTIONS ARE THE ADMIN'S, IN THEIR ORDER (Admin > Configuration): the
 * email and password form where password sits in that order, and a "Continue
 * with …" button for each provider, an "or" between the form and the buttons.
 */
export default function LoginCard({
  logo,
  name,
  options,
  notice = null,
  legalLinks = false,
  homeLink = false,
}: {
  logo: BrandLogo | null;
  name: string;
  options: LoginOption[];
  /** A provider sign-in that came back refused, in the page's own words. */
  notice?: string | null;
  /** Link to the Privacy Policy and Terms of Service: they're published. */
  legalLinks?: boolean;
  /** And to the home page beside them: it is too. */
  homeLink?: boolean;
}) {
  const [state, formAction, credentialsPending] = useActionState(
    signInWithCredentials,
    INITIAL,
  );
  const [providerPending, startProvider] = useTransition();
  const [seenAttempt, setSeenAttempt] = useState(state.attempt);
  const [shaking, setShaking] = useState(false);
  if (state.attempt !== seenAttempt) {
    setSeenAttempt(state.attempt);
    if (state.error) setShaking(true);
  }

  const pending = credentialsPending || providerPending;
  const faded = pending ? "opacity-0" : "opacity-100";

  // Runs of providers become one stack of buttons; the form stands alone.
  const groups: LoginOption[][] = [];
  for (const option of options) {
    const last = groups[groups.length - 1];
    if (option.kind === "oauth" && last && last[0].kind === "oauth") last.push(option);
    else groups.push([option]);
  }

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-brand px-4 py-12">
      <div
        className={cn(
          "relative w-full max-w-sm p-8 text-center",
          shaking && "login-shake",
        )}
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
          <LoginLockup logo={logo} name={name} nameShown={!pending} />
          <div className={cn("mt-8 transition-opacity duration-300", faded)}>
            {notice && (
              <p
                role="alert"
                className="mb-4 rounded-md border border-destructive/60 px-3 py-2 text-left text-sm text-brand-foreground"
              >
                {notice}
              </p>
            )}
            {groups.map((group, i) => (
              <div key={group[0].id}>
                {i > 0 && <OrDivider />}
                {group[0].kind === "password" ? (
                  <form action={formAction}>
                    <CredentialsFields
                      error={state.error}
                      pending={credentialsPending}
                      email={state.email}
                    />
                  </form>
                ) : (
                  <div className="space-y-2">
                    {group.map((option) => (
                      <ProviderButton
                        key={option.id}
                        option={option}
                        disabled={pending}
                        onClick={() => startProvider(() => signInWithProvider(option.id))}
                      />
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
      {/* Out of the flow, so the card, and the mark the welcome tour picks up, stay where they are. */}
      {legalLinks && (
        <LegalLinks
          home={homeLink}
          className={cn("absolute inset-x-4 bottom-4 text-white/60 transition-opacity duration-300", faded)}
        />
      )}
    </div>
  );
}

function OrDivider() {
  return (
    <div className="my-5 flex items-center gap-3 text-xs uppercase tracking-wider text-white/50" aria-hidden>
      <span className="h-px flex-1 bg-white/15" />
      or
      <span className="h-px flex-1 bg-white/15" />
    </div>
  );
}

function ProviderButton({
  option,
  disabled,
  onClick,
}: {
  option: LoginOption;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex w-full items-center justify-center gap-2.5 rounded-lg border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-60"
    >
      {option.icon && (
        // A connector's own icon, served from /connector-assets/; decorative.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={option.icon} alt="" className="h-5 w-5 rounded-sm bg-brand-foreground p-0.5" />
      )}
      Continue with {option.label}
    </button>
  );
}
