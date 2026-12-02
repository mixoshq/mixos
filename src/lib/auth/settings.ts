/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { z } from "zod";

/**
 * How people sign in to this install: which options are offered and in what
 * order, who gets an account by signing in with a provider, and who must use
 * a second factor. An admin sets it on Admin > Configuration; it is one JSON
 * value in `platform_settings`, key `authentication` (./settings-store.ts).
 *
 * This module is the rules, with no database: what a stored value means, what
 * the sign-in page offers, and which changes are refused because they'd leave
 * no admin able to sign in.
 */

/** The built-in option, email and password. */
export const PASSWORD_METHOD = "password";
/** The Auth.js provider that checks a second factor (./two-factor/). */
export const TWO_FACTOR_PROVIDER_ID = "two-factor";
/**
 * Names no sign-in connector can have: the built-in options and Auth.js's own
 * provider ids. The generator refuses a `signIn` connector named one of these.
 */
export const RESERVED_SIGN_IN_IDS: ReadonlySet<string> = new Set([
  PASSWORD_METHOD,
  "credentials",
  TWO_FACTOR_PROVIDER_ID,
]);

export const AUTH_SETTINGS_KEY = "authentication";

export type NewAccountMode = "existing" | "anyone" | "domains";

export interface SignInOptionSetting {
  id: string;
  enabled: boolean;
}

export interface AuthSettings {
  /** In the order the sign-in page shows them. */
  methods: SignInOptionSetting[];
  /**
   * Whether a provider sign-in that matches no account creates one: never
   * (`existing`), always (`anyone`), or for emails at `domains`.
   */
  newAccounts: { mode: NewAccountMode; domains: string[] };
  /** Asked after a password sign-in. */
  twoFactor: { requireForUsers: boolean; requireForAdmins: boolean };
}

/** No value stored: password only, existing accounts only, nothing required. */
export const DEFAULT_AUTH_SETTINGS: AuthSettings = Object.freeze({
  methods: [{ id: PASSWORD_METHOD, enabled: true }],
  newAccounts: { mode: "existing", domains: [] },
  twoFactor: { requireForUsers: false, requireForAdmins: false },
}) as AuthSettings;

const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

const SettingsSchema = z.object({
  methods: z
    .array(z.object({ id: z.string().min(1).max(100), enabled: z.boolean() }))
    .max(50),
  newAccounts: z.object({
    mode: z.enum(["existing", "anyone", "domains"]),
    domains: z.array(z.string().regex(DOMAIN_RE)).max(100),
  }),
  twoFactor: z.object({
    requireForUsers: z.boolean(),
    requireForAdmins: z.boolean(),
  }),
});

/**
 * The stored value, or the default when there is none or it doesn't parse.
 * A value that doesn't parse is logged: falling back to password-only is
 * safe, but it would quietly undo an admin's choice.
 */
export function parseAuthSettings(raw: string | null | undefined): AuthSettings {
  if (!raw) return DEFAULT_AUTH_SETTINGS;
  try {
    const parsed = SettingsSchema.safeParse(JSON.parse(raw));
    if (parsed.success) return dedupe(parsed.data);
    console.warn("[auth] the authentication setting doesn't parse; using the default:", parsed.error.message);
  } catch {
    console.warn("[auth] the authentication setting isn't JSON; using the default.");
  }
  return DEFAULT_AUTH_SETTINGS;
}

/** Validate settings an admin submitted. */
export function validateAuthSettings(
  input: unknown,
): { ok: true; settings: AuthSettings } | { ok: false; error: string } {
  const parsed = SettingsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Those settings aren't valid." };
  const settings = dedupe(parsed.data);
  if (settings.newAccounts.mode === "domains" && settings.newAccounts.domains.length === 0) {
    return { ok: false, error: "List at least one domain, or choose who else can get an account." };
  }
  return { ok: true, settings };
}

function dedupe(settings: AuthSettings): AuthSettings {
  const seen = new Set<string>();
  const methods = settings.methods.filter((m) => !seen.has(m.id) && seen.add(m.id));
  const domains = [...new Set(settings.newAccounts.domains.map((d) => d.toLowerCase()))];
  return { ...settings, methods, newAccounts: { ...settings.newAccounts, domains } };
}

/**
 * Split a comma-separated list an admin typed into domains, and the entries
 * that aren't one. A leading `@` is forgiven: people paste `@acme.com`.
 */
export function parseDomainList(input: string): { domains: string[]; invalid: string[] } {
  const domains: string[] = [];
  const invalid: string[] = [];
  for (const part of input.split(/[,\s]+/)) {
    const domain = part.trim().toLowerCase().replace(/^@/, "");
    if (!domain) continue;
    if (DOMAIN_RE.test(domain)) {
      if (!domains.includes(domain)) domains.push(domain);
    } else {
      invalid.push(part.trim());
    }
  }
  return { domains, invalid };
}

/**
 * Every option this install knows, in the admin's order: the saved ones that
 * still exist, then any that appeared since (a sign-in connector installed
 * after the last save), switched off. Password is always among them.
 */
export function orderedOptions(
  settings: AuthSettings,
  knownIds: readonly string[],
): SignInOptionSetting[] {
  const known = new Set([PASSWORD_METHOD, ...knownIds]);
  const saved = settings.methods.filter((m) => known.has(m.id));
  const savedIds = new Set(saved.map((m) => m.id));
  const added = [PASSWORD_METHOD, ...knownIds]
    .filter((id, i, all) => all.indexOf(id) === i && !savedIds.has(id))
    .map((id) => ({ id, enabled: false }));
  return [...saved, ...added];
}

/**
 * What the sign-in page offers, in order: the options switched on that work
 * right now. Password always works; a connector works while it's in the build,
 * switched on and has its client id and secret (`usable`).
 *
 * When that leaves nothing (the one provider left on was removed, switched
 * off or lost its credentials) password comes back, so the install can never
 * be locked shut for everyone, admins included.
 */
export function effectiveMethods(
  settings: AuthSettings,
  usable: ReadonlySet<string>,
): string[] {
  const on = settings.methods
    .filter((m) => m.enabled && (m.id === PASSWORD_METHOD || usable.has(m.id)))
    .map((m) => m.id);
  return on.length > 0 ? on : [PASSWORD_METHOD];
}

/** How one person could sign in: with a password, and the providers they linked. */
export interface SignInAccess {
  hasPassword: boolean;
  providers: readonly string[];
}

/** Whether a person can sign in with any of `methods`. */
export function canSignInWith(access: SignInAccess, methods: readonly string[]): boolean {
  return methods.some((m) =>
    m === PASSWORD_METHOD ? access.hasPassword : access.providers.includes(m),
  );
}

/**
 * Why an admin's change to the sign-in options is refused, or null when it is
 * allowed. Asked with the settings as they would be after the change, so the
 * page and the server action answer the same question.
 *
 * - At least one option must be on and working.
 * - At least one admin must be able to sign in with an option that's on: with
 *   a password they have, or a provider they linked. Signing in with a
 *   provider never reaches an admin account by email (./identities.ts), so a
 *   link is the only way an admin uses one.
 */
export function signInChangeProblem(
  next: AuthSettings,
  usable: ReadonlySet<string>,
  admins: readonly SignInAccess[],
): string | null {
  const on = next.methods
    .filter((m) => m.enabled && (m.id === PASSWORD_METHOD || usable.has(m.id)))
    .map((m) => m.id);
  if (on.length === 0) {
    return "At least one sign-in option has to stay on.";
  }
  if (!admins.some((admin) => canSignInWith(admin, on))) {
    return "No administrator could sign in with what's left on. An administrator links a provider on their Account page first, or leave another option on.";
  }
  return null;
}

/** The domain of an email, lowercased, or null. */
export function emailDomain(email: string): string | null {
  const at = email.lastIndexOf("@");
  return at > 0 ? email.slice(at + 1).toLowerCase() : null;
}

/** Whether signing in with a provider may create an account for this (verified) email. */
export function newAccountAllowed(settings: AuthSettings, email: string): boolean {
  const { mode, domains } = settings.newAccounts;
  if (mode === "anyone") return true;
  if (mode === "existing") return false;
  const domain = emailDomain(email);
  return domain !== null && domains.includes(domain);
}

/** Whether a password sign-in by this person must also pass a second factor. */
export function twoFactorRequired(settings: AuthSettings, isAdmin: boolean): boolean {
  return isAdmin ? settings.twoFactor.requireForAdmins : settings.twoFactor.requireForUsers;
}
