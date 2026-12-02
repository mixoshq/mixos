/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

"use server";

/**
 * Admin > Configuration > Authentication. Every action re-derives the admin
 * from the session (a server action is a POST anyone can send), applies one
 * change to the stored settings, and checks the result with the same rules
 * the page drew its switches from (src/lib/auth/settings.ts): at least one
 * sign-in option on, and at least one admin able to sign in with what's on.
 */

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/apps/access";
import { recordAdminAction } from "@/lib/apps/admin-audit";
import { signInOptions, usableSignInConnectors } from "@/lib/auth/providers";
import { requireReadOnlySession } from "@/lib/auth/session";
import {
  parseDomainList,
  signInChangeProblem,
  validateAuthSettings,
  type AuthSettings,
  type NewAccountMode,
} from "@/lib/auth/settings";
import { adminSignInAccess, readAuthSettings, saveAuthSettings } from "@/lib/auth/settings-store";
import { safeErrorMessage } from "@/lib/safe-error";

export type ConfigurationResult = { ok: true } | { ok: false; error: string };

async function update(
  change: (current: AuthSettings) => AuthSettings | string,
  audit: (next: AuthSettings) => { action: string; details: Record<string, unknown> },
  { checkLockout }: { checkLockout: boolean },
): Promise<ConfigurationResult> {
  try {
    const session = await requireReadOnlySession();
    const actor = await requireAdmin(session);
    const current = await readAuthSettings();
    const changed = change(current);
    if (typeof changed === "string") return { ok: false, error: changed };

    const valid = validateAuthSettings(changed);
    if (!valid.ok) return valid;
    const next = valid.settings;

    if (checkLockout) {
      const [usable, admins] = await Promise.all([usableSignInConnectors(), adminSignInAccess()]);
      const problem = signInChangeProblem(next, usable, admins);
      if (problem) return { ok: false, error: problem };
    }

    await saveAuthSettings(next);
    const { action, details } = audit(next);
    await recordAdminAction(
      { id: actor.id, email: actor.email },
      { action, targetType: "platform", targetId: "authentication", details },
    );
    revalidatePath("/admin/configuration");
    revalidatePath("/login");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: safeErrorMessage(err, "Couldn't save the change. Try again.") };
  }
}

/**
 * The sign-in options, in order, each on or off: the whole list, as the page
 * shows it after a drag or a switch.
 */
export async function saveSignInOptions(
  methods: { id: string; enabled: boolean }[],
): Promise<ConfigurationResult> {
  // Only options this install has: an id it doesn't know is dropped.
  const known = new Set((await signInOptions()).map((o) => o.id));
  const list = Array.isArray(methods) ? methods : [];
  return update(
    (current) => ({
      ...current,
      methods: list
        .filter((m) => known.has(String(m?.id)))
        .map((m) => ({ id: String(m.id), enabled: m.enabled === true })),
    }),
    (next) => ({
      action: "auth.sign_in_options",
      details: { order: next.methods.map((m) => m.id), on: next.methods.filter((m) => m.enabled).map((m) => m.id) },
    }),
    { checkLockout: true },
  );
}

/** Who gets an account by signing in with a provider. */
export async function saveNewAccounts(mode: NewAccountMode, domainsText: string): Promise<ConfigurationResult> {
  return update(
    (current) => {
      if (mode !== "existing" && mode !== "anyone" && mode !== "domains") return "Choose who can get an account.";
      const { domains, invalid } = parseDomainList(domainsText ?? "");
      if (mode === "domains" && invalid.length > 0) {
        return `${invalid.map((d) => `"${d}"`).join(", ")} ${invalid.length === 1 ? "isn't a domain" : "aren't domains"}. Use names like acme.com, separated by commas.`;
      }
      return { ...current, newAccounts: { mode, domains: mode === "domains" ? domains : current.newAccounts.domains } };
    },
    (next) => ({ action: "auth.new_accounts", details: { ...next.newAccounts } }),
    { checkLockout: false },
  );
}

/** Who must use a second factor after a password sign-in. */
export async function saveTwoFactorPolicy(
  requireForUsers: boolean,
  requireForAdmins: boolean,
): Promise<ConfigurationResult> {
  return update(
    (current) => ({
      ...current,
      twoFactor: { requireForUsers: requireForUsers === true, requireForAdmins: requireForAdmins === true },
    }),
    (next) => ({ action: "auth.two_factor_policy", details: { ...next.twoFactor } }),
    { checkLockout: false },
  );
}
