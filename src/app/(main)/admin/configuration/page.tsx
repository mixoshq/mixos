/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import AdminsOnly from "@/components/admin/admins-only";
import AuthenticationSettings, {
  type AuthenticationView,
} from "@/components/admin/configuration/authentication-settings";
import HomeSettingsSection from "@/components/admin/configuration/home-settings";
import LegalSettingsSection from "@/components/admin/configuration/legal-settings";
import { adminForPage } from "@/lib/apps/access";
import { signInOptions, twoFactorProviders } from "@/lib/auth/providers";
import { requireReadOnlySession } from "@/lib/auth/session";
import { adminSignInAccess, readAuthSettings } from "@/lib/auth/settings-store";
import { hasFactor } from "@/lib/auth/two-factor/store";
import { homeContributors, readHomeSettings } from "@/lib/home/server";
import { legalContributors, readLegalSettings } from "@/lib/legal/server";

export const dynamic = "force-dynamic";

/**
 * Admin > Configuration: how this install behaves, as one admin decides it for
 * everyone. Authentication: which ways to sign in are offered and in what
 * order, who gets an account by signing in with a provider, and who must use a
 * second factor. Home page: what a visitor can read at /home. Legal pages: the public Privacy Policy and Terms of Service.
 */
export default async function ConfigurationPage() {
  const session = await requireReadOnlySession();
  const admin = await adminForPage(session);
  if (!admin) return <AdminsOnly />;

  const [options, settings, admins, factors, selfEnrolled, home, describedApps, legal, contributors] = await Promise.all([
    signInOptions(),
    readAuthSettings(),
    adminSignInAccess(),
    twoFactorProviders(),
    hasFactor(admin.id),
    readHomeSettings(),
    homeContributors(),
    readLegalSettings(),
    legalContributors(),
  ]);

  const view: AuthenticationView = {
    options: options.map((o) => ({
      id: o.id,
      label: o.label,
      kind: o.kind,
      icon: o.icon ?? null,
      enabled: o.enabled,
      problem: o.problem,
    })),
    // What the lockout rule needs, and nothing else: no names, no emails.
    admins: admins.map((a) => ({ hasPassword: a.hasPassword, providers: [...a.providers] })),
    newAccounts: settings.newAccounts,
    twoFactor: settings.twoFactor,
    twoFactorMethods: factors.map((f) => f.label),
    selfEnrolled,
  };

  return (
    <section>
      <h1 className="text-2xl font-bold text-foreground">Configuration</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Settings that apply to everyone who uses this install.
      </p>
      <div className="mt-6 space-y-10">
        <AuthenticationSettings view={view} />
        <HomeSettingsSection
          view={{ settings: home, contributors: describedApps, legalPublished: legal.published }}
        />
        <LegalSettingsSection
          view={{ settings: legal, contributors, today: new Date().toISOString().slice(0, 10) }}
        />
      </div>
    </section>
  );
}
