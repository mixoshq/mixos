/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { getBrandName, getLoginLogo } from "@/lib/branding/resolve";
import { offeredSignInOptions, PASSWORD_PROVIDER, type SignInOption } from "@/lib/auth/providers";
import { pendingTwoFactor } from "@/lib/auth/two-factor/sign-in";
import { sql } from "@/lib/db/client";
import { homePagePublished } from "@/lib/home/server";
import { legalPagesPublished } from "@/lib/legal/server";
import { maintenanceState } from "@/lib/platform/maintenance";
import { databaseReadyForSignIn } from "@/lib/platform/sign-in-database";
import DatabaseUnavailableCard from "./database-unavailable-card";
import { signInErrorMessage } from "./errors";
import LoginCard, { type LoginOption } from "./login-card";
import TwoFactorCard from "./two-factor-card";

/**
 * The active theme is a row in `platform_settings`, so this page has to render
 * per request: prerendered at build time it would bake in whichever theme was
 * installed then, and an admin switching themes would never reach the one page
 * every user sees first. So do the sign-in options an admin chose on Admin >
 * Configuration.
 */
export const dynamic = "force-dynamic";

interface Props {
  searchParams: Promise<{ error?: string; provider?: string }>;
}

export default async function LoginPage({ searchParams }: Props) {
  // The name and mark come from the install's brand — the active theme, and
  // the brand filters of active apps where the theme leaves room — never from
  // public/. This page is the first thing a user sees, and it should carry
  // whatever brand the install is actually running. With no mark the wordmark
  // stands alone, which is a legitimate treatment rather than a broken state.
  // Never the menu-bar mark: this page does not draw it, so it does not wait
  // on its filters either.
  const [name, loginLogo, ready] = await Promise.all([
    getBrandName(),
    getLoginLogo(),
    databaseReadyForSignIn({
      ping: () => sql`select 1`,
      platformBehind: async () => (await maintenanceState()).platformBehind,
    }),
  ]);

  // No form without a database to check it against: every way in needs one,
  // and the form would take a password only to fail on it. The brand still
  // renders: its reads fall back when the database can't answer.
  if (!ready) return <DatabaseUnavailableCard logo={loginLogo} name={name} />;

  const [legalLinks, homeLink] = await Promise.all([legalPagesPublished(), homePagePublished()]);

  // A right password with a second factor to come: the code step.
  const pending = await pendingTwoFactor();
  if (pending) return <TwoFactorCard logo={loginLogo} name={name} pending={pending} legalLinks={legalLinks} />;

  let offered: SignInOption[];
  try {
    offered = await offeredSignInOptions();
  } catch (err) {
    console.warn("[login] sign-in options couldn't be read; offering password:", err);
    offered = [{ ...PASSWORD_PROVIDER, enabled: true, offered: true, problem: null }];
  }
  const options: LoginOption[] = offered.map((o) => ({
    id: o.id,
    label: o.label,
    kind: o.kind,
    icon: o.icon ?? null,
  }));

  const params = await searchParams;
  const providerLabel = offered.find((o) => o.id === params.provider)?.label ?? null;
  const notice =
    params.error === "two-factor-expired"
      ? "That took too long. Sign in again."
      : signInErrorMessage(params.error, providerLabel);

  return <LoginCard logo={loginLogo} name={name} options={options} notice={notice} legalLinks={legalLinks} homeLink={homeLink} />;
}
