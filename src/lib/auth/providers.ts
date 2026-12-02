/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { cache } from "react";
import type { Provider } from "next-auth/providers";
import { connectorRegistry } from "@/generated/connector-registry";
import { getDecryptedConfig } from "@/lib/connectors/config";
import { TOKEN_KEYS } from "@/lib/connectors/oauth";
import { constructConnector } from "@/lib/connectors/loader";
import { signInConfigState } from "@/lib/connectors/status";
import { getDisabledConnectors } from "@/lib/connectors/switch";
import type {
  ConnectorManifest,
  SignInCapableConnector,
  SignInIdentity,
} from "@/lib/connectors/types";
import { hooks } from "@/lib/hooks/hook-system";
import type { SignInProvider, TwoFactorProvider } from "@/lib/hooks/types";
import {
  PASSWORD_METHOD,
  effectiveMethods,
  orderedOptions,
  type SignInOptionSetting,
} from "./settings";
import { readAuthSettings } from "./settings-store";
import { authenticatorAppProvider } from "./two-factor/provider";

/**
 * The ways to sign in and the second factors, as the platform offers them.
 *
 * THE HOOKS. `sign-in-providers` and `two-factor-providers` are core filters
 * only the platform registers on (`PLATFORM_HOOKS` in src/lib/hooks/scope.ts):
 * an app's registrar refuses them and the build refuses the line. Registered
 * here, once per process: the built-in password, every connector in the build
 * that declares `signIn`, and the authenticator app. Something new that signs
 * people in (another protocol, another kind of extension) registers here too,
 * and everything downstream — Admin > Configuration, the sign-in page, the
 * Account page, Auth.js — reads the hook rather than a list of its own.
 *
 * Whether an option is OFFERED is a separate question, answered per request:
 * the admin's settings, and whether a connector is in a state to work
 * (`signInOptions`).
 */

export const PASSWORD_PROVIDER: SignInProvider = {
  id: PASSWORD_METHOD,
  label: "Email and password",
  kind: "password",
};

/** The connectors in this build that sign people in. */
export function signInConnectors(): ConnectorManifest[] {
  return connectorRegistry.filter((c) => c.signIn !== undefined);
}

hooks.addFilter("sign-in-providers", (providers: SignInProvider[]) => [
  ...providers,
  PASSWORD_PROVIDER,
  ...signInConnectors().map(
    (c): SignInProvider => ({
      id: c.name,
      label: c.signIn!.label,
      kind: "oauth",
      ...(c.icon ? { icon: c.icon } : {}),
    }),
  ),
]);

hooks.addFilter("two-factor-providers", (providers: TwoFactorProvider[]) => [
  ...providers,
  authenticatorAppProvider,
]);

/** Every way to sign in this build has, whether or not it's offered. */
export async function signInProviders(): Promise<SignInProvider[]> {
  const listed = await hooks.applyFilters<SignInProvider[]>("sign-in-providers", []);
  const seen = new Set<string>();
  return listed.filter((p) => !seen.has(p.id) && seen.add(p.id));
}

export async function twoFactorProviders(): Promise<TwoFactorProvider[]> {
  return hooks.applyFilters<TwoFactorProvider[]>("two-factor-providers", []);
}

export async function twoFactorProvider(id: string): Promise<TwoFactorProvider | null> {
  return (await twoFactorProviders()).find((p) => p.id === id) ?? null;
}

/** Why an option can't be used right now, for Admin > Configuration. */
export type SignInOptionProblem = "connector-off" | "needs-setup" | null;

export interface SignInOption extends SignInProvider {
  enabled: boolean;
  /** On, and able to work: what the sign-in page offers. */
  offered: boolean;
  problem: SignInOptionProblem;
}

/**
 * Every option, in the admin's order, with whether it's switched on, whether
 * it can work, and whether the sign-in page offers it. One read of the
 * settings, the connector switches and the credentials per request.
 */
export const signInOptions = cache(async (): Promise<SignInOption[]> => {
  const [settings, providers] = await Promise.all([readAuthSettings(), signInProviders()]);
  const connectorIds = providers.filter((p) => p.kind === "oauth").map((p) => p.id);

  const problems = new Map<string, SignInOptionProblem>();
  let disabled = new Map<string, string>();
  try {
    disabled = await getDisabledConnectors(connectorIds);
  } catch (err) {
    // Can't tell whether they're on: none of them is offered on that guess.
    console.warn("[auth] couldn't read the connector switches:", err);
    for (const id of connectorIds) problems.set(id, "connector-off");
  }
  await Promise.all(
    connectorIds.map(async (id) => {
      if (problems.has(id)) return;
      if (disabled.has(id)) return problems.set(id, "connector-off");
      let creds: Record<string, string> | null = null;
      try {
        creds = await getDecryptedConfig(id);
      } catch (err) {
        console.warn(`[auth] couldn't read ${id}'s credentials:`, err);
      }
      problems.set(id, signInConfigState(creds) === "ready" ? null : "needs-setup");
    }),
  );

  const usable = new Set(connectorIds.filter((id) => problems.get(id) === null));
  const offered = new Set(effectiveMethods(settings, usable));
  const byId = new Map(providers.map((p) => [p.id, p]));
  return orderedOptions(settings, connectorIds)
    .filter((o: SignInOptionSetting) => byId.has(o.id))
    .map((o) => ({
      ...byId.get(o.id)!,
      enabled: o.enabled,
      offered: offered.has(o.id),
      problem: problems.get(o.id) ?? null,
    }));
});

/** What the sign-in page offers, in order. Never empty: password comes back. */
export async function offeredSignInOptions(): Promise<SignInOption[]> {
  return (await signInOptions()).filter((o) => o.offered);
}

/** The connectors whose option is usable now (on or not), for the lockout rule. */
export async function usableSignInConnectors(): Promise<Set<string>> {
  return new Set(
    (await signInOptions()).filter((o) => o.kind === "oauth" && o.problem === null).map((o) => o.id),
  );
}

// ── Auth.js ─────────────────────────────────────────────────────────────────

const SUBJECT_MAX = 255;

/**
 * The person a provider vouched for, from what Auth.js hands back: the ID
 * token's claims for oidc, and `signInIdentity()`'s answer for oauth2.
 *
 * Throws when there is no usable subject. Auth.js substitutes a random id for
 * a missing one, which would make every sign-in a stranger; this throws first,
 * and the sign-in fails.
 */
export function identityFromProfile(
  protocol: "oidc" | "oauth2",
  profile: Record<string, unknown> | undefined | null,
): SignInIdentity {
  const p = profile ?? {};
  const rawSubject = protocol === "oidc" ? p.sub : p.subject;
  const subject =
    typeof rawSubject === "string" ? rawSubject : typeof rawSubject === "number" ? String(rawSubject) : "";
  if (subject.length === 0 || subject.length > SUBJECT_MAX) {
    throw new Error("The provider didn't say who signed in.");
  }
  const email = typeof p.email === "string" && p.email.includes("@") ? p.email.trim().toLowerCase() : null;
  const verified = protocol === "oidc" ? p.email_verified === true : p.emailVerified === true;
  const name = typeof p.name === "string" && p.name.trim() ? p.name.trim().slice(0, 120) : null;
  return { subject, email, emailVerified: email !== null && verified, name };
}

/** Ask an oauth2 sign-in connector who the access token belongs to. */
async function connectorIdentity(
  name: string,
  credentials: Record<string, string>,
  accessToken: string,
): Promise<SignInIdentity> {
  const instance = await constructConnector(name);
  // Under the reserved token key, never an admin-entered one: HttpConnector
  // sends it as the bearer for a sign-in connector, and nothing else reads it.
  await instance.initialize({ ...credentials, [TOKEN_KEYS.access]: accessToken });
  const reader = instance as Partial<SignInCapableConnector>;
  if (typeof reader.signInIdentity !== "function") {
    throw new Error(`${name} declares oauth2 sign-in but has no signInIdentity().`);
  }
  // Re-checked by identityFromProfile: what a connector returns is a claim.
  return reader.signInIdentity();
}

/**
 * One Auth.js provider per sign-in connector the sign-in page offers. Built
 * per request (`buildAuthOptions` is a factory), so switching one off at
 * Admin > Configuration takes it out of Auth.js on the next request: its
 * `/api/auth/signin/<name>` and `/api/auth/callback/<name>` stop existing.
 */
export async function connectorAuthProviders(): Promise<Provider[]> {
  const offered = (await offeredSignInOptions()).filter((o) => o.kind === "oauth");
  const out: Provider[] = [];
  for (const option of offered) {
    const manifest = connectorRegistry.find((c) => c.name === option.id);
    const policy = manifest?.signIn;
    if (!policy) continue;
    const credentials = await getDecryptedConfig(option.id).catch(() => null);
    if (!credentials?.clientId || !credentials?.clientSecret) continue;
    const { clientId, clientSecret } = credentials;
    const scope = policy.scopes.join(" ");
    const profile = (raw: Record<string, unknown>) => {
      const identity = identityFromProfile(policy.protocol, raw);
      return { id: identity.subject, email: identity.email, name: identity.name };
    };

    if (policy.protocol === "oidc") {
      out.push({
        id: option.id,
        name: policy.label,
        type: "oidc",
        issuer: policy.issuer,
        clientId,
        clientSecret,
        checks: ["pkce", "state", "nonce"],
        authorization: { params: { scope } },
        profile,
      } as Provider);
    } else {
      out.push({
        id: option.id,
        name: policy.label,
        type: "oauth",
        clientId,
        clientSecret,
        checks: ["pkce", "state"],
        authorization: { url: policy.authorizeUrl, params: { scope } },
        token: policy.tokenUrl,
        userinfo: {
          // Never fetched: `request` answers instead, through the connector,
          // which holds the only code that knows this provider's API.
          url: policy.tokenUrl,
          async request({ tokens }: { tokens: { access_token?: string } }) {
            if (!tokens.access_token) throw new Error("The provider returned no access token.");
            return connectorIdentity(option.id, credentials, tokens.access_token);
          },
        },
        profile,
      } as Provider);
    }
  }
  return out;
}

/** The protocol of a sign-in connector, or null for anything else. */
export function signInProtocol(id: string): "oidc" | "oauth2" | null {
  return connectorRegistry.find((c) => c.name === id)?.signIn?.protocol ?? null;
}
