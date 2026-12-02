/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { cookies } from "next/headers";
import type { NextAuthConfig, Session, User } from "next-auth";
import type { JWT } from "next-auth/jwt";
import type { Provider } from "next-auth/providers";
import Credentials from "next-auth/providers/credentials";
import { installGlobalAppsForNewcomer, isAllowedEmailDomain } from "@/lib/apps/access";
import { createServiceClient } from "@/lib/db/server";
import { readSecret } from "@/lib/env/secrets";
import { emitCoreEvent } from "@/lib/hooks/core-events";
import type { SignInFailureReason } from "@/lib/hooks/types";
import {
  LINK_INTENT_COOKIE,
  linkIdentityTo,
  openLinkIntent,
  resolveProviderSignIn,
} from "./identities";
import { DUMMY_PASSWORD_HASH, verifyPassword } from "./password";
import {
  connectorAuthProviders,
  identityFromProfile,
  offeredSignInOptions,
  signInProtocol,
} from "./providers";
import { PASSWORD_METHOD, TWO_FACTOR_PROVIDER_ID } from "./settings";
import { providerSessionStillValid, readAuthSettings } from "./settings-store";
import { chargeSignInAttempt, isSignInRateLimited } from "./sign-in-limit";
import { authorizeSecondFactor, requireSecondStep } from "./two-factor/sign-in";

const ALLOWED_DOMAINS = process.env.ALLOWED_EMAIL_DOMAINS
  ? process.env.ALLOWED_EMAIL_DOMAINS.split(",").map((d) =>
      d.trim().toLowerCase(),
    )
  : null;

function emailAllowed(email: string): boolean {
  if (!ALLOWED_DOMAINS) return true;
  const domain = email.split("@")[1]?.toLowerCase();
  return !!domain && ALLOWED_DOMAINS.includes(domain);
}

/** The account a password is checked against. */
export interface CredentialsAccount {
  id: string;
  email: string;
  display_name: string | null;
  password_hash: string | null;
  is_admin?: boolean;
}

/**
 * What the password check reads and calls. Swappable so a test can run it
 * without a database and count what it did.
 */
export interface CredentialsCheck {
  findAccount(email: string): Promise<CredentialsAccount | null>;
  verifyPassword(plaintext: string, hash: string): Promise<boolean>;
  /**
   * Whether the sign-in page offers email and password right now (Admin >
   * Configuration). Absent: it does.
   */
  passwordOffered?(): Promise<boolean>;
  /**
   * Called once the password is right. Throws `TwoFactorRequired` when a
   * second factor must follow (./two-factor/sign-in.ts).
   */
  afterPassword?(account: CredentialsAccount): Promise<void>;
  /** A refused attempt, for the `user-login-failed` event. */
  onFailure?(reason: SignInFailureReason): void;
}

/** Auth.js's provider id for a sign-in, as the method the platform names it. */
export function signInMethodOf(providerId: string | undefined): string {
  return !providerId || providerId === "credentials" || providerId === TWO_FACTOR_PROVIDER_ID
    ? PASSWORD_METHOD
    : providerId;
}

const DATABASE_CHECK: CredentialsCheck = {
  async findAccount(email) {
    const supabase = createServiceClient();
    const { data } = await supabase
      .from("users")
      .select("id, email, display_name, password_hash, is_admin")
      .eq("email", email)
      .maybeSingle();
    return (data as CredentialsAccount | null) ?? null;
  },
  verifyPassword,
  async passwordOffered() {
    return (await offeredSignInOptions()).some((o) => o.id === PASSWORD_METHOD);
  },
  afterPassword: requireSecondStep,
  onFailure(reason) {
    emitCoreEvent("user-login-failed", { method: PASSWORD_METHOD, reason });
  },
};

/**
 * The credentials provider's `authorize()`, the one password check. Every
 * route into it charges the same per-IP sign-in limit, and charges it first:
 * a refused attempt reads no account and runs no hash (./sign-in-limit.ts).
 * An attempt let through runs exactly one hash, whether or not the email has
 * an account.
 */
export function createCredentialsAuthorize(
  check: CredentialsCheck = DATABASE_CHECK,
) {
  return async function authorize(
    raw: Partial<Record<string, unknown>>,
    request?: Request,
  ): Promise<User | null> {
    try {
      await chargeSignInAttempt(request);
    } catch (err) {
      if (isSignInRateLimited(err)) check.onFailure?.("rate-limited");
      throw err;
    }

    // Switched off at Admin > Configuration. Refused before any account is
    // read, so it answers the same for every email.
    if (check.passwordOffered && !(await check.passwordOffered())) {
      check.onFailure?.("not-allowed");
      return null;
    }

    const email =
      typeof raw?.email === "string" ? raw.email.trim().toLowerCase() : "";
    const password = typeof raw?.password === "string" ? raw.password : "";
    if (!email || !password) return null;
    if (!emailAllowed(email)) {
      check.onFailure?.("bad-credentials");
      return null;
    }

    const user = await check.findAccount(email);
    if (!user?.password_hash) {
      // No account, or one without a password. Compare against a hash whose
      // password nobody has, and refuse whatever it says. This answer then
      // costs one hash, as a wrong password does, so its timing doesn't say
      // whether the email has an account.
      await check.verifyPassword(password, DUMMY_PASSWORD_HASH);
      check.onFailure?.("bad-credentials");
      return null;
    }
    const ok = await check.verifyPassword(password, user.password_hash);
    if (!ok) {
      check.onFailure?.("bad-credentials");
      return null;
    }

    // A second factor, when the person has one or the policy requires one:
    // this throws, and no session is minted until the code checks out.
    await check.afterPassword?.(user);

    return {
      id: user.id,
      email: user.email,
      name: user.display_name ?? user.email,
    };
  };
}

const credentialsProvider = Credentials({
  id: "credentials",
  name: "Email and password",
  credentials: {
    email: { label: "Email", type: "email" },
    password: { label: "Password", type: "password" },
  },
  authorize: createCredentialsAuthorize(),
});

/**
 * The second step of a password sign-in that needs one: the sealed ticket the
 * password step set, and a code (./two-factor/sign-in.ts). Its own provider id
 * so Auth.js mints the session only here.
 */
const twoFactorProvider = Credentials({
  id: TWO_FACTOR_PROVIDER_ID,
  name: "Two-factor code",
  credentials: { code: { label: "Code", type: "text" } },
  authorize: authorizeSecondFactor,
});

/** The user object Auth.js carries from `signIn` to `jwt` and `events.signIn`. */
type SigningInUser = User & { isNewUser?: boolean };

/**
 * A provider sign-in that came back from the provider: link it (the Account
 * page asked), or find the account it reaches (./identities.ts). Returns what
 * `callbacks.signIn` returns: true to sign in as `user.id`, which this sets,
 * or a path to send the browser to instead, which signs nobody in.
 */
async function providerSignIn(
  user: SigningInUser,
  provider: string,
  profile: Record<string, unknown> | undefined,
): Promise<true | string> {
  const fail = (reason: SignInFailureReason) => {
    emitCoreEvent("user-login-failed", { method: provider, reason });
    return `/login?error=${reason}&provider=${encodeURIComponent(provider)}`;
  };
  const protocol = signInProtocol(provider);
  if (!protocol) return fail("provider-error");
  let identity;
  try {
    identity = identityFromProfile(protocol, profile);
  } catch {
    return fail("provider-error");
  }

  const jar = await cookies();
  const intent = openLinkIntent(jar.get(LINK_INTENT_COOKIE)?.value);
  if (intent) {
    jar.delete(LINK_INTENT_COOKIE);
    if (intent.provider === provider) {
      // Honoured only for the person still signed in in this browser: a
      // session that changed mid-round-trip links nothing.
      const { auth } = await import("./index");
      const current = await auth();
      const back = (outcome: string) => `/account?link=${outcome}&provider=${encodeURIComponent(provider)}`;
      if (current?.user?.id !== intent.userId) return back("signed-out");
      const linked = await linkIdentityTo(intent.userId, provider, identity);
      if (!linked.ok) return back(linked.reason);
      emitCoreEvent("user-identity-linked", { userId: intent.userId, provider });
      return back("linked");
    }
  }

  const resolved = await resolveProviderSignIn(
    provider,
    identity,
    await readAuthSettings(),
    isAllowedEmailDomain,
  );
  if (!resolved.ok) return fail(resolved.reason);
  user.id = resolved.userId;
  user.isNewUser = resolved.isNewUser;
  if (resolved.isNewUser) emitCoreEvent("user-created", { userId: resolved.userId, via: provider });
  return true;
}

/**
 * Built per request: the sign-in connectors offered right now are part of
 * the provider list (./providers.ts), so switching one on or off at Admin >
 * Configuration changes what Auth.js accepts on the next request.
 */
export async function buildAuthOptions(): Promise<NextAuthConfig> {
  let connectorProviders: Provider[] = [];
  try {
    connectorProviders = await connectorAuthProviders();
  } catch (err) {
    // Password sign-in still works; the provider buttons come back when this
    // can be read again.
    console.warn("[auth] sign-in connectors couldn't be loaded:", err);
  }

  // Cookies are left at Auth.js defaults: SameSite=Lax, Secure on HTTPS, and
  // the `__Secure-` name prefix applied automatically there. Nothing embeds
  // MixOS from another origin, so Lax is the stricter, correct default.
  // src/proxy.ts already recognises both the plain and `__Secure-` cookie names.
  return {
    // Passed, not left for Auth.js to read from process.env: the server takes
    // AUTH_SECRET out of the environment when it starts
    // (src/lib/env/secrets.ts). Undefined still fails as Auth.js fails today.
    secret: readSecret("AUTH_SECRET"),
    session: { strategy: "jwt" },
    trustHost: true,
    // Every refusal lands back on the sign-in page, which says what happened
    // in its own words (src/app/(auth)/login/errors.ts).
    pages: { signIn: "/login", error: "/login" },
    providers: [credentialsProvider, twoFactorProvider, ...connectorProviders],
    events: {
      // A newcomer's starter apps (src/lib/apps/access.ts). After the sign-in
      // rather than in `authorize()`, which stays a password check; a failure
      // costs the newcomer a starter app, never the sign-in.
      async signIn({ user, account }) {
        if (!user?.id) return;
        emitCoreEvent("user-login", {
          userId: user.id,
          method: signInMethodOf(account?.provider),
          isNewUser: (user as SigningInUser).isNewUser === true,
        });
        try {
          await installGlobalAppsForNewcomer(user.id);
        } catch (err) {
          console.warn("[auth] starter apps not installed:", err);
        }
      },
      async signOut(message) {
        const userId = "token" in message ? message.token?.sub : undefined;
        if (userId) emitCoreEvent("user-logout", { userId });
      },
    },
    callbacks: {
      /*
       * Who a provider sign-in is. Credentials and the second factor have
       * already decided, in their `authorize()`. For a provider, Auth.js has
       * verified the round trip (state, PKCE, and for OIDC the nonce and the
       * ID token) and hands over the profile; `providerSignIn` maps it to an
       * account, or refuses. The account's id goes on `user.id`, which is the
       * object Auth.js hands the jwt callback next, so `token.sub` is set by
       * the line that sets it for a password sign-in.
       */
      async signIn({ user, account, profile }) {
        if (!account || signInMethodOf(account.provider) === PASSWORD_METHOD) return true;
        return providerSignIn(user as SigningInUser, account.provider, profile as Record<string, unknown>);
      },
      /*
       * Runs on EVERY session resolution, not only at sign-in.
       *
       * Re-reading the user row only on sign-in or an explicit `update` would
       * trust the token for its whole lifetime. Two things would be wrong with
       * that, and the second is the serious one:
       *
       *   · `isAdmin` would go stale. A demotion would keep working until the
       *     token expired. `requireAdmin()` re-reads the row itself, but
       *     anything reading `session.user.isAdmin` would not.
       *   · There would be NO WAY TO REVOKE A SESSION. With `strategy: "jwt"`
       *     there is no session row to delete, so an offboarded user's token
       *     would stay valid until expiry and the only lever would be rotating
       *     AUTH_SECRET, which signs everybody out.
       *
       * `session_version` answers the second: it is minted into the token and
       * compared here. Returning `null` invalidates the session — Auth.js
       * treats a null token as "no session", so the user lands on /login.
       *
       * THE COST, stated plainly: one indexed read per session resolution. The
       * dispatcher already reads the same row via `getUserById` on identity
       * tiers, so an authenticated API call reads it twice; that is worth
       * merging later, but correctness first.
       *
       * FAILS CLOSED on a missing row — a deleted user's token stops working.
       * It fails OPEN on a query error, deliberately: a database blip must not
       * sign out every user of the platform, and the row is re-checked on the
       * very next request anyway.
       */
      async jwt({ token, user, account }) {
        if (user?.id) token.sub = user.id;
        if (!token.sub) return token;

        const t = token as JWT & { isAdmin?: boolean; sessionVersion?: number };
        // How this session was signed in. A session from a provider ends when
        // the provider is switched off or unlinked (below); a password one
        // carries `password`, and so does one minted before this existed.
        if (account) t.authMethod = signInMethodOf(account.provider);
        if (!user && t.authMethod && t.authMethod !== PASSWORD_METHOD) {
          if (!(await providerSessionStillValid(token.sub, t.authMethod))) return null;
        }

        try {
          const supabase = createServiceClient();
          const { data, error } = await supabase
            .from("users")
            .select("email, display_name, is_admin, session_version")
            .eq("id", token.sub)
            .maybeSingle();

          if (error) {
            /*
             * Transient — see FAILS OPEN above. Logged because this branch is
             * indistinguishable from a schema mismatch, which is not transient
             * at all: an unapplied migration makes the select fail forever, and
             * every user silently resolves to non-admin because `isAdmin` below
             * is never reached. Returning quietly cost real debugging time once.
             */
            console.warn(
              "[auth] user row read failed, allowing request:",
              error,
            );
            return token;
          }
          if (!data) return null; // user deleted

          const current = Number(data.session_version ?? 0);

          if (user) {
            // Sign-in: stamp the version this token is bound to.
            t.sessionVersion = current;
          } else if ((t.sessionVersion ?? 0) !== current) {
            // Minted before a revocation. This is the whole point.
            return null;
          }

          t.email = data.email as string;
          t.name = (data.display_name as string) ?? t.name;
          t.isAdmin = !!data.is_admin;
        } catch (err) {
          console.warn(
            "[auth] session check failed, allowing this request:",
            err,
          );
        }

        return token;
      },
      async session({ session, token }) {
        const s = session as Session & {
          user: { id: string; isAdmin: boolean; email: string; name: string };
        };
        s.user.id = (token.sub as string) ?? s.user.id;
        s.user.email = (token.email as string) ?? s.user.email;
        s.user.name = (token.name as string) ?? s.user.name;
        s.user.isAdmin =
          (token as JWT & { isAdmin?: boolean }).isAdmin === true;
        return s;
      },
    },
  };
}
