/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { redirect } from "next/navigation";
import AccountForm from "@/components/account/account-form";
import SignInMethods, { type SignInMethodsView } from "@/components/account/sign-in-methods";
import { requireReadOnlySession } from "@/lib/auth/session";
import { getUserById } from "@/lib/apps/access";
import { identitiesOf } from "@/lib/auth/identities";
import { offeredSignInOptions, signInProviders } from "@/lib/auth/providers";
import { PASSWORD_METHOD, twoFactorRequired } from "@/lib/auth/settings";
import { readAuthSettings } from "@/lib/auth/settings-store";
import { getFactor } from "@/lib/auth/two-factor/store";

interface Props {
  searchParams: Promise<{ link?: string; provider?: string }>;
}

export default async function AccountPage({ searchParams }: Props) {
  const session = await requireReadOnlySession();
  const dbUser = await getUserById(session.user.id);
  if (!dbUser) redirect("/login");

  const [identities, offered, providers, settings, factor, params] = await Promise.all([
    identitiesOf(dbUser.id),
    offeredSignInOptions(),
    signInProviders(),
    readAuthSettings(),
    getFactor(dbUser.id),
    searchParams,
  ]);

  const labels = new Map(providers.map((p) => [p.id, p]));
  const linked = new Map(identities.map((i) => [i.provider, i]));
  const providerIds = [
    ...offered.filter((o) => o.kind === "oauth").map((o) => o.id),
    // Linked once, and not offered now: still listed, so it can be unlinked.
    ...identities.map((i) => i.provider).filter((id) => !offered.some((o) => o.id === id)),
  ];

  const view: SignInMethodsView = {
    hasPassword: dbUser.password_hash !== null,
    passwordOffered: offered.some((o) => o.id === PASSWORD_METHOD),
    offeredIds: offered.map((o) => o.id),
    providers: providerIds.map((id) => ({
      id,
      label: labels.get(id)?.label ?? id,
      icon: labels.get(id)?.icon ?? null,
      offered: offered.some((o) => o.id === id),
      linkedEmail: linked.get(id)?.email ?? null,
      linked: linked.has(id),
    })),
    twoFactor: {
      on: factor !== null,
      broken: factor !== null && factor.secret === null,
      since: factor?.createdAt ?? null,
      required: twoFactorRequired(settings, dbUser.is_admin === true),
    },
    linkOutcome: params.link ?? null,
    linkProviderLabel: params.provider ? (labels.get(params.provider)?.label ?? null) : null,
  };

  return (
    <section>
      <h1 className="text-2xl font-bold text-foreground">Account</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Update your display name and sign-in credentials.
      </p>
      <div className="mt-4">
        <AccountForm
          initialEmail={dbUser.email}
          initialDisplayName={dbUser.display_name}
        />
      </div>
      <div className="mt-6">
        <SignInMethods view={view} />
      </div>
    </section>
  );
}
