/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import type { AppManifest } from "@/lib/apps/types";
import type { BaseConnector } from "@/lib/connectors/types";
import type { NotificationsClient } from "@/lib/apps/notifications";
import type { ReadOnlyScopedClient, ScopedClient } from "@/lib/apps/scoped-db";

export type { ScopedClient, ReadOnlyScopedClient };
import type { TelemetryClient } from "@/lib/apps/telemetry";
import type { AppEnv } from "@/lib/apps/env";
import type { AppHttpClient } from "@/lib/apps/http";
import type { BrandLogo, BrandLogoFilterResult } from "@/lib/branding/types";

// ============================================================
// AppContext — the runtime bag passed to apps, widgets, and hooks
// ============================================================

/**
 * Who is calling. The platform hands it over frozen (src/lib/apps/context.ts):
 * the services broker reads it again to say who is asking another app.
 */
export interface AppContextUser {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly isAdmin: boolean;
  /**
   * The user's effective role keys for this app (currently at most one). Drawn
   * from the manifest's declared `roles`; empty when the app declares no roles
   * or the user has none. Role meaning is app-specific.
   */
  readonly roles: readonly string[];
  /**
   * Returns true if the user holds any of the given role keys for this app.
   * Pure — it does not consider `isAdmin`. An app that wants admins to bypass
   * role checks should write `user.isAdmin || user.hasRole([...])`.
   */
  readonly hasRole: (roles: string[]) => boolean;
}

/**
 * Client for requesting data from *other* apps (App Services). Non-null only
 * when the app declares one or more `consumes` dependencies. The platform
 * brokers each call — verifying two-sided consent, re-authorizing the user in
 * the provider's own terms, and running the provider's handler with the
 * provider's scoped context. See `docs/apps/app-services.md`.
 */
export interface ServicesClient {
  /**
   * Request data from another app's declared service. Rejects with a
   * `ServiceRequestError` when the dependency isn't declared, the provider
   * doesn't allow this consumer, the user lacks access (audience `"user"`), or
   * the provider handler fails.
   */
  request<T = unknown>(
    providerSlug: string,
    serviceName: string,
    params?: unknown,
  ): Promise<T>;
}

/** Identity of the app that initiated a cross-app service request. */
export interface ServiceCaller {
  appSlug: string;
  /**
   * True when the request comes from an MCP tool. The handler then runs
   * read-only: `db` refuses writes at runtime (its type is unchanged) and only
   * the connector methods declared as reads can be called. Skip a write when
   * this is set, or the call fails with the write refused.
   */
  readOnly?: boolean;
}

/**
 * Context passed to a provider's service handler
 * (`apps/<slug>/services/<name>.ts`). Provider-scoped: `db`/`connectors` are the
 * *provider's*, never the caller's. `user` is the acting user for `audience:
 * "user"` services (the platform has already verified they can access this app)
 * and `null` for `audience: "app"`. `caller` names the requesting app so the
 * provider can apply finer-grained policy.
 */
export interface ServiceContext {
  user: AppContextUser | null;
  connectors: Record<string, BaseConnector>;
  db: ScopedClient | null;
  telemetry: TelemetryClient | null;
  manifest: AppManifest;
  caller: ServiceCaller;
}

/** Identity of the MCP client that initiated a tool call. */
export interface McpCaller {
  kind: "mcp";
  /** The registered OAuth client id. */
  clientId: string;
  /** Self-reported client name from dynamic registration — display only. */
  clientName: string;
}

/**
 * Context passed to an MCP tool handler (`apps/<slug>/mcp/<name>.ts`), invoked
 * by the MixOS MCP server on behalf of a connecting user.
 *
 * Shaped by what a tool is *for* — answering a question:
 *
 *   - `user` is always present (never null). The MCP server runs as the real
 *     connecting user, with this app's roles resolved, and has already verified
 *     they hold a grant for it. Re-authorize in your own terms anyway, exactly
 *     as an API route would; the platform enforces no role policy.
 *   - `db` is READ-ONLY — the mutating verbs are absent from the type and throw
 *     at runtime. A tool reads; it does not act.
 *   - `connectors` are narrowed to the methods each connector declares as
 *     reads. A method declared `mutates`, and anything undeclared (the base
 *     class's `request()` included), throws when called.
 *   - No `notifications` and no `hooks`, for the same reason.
 *   - `services` IS present when the app declares `consumes`: the broker
 *     re-authorizes the user in the provider's own terms, so a tool can reach
 *     another app's data on exactly the same footing as one of this app's own
 *     API routes — no wider. The provider's handler runs read-only too, so a
 *     tool cannot write by asking another app to.
 *
 * See `docs/apps/mcp.md`.
 */
export interface McpToolContext {
  user: AppContextUser;
  connectors: Record<string, BaseConnector>;
  db: ReadOnlyScopedClient | null;
  /** Usage tracking; non-null only when the app declares `telemetry` events. */
  telemetry: TelemetryClient | null;
  /** Cross-app data requests; non-null only when the app declares `consumes`. */
  services: ServicesClient | null;
  manifest: AppManifest;
  caller: McpCaller;
}

/** A global search, run for a signed-in person typing in the ⌘K modal. */
export interface SearchCaller {
  kind: "search";
}

/**
 * Context passed to a search handler (`apps/<slug>/search/<name>.ts`), run by
 * MixOS's global search on behalf of the signed-in person.
 *
 * The MCP tool context's shape, for the same reason: a search answers a
 * question and changes nothing.
 *
 *   - `user` is always present. The platform has already checked they hold
 *     this app. Re-authorize in your own terms anyway — return only the rows
 *     this person could open in your app, by their role.
 *   - `db` is READ-ONLY, and `connectors` are narrowed to their declared reads.
 *   - No `notifications`, `hooks` or `telemetry`: a search runs on every
 *     keystroke a person pauses on.
 *   - `services` is present when the app declares `consumes`, and runs the
 *     provider read-only.
 *
 * See `docs/apps/search.md`.
 */
export interface SearchContext {
  user: AppContextUser;
  connectors: Record<string, BaseConnector>;
  db: ReadOnlyScopedClient | null;
  services: ServicesClient | null;
  manifest: AppManifest;
  caller: SearchCaller;
}

/**
 * The context an app's server code gets for a caller with an identity: the
 * `session` and `signed-in` tiers. A route handler's context carries two more
 * members, which the route pipeline adds per request whichever tier won
 * (`RouteRuntime` in src/lib/apps/route.ts): `signal`, aborted when the caller
 * goes away or the budget runs out, and `connectorErrorResponse(err)`, a failed
 * connector call as the Response the pipeline would send, for a `raw: true`
 * route. Its admin-only fields are included only when `user.isAdmin` is true.
 */
export interface AppContext {
  user: AppContextUser;
  connectors: Record<string, BaseConnector>;
  db: ScopedClient | null;
  notifications: NotificationsClient | null;
  /** Usage tracking; non-null only when the app declares `telemetry` events. */
  telemetry: TelemetryClient | null;
  /** Cross-app data requests; non-null only when the app declares `consumes`. */
  services: ServicesClient | null;
  /**
   * App-scoped settings declared in the manifest under `env` and filled in by an
   * admin. Empty when the app declares none.
   *
   * This is why `process.env` is lint-banned in app code: the raw environment
   * carries the platform's own secrets, and this carries only what the app asked
   * for. `password` values are decrypted here and nowhere else.
   */
  env: AppEnv;
  /**
   * Outbound HTTP, bounded by the manifest's `egress` hostname allowlist and
   * guarded against SSRF — the hostname is checked, then resolved, then every
   * returned address re-checked, with redirects followed manually so each hop
   * repeats both. `null` when the app declares no `egress`.
   *
   * Raw `fetch` is lint-banned in app code so this is the only door. Anything
   * with fixed, admin-configured hosts belongs in a connector instead.
   */
  http: AppHttpClient | null;
  manifest: AppManifest;
  hooks: HookRegistrar;
}

/**
 * Context passed to app API routes that run without a user: the `password`,
 * `key` and `public` tiers, served on the public surface (`/api/p/<slug>/...`)
 * and, for `public`, on `/api/apps/<slug>/...` too. Tenant connectors load
 * normally, since their credentials are deployment-global and do not depend on
 * a visitor identity; a user-scoped connector is left out. A route that accepts
 * one of these tiers gets this context typed into its handler by `defineRoute`,
 * so reading `context.user` without a null check is a type error.
 *
 * A route handler here also gets `signal` and `connectorErrorResponse(err)`
 * from the pipeline (see `AppContext`). With no user, a connector error's
 * admin-only fields are never included.
 */
export interface PublicAppContext {
  user: null;
  connectors: Record<string, BaseConnector>;
  db: ScopedClient | null;
  /** Always null on the public surface — push requires a logged-in sender context. */
  notifications: null;
  /** Usage tracking; non-null only when the app declares `telemetry` events. Records with no user. */
  telemetry: TelemetryClient | null;
  /**
   * Cross-app data requests. Non-null only when the app declares `consumes`.
   * User-less on the public surface, so only `audience: "app"` services are
   * reachable — a public consumer route must do its own authorization before
   * calling one.
   */
  services: ServicesClient | null;
  /**
   * App-scoped settings declared in the manifest under `env` and filled in by an
   * admin. Empty when the app declares none.
   *
   * This is why `process.env` is lint-banned in app code: the raw environment
   * carries the platform's own secrets, and this carries only what the app asked
   * for. `password` values are decrypted here and nowhere else.
   */
  env: AppEnv;
  /**
   * Outbound HTTP, bounded by the manifest's `egress` hostname allowlist and
   * guarded against SSRF — the hostname is checked, then resolved, then every
   * returned address re-checked, with redirects followed manually so each hop
   * repeats both. `null` when the app declares no `egress`.
   *
   * Raw `fetch` is lint-banned in app code so this is the only door. Anything
   * with fixed, admin-configured hosts belongs in a connector instead.
   */
  http: AppHttpClient | null;
  manifest: AppManifest;
  hooks: HookRegistrar;
}

/**
 * Context passed to scheduled job handlers (`apps/<slug>/jobs/<name>.ts`), run
 * by the platform cron scheduler. Like the public context there is no user
 * (`user: null`) and only tenant-scoped connectors are loaded — but unlike the
 * public surface, a job is a trusted server context, so it keeps a real
 * `notifications` client when the app declares the capability.
 */
export interface SystemAppContext {
  user: null;
  connectors: Record<string, BaseConnector>;
  db: ScopedClient | null;
  /**
   * Aborted when the platform gives up on this run (the ~4-minute job timeout).
   * The scheduler records the run as `timeout` and stops waiting either way, so a
   * handler that ignores this keeps burning API quota and writing rows after it's
   * been abandoned — while the next tick starts a second copy alongside it. Any
   * job that loops over external calls should pass it to each of them
   * (`http.fetch(url, { signal })`, or a connector method that takes one), and
   * check `signal.aborted` between iterations, so abandonment actually ends the
   * work.
   * Always present; for non-scheduler callers it's a signal that never aborts.
   */
  signal: AbortSignal;
  notifications: NotificationsClient | null;
  /** Usage tracking; non-null only when the app declares `telemetry` events. Records with no user. */
  telemetry: TelemetryClient | null;
  /**
   * Cross-app data requests; non-null only when the app declares `consumes`.
   * User-less, so only `audience: "app"` services are reachable from a job.
   */
  services: ServicesClient | null;
  /**
   * App-scoped settings declared in the manifest under `env` and filled in by an
   * admin. Empty when the app declares none.
   *
   * This is why `process.env` is lint-banned in app code: the raw environment
   * carries the platform's own secrets, and this carries only what the app asked
   * for. `password` values are decrypted here and nowhere else.
   */
  env: AppEnv;
  /**
   * Outbound HTTP, bounded by the manifest's `egress` hostname allowlist and
   * guarded against SSRF — the hostname is checked, then resolved, then every
   * returned address re-checked, with redirects followed manually so each hop
   * repeats both. `null` when the app declares no `egress`.
   *
   * Raw `fetch` is lint-banned in app code so this is the only door. Anything
   * with fixed, admin-configured hosts belongs in a connector instead.
   */
  http: AppHttpClient | null;
  manifest: AppManifest;
  hooks: HookRegistrar;
}

// ============================================================
// Widget types
// ============================================================

export interface WidgetProps<
  TConfig extends Record<string, unknown> = Record<string, unknown>,
> {
  appSlug: string;
  config: TConfig;
  size: { w: number; h: number };
}

export interface ResolvedConfig {
  [fieldKey: string]: {
    options?: { label: string; value: string }[];
    default?: unknown;
    /**
     * When `false`, the config modal hides this field entirely (the value
     * persists as its default). Use this when a field is irrelevant given
     * current state — e.g. "group by category" when no categories exist.
     */
    visible?: boolean;
  };
}

export interface SidebarItem {
  label: string;
  href: string;
  icon: string;
  order: number;
}

// ============================================================
// Platform hook signatures
// ============================================================

// The core filters an app may register on: the brand hooks. The platform's
// events are `CoreActionMap`, and the provider hooks, which only the platform
// registers on, are `PlatformFilterHookMap`.
export interface FilterHookMap {
  // The brand hooks are BOUNDED: the platform re-validates every result and
  // keeps the previous value when one is not acceptable. They count only when
  // registered from the app's `hooks.ts` and declared under `branding.hooks`
  // in app.json, and never run for a slot the active theme claims. See
  // `src/lib/branding/types.ts` and docs/apps/hooks.md.
  /** The product name on the menu bar, the sign-in page, the tab title and the PWA. Plain text, at most 40 characters. */
  "brand-name": (name: string) => Promise<string> | string;
  /** The mark beside the name in the menu bar. */
  "menu-bar-logo": (logo: BrandLogo | null) => Promise<BrandLogoFilterResult> | BrandLogoFilterResult;
  /** The mark above the name on the sign-in page. */
  "login-logo": (logo: BrandLogo | null) => Promise<BrandLogoFilterResult> | BrandLogoFilterResult;
}

// ============================================================
// The platform's events (core actions)
// ============================================================

/** How someone signed in: `password`, or the name of a sign-in connector. */
export type SignInMethod = string;

/**
 * Why a sign-in was refused. `bad-credentials` covers an unknown email and a
 * wrong password alike, so a listener never learns whether an account exists.
 */
export type SignInFailureReason =
  | "bad-credentials"
  | "rate-limited"
  | "no-account"
  | "email-not-verified"
  | "not-allowed"
  | "identity-in-use"
  | "two-factor-failed"
  | "provider-error";

/**
 * Core actions and what each is fired with. The platform fires them, from the
 * place the thing actually happens, so no path can skip them; an app listens
 * (`hooks.addAction("user-login", …)` in its `hooks.ts`) and can never fire
 * one, so a listener can believe what it hears. Listeners run after the
 * response, each on its own: one that throws or hangs doesn't hold up or
 * break the sign-in, or any other listener.
 *
 * No payload carries a password, a token, a code, a provider profile or an
 * email someone typed.
 */
export interface CoreActionMap {
  /** Someone signed in. `isNewUser` when this sign-in created the account. */
  "user-login": { userId: string; method: SignInMethod; isNewUser: boolean };
  /** A sign-in was refused. No user: the attempt may name nobody. */
  "user-login-failed": { method: SignInMethod; reason: SignInFailureReason };
  "user-logout": { userId: string };
  /** An account was created: by an admin, or by a first sign-in with a provider. */
  "user-created": { userId: string; via: "admin" | SignInMethod };
  "user-identity-linked": { userId: string; provider: string };
  "user-identity-unlinked": { userId: string; provider: string; by: "self" | "admin" };
  "user-two-factor-enabled": { userId: string; method: string };
  "user-two-factor-disabled": { userId: string; method: string; by: "self" | "admin" };
}

// ============================================================
// Provider hooks (platform only)
// ============================================================

/**
 * A way to sign in, as the `sign-in-providers` hook carries it. Only the
 * platform registers on that hook: the built-in password, and each connector
 * that declares `signIn` (src/lib/auth/providers.ts). Whether one is offered
 * is the admin's choice on Admin > Configuration.
 */
export interface SignInProvider {
  /** `password`, or the connector's name, which is also its Auth.js provider id. */
  id: string;
  label: string;
  kind: "password" | "oauth";
  /** The connector's icon URL, for an `oauth` provider that ships one. */
  icon?: string;
}

/** Who a second factor is being set up or checked for. */
export interface TwoFactorSubject {
  id: string;
  email: string;
}

/** What setting up a second factor shows the person. */
export interface TwoFactorEnrollment {
  /** Kept by the platform (sealed, then encrypted) until the first code checks out. */
  secret: string;
  /** For an authenticator app: the `otpauth://` link the QR code carries. */
  uri?: string;
  /** The key, formatted to type by hand. */
  manualKey?: string;
}

/**
 * A second factor, as the `two-factor-providers` hook carries it. The platform
 * registers the authenticator app (src/lib/auth/two-factor/provider.ts).
 */
export interface TwoFactorProvider {
  id: string;
  label: string;
  /** One sentence for the person setting it up. */
  description: string;
  /** Start setting it up: a new secret, and how the person takes it. */
  enroll(subject: TwoFactorSubject, issuer: string): Promise<TwoFactorEnrollment> | TwoFactorEnrollment;
  /**
   * Check a code against a secret. Returns the step it was valid for (a
   * number that only increases), or null. `after` is the last step accepted,
   * so the same code can't be used twice.
   */
  verify(secret: string, code: string, after: number | null): Promise<number | null> | number | null;
}

/** The filters only the platform registers on (`PLATFORM_HOOKS` in ./scope.ts). */
export interface PlatformFilterHookMap {
  "sign-in-providers": (providers: SignInProvider[]) => SignInProvider[] | Promise<SignInProvider[]>;
  "two-factor-providers": (providers: TwoFactorProvider[]) => TwoFactorProvider[] | Promise<TwoFactorProvider[]>;
}

// ============================================================
// Hook callback types
// ============================================================

export type ActionCallback = (...args: unknown[]) => void | Promise<void>;
export type FilterCallback = (value: unknown, ...args: unknown[]) => unknown | Promise<unknown>;

// ============================================================
// HookRegistrar — interface given to apps (actions and filters)
// ============================================================

export interface HookRegistrar {
  /**
   * Listen to one of the platform's events (`CoreActionMap`), or to an app's
   * action. Core events run after the response; see `CoreActionMap`.
   */
  addAction<K extends keyof CoreActionMap>(
    hookName: K,
    callback: (payload: CoreActionMap[K]) => void | Promise<void>,
    priority?: number
  ): void;
  addAction(
    hookName: string,
    callback: ActionCallback,
    priority?: number
  ): void;

  /** Register a callback for a filter hook */
  addFilter<K extends keyof FilterHookMap>(
    hookName: K,
    callback: FilterHookMap[K],
    priority?: number
  ): void;
  addFilter(
    hookName: string,
    callback: FilterCallback,
    priority?: number
  ): void;

  /** Fire an action — execute all registered callbacks */
  doAction(hookName: string, ...args: unknown[]): Promise<void>;

  /** Apply filters — pipe a value through all registered callbacks */
  applyFilters<K extends keyof FilterHookMap>(
    hookName: K,
    value: Parameters<FilterHookMap[K]>[0],
    ...args: unknown[]
  ): Promise<ReturnType<FilterHookMap[K]>>;
  applyFilters<T>(hookName: string, value: T, ...args: unknown[]): Promise<T>;
}
