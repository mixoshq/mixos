/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { BRAND_HOOKS } from "../branding/types";
import type { HookEmit, HookListen } from "../apps/types";
import type { CoreActionMap, FilterHookMap, PlatformFilterHookMap } from "./types";

/**
 * Hook names, and who may use which.
 *
 * A core hook (the brand filters, the platform's events, the provider hooks)
 * has a bare name and belongs to the platform. Every other hook belongs to one
 * app and lives in its namespace, `<slug>:<name>`. A bare name written by an
 * app means its own.
 *
 *   - Firing: an app fires its own hooks and the brand filters, never another
 *     app's, and never a core event or a provider hook. Another app's hook is
 *     that app's event, and only it can say it happened; a core event is the
 *     platform's, for the same reason.
 *   - Provider hooks: the platform's alone, to listen to as well as to fire.
 *   - Listening: its own hooks and core hooks freely; another app's only with
 *     consent on both sides, the listener's `listensTo` and the emitter's
 *     `emits[].consumers`.
 *
 * One module for the runtime (`hook-system.ts`) and the registry generator
 * (`scripts/hook-checks.ts`), so the build and the request apply the same rule.
 * Relative imports only: the generator runs under tsx, outside Next.
 */

/**
 * The platform's events: actions it fires when something happened to a
 * person's sign-in. An app listens to them; only the platform fires them, so
 * a listener can believe one (`./core-events.ts`).
 */
export const CORE_ACTIONS: ReadonlySet<string> = new Set<string>([
  "user-login",
  "user-login-failed",
  "user-logout",
  "user-created",
  "user-identity-linked",
  "user-identity-unlinked",
  "user-two-factor-enabled",
  "user-two-factor-disabled",
] satisfies (keyof CoreActionMap)[]);

/**
 * Hooks only the platform registers on and fires: the ways to sign in and the
 * second factors (src/lib/auth/providers.ts). A new way in is a connector that
 * declares `signIn` and an admin turned on, never an app's listener, so an
 * app's registrar refuses these names outright.
 */
export const PLATFORM_HOOKS: ReadonlySet<string> = new Set<string>([
  "sign-in-providers",
  "two-factor-providers",
] satisfies (keyof PlatformFilterHookMap)[]);

/** All core hook names. These are never prefixed. */
export const CORE_HOOKS: ReadonlySet<string> = new Set<string>([
  ...(BRAND_HOOKS satisfies readonly (keyof FilterHookMap)[]),
  ...CORE_ACTIONS,
  ...PLATFORM_HOOKS,
]);

/**
 * The name a hook is stored under. A core name, or one that already names its
 * namespace (`other-app:thing`), is used as written; any other name is the
 * app's own and gets its slug as a prefix.
 */
export function qualifyHookName(name: string, appSlug: string): string {
  if (CORE_HOOKS.has(name) || name.includes(":")) return name;
  return `${appSlug}:${name}`;
}

/**
 * The app whose namespace a stored name is in: everything before the first
 * `:`. `null` for a core hook, and for a bare name nobody prefixed.
 */
export function hookOwner(name: string): string | null {
  if (CORE_HOOKS.has(name)) return null;
  const colon = name.indexOf(":");
  return colon === -1 ? null : name.slice(0, colon);
}

/** What the consent rule needs from an app's manifest. */
export interface HookWiring {
  slug: string;
  emits: readonly HookEmit[];
  listensTo: readonly HookListen[];
}

/**
 * The other apps' hooks `slug` may listen to, as stored names: each one it
 * declares under `listensTo` whose emitter lists it, or `"*"`, in that hook's
 * `consumers`. The build already refuses a registry where the two disagree;
 * the runtime asks again, as the App Services broker does, rather than trust
 * that the registry it was handed is the one the build checked.
 */
export function consentedListens(
  slug: string,
  apps: readonly HookWiring[],
): Set<string> {
  const allowed = new Set<string>();
  const me = apps.find((a) => a.slug === slug);
  if (!me) return allowed;
  const bySlug = new Map(apps.map((a) => [a.slug, a]));
  for (const dep of me.listensTo) {
    const emit = bySlug.get(dep.app)?.emits.find((e) => e.name === dep.hook);
    if (!emit) continue;
    if (emit.consumers === "*" || emit.consumers.includes(slug)) {
      allowed.add(`${dep.app}:${dep.hook}`);
    }
  }
  return allowed;
}
