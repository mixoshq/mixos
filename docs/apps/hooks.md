# Hooks

## Hook Scoping

Hooks are scoped by the app's folder name using a `:` separator. Core platform hooks use hyphens and are never prefixed (e.g., `brand-name`). App hooks are automatically prefixed with the folder name of your app.

- **Core hooks** (the [brand hooks](#brand-hooks), such as `brand-name`) — no prefix, accessible to all apps
- **App hooks** — auto-prefixed with your app folder name. `doAction("ready")` in `apps/_example` fires as `_example:ready`
- **Listening across apps requires two-sided consent.** An emitter declares who may listen; a listener declares what it listens for. Both halves are build-enforced and default-deny.
- **Firing** — apps can only fire their own custom hooks and core hooks. Another app's hook, named in full, is refused: the build skips an app that fires one by a literal name, and the registrar throws on one built at runtime

## Cross-app hooks: two-sided consent

Without consent, any app could `addAction("other-app:thing", fn)` with the full
prefixed name and observe another app's events. So a *push* needs two-sided
consent, as a *pull* through [App Services](app-services.md) does, and the shape
is deliberately the same:

```jsonc
// apps/emitter/app.json — the emitter names its consumers
"emits": [
  { "name": "thing-happened", "description": "A thing happened.", "consumers": ["reporting"] }
]
```

```jsonc
// apps/reporting/app.json — the listener declares the dependency
"listensTo": [{ "app": "emitter", "hook": "thing-happened" }]
```

A `listensTo` entry the emitter does not allow fails the build, naming the app
and the hook. The build also reads every `addAction` and `addFilter` call in
your app's source. If one listens to another app's hook with no `listensTo`
entry, the build skips your app and names the file and line: the app is left
out of the registry, and a Registry install of it is rejected. A hook name built
at runtime is checked when it is registered: the registrar throws.
`"consumers": "*"` opens a hook to any app that declares the dependency — still
a declaration, just a broad one.

This applies to **cross-app** hooks only. An app firing and listening to its own
hooks needs no declaration, and a core hook needs none here: the brand hooks are
declared under `branding` instead (see [Brand hooks](#brand-hooks)).

## The hook entrypoint: `hooks.ts`

An app may ship `apps/<slug>/hooks.ts`, default-exporting a function that takes
a registrar:

```ts
// apps/my-app/hooks.ts
import type { HookRegistrar } from "@/lib/hooks";

export default function register(hooks: HookRegistrar) {
  hooks.addFilter("brand-name", () => "Acme Workspace");
}
```

The platform imports every app's entrypoint before it dispatches a hook that
needs one, and calls it with a registrar attributed to your app. A listener
registered from a route instead, through `context.hooks`, exists only after that
route has run in the same server process, and is added again each time it runs.
In development, saving an existing `hooks.ts` replaces your registrations on the
next request. Adding `hooks.ts` for the first time, or changing `branding` in
`app.json`, changes the generated registry, so restart `npm run dev`, which
regenerates it.

`hooks.ts` runs server-side and imports from the same list as the rest of the
app (see [What an app can import](./architecture.md#what-an-app-can-import)): no
connectors, no database.

**Brand hooks must be registered here.** The other hooks can still be
registered elsewhere for now.

## Using Hooks in Your App

Register listeners in `hooks.ts`, and fire hooks from server code with
`context.hooks`. Both are registrars attributed to your app, which is what
prefixes your hook names and checks cross-app consent. The hook system itself
is not app code's to import: `@/lib/hooks` belongs to no app and can make a
registrar for any of them, so the build refuses it at runtime.
`import type { HookRegistrar } from "@/lib/hooks"` is fine. A registrar has four
methods:

- `hooks.addAction(name, callback, priority?)` — register a callback for an action hook
- `hooks.addFilter(name, callback, priority?)` — register a callback for a filter hook
- `hooks.doAction(name, ...args)` — fire an action, executing all registered callbacks
- `hooks.applyFilters(name, value, ...args)` — pipe a value through all registered filter callbacks

```ts
// apps/my-app/hooks.ts
import type { HookRegistrar } from "@/lib/hooks";

export default function register(hooks: HookRegistrar) {
  // Listen to your own hook (stored as "my-app:ready")
  hooks.addAction("ready", async () => {
    console.log("[my-app] ready");
  });

  // Listen to another app's hook: the full name, declared under listensTo
  hooks.addAction("other-app:data-updated", async (data) => {
    console.log("other-app updated:", data);
  });
}
```

```ts
// In an API route or a job
await context.hooks.doAction("ready"); // fires "my-app:ready"
```

Your listeners run only while your app is active. That is checked each time a
hook fires, so deactivating an app stops its listeners from the next request.
`hooks.ts` itself is loaded only once the app is active, on the first request
after an admin activates it. The same goes while your app's own migrations are
behind this build: its listeners don't run, and `hooks.ts` loads once they
have been applied.

## Available Core Hooks

The core filters an app can register on are the brand hooks. The platform also
fires its own events, which an app can listen to but never fire.

| Name | Description | Args |
| --- | --- | --- |
| `brand-name` | The product name in the menu bar, on the sign-in page, in the tab title and as the installed PWA's name. **Bounded**, see [Brand hooks](#brand-hooks). | `name: string` |
| `menu-bar-logo` | The mark beside the name in the menu bar. **Bounded.** | `logo: { src, width, height } \| null` |
| `login-logo` | The mark above the name on the sign-in page. **Bounded.** | `logo: { src, width, height } \| null` |

## The platform's events

The platform fires these when something happens to someone's sign-in, from the
place where it happens, so no path skips them. Listen in your `hooks.ts`:

```ts
export default function register(hooks: HookRegistrar) {
  hooks.addAction("user-login", ({ userId, method, isNewUser }) => {
    // method: "password", or the sign-in connector's name
  });
}
```

| Name | Payload |
| --- | --- |
| `user-login` | `{ userId, method, isNewUser }` |
| `user-login-failed` | `{ method, reason }`. `reason` is `bad-credentials` for an unknown email and a wrong password alike, so a listener never learns whether an account exists. |
| `user-logout` | `{ userId }` |
| `user-created` | `{ userId, via }`. `via` is `admin`, or the connector a first sign-in came through. |
| `user-identity-linked` / `user-identity-unlinked` | `{ userId, provider }`, plus `by` on unlink |
| `user-two-factor-enabled` / `user-two-factor-disabled` | `{ userId, method }`, plus `by` on disable |

- **Only your `hooks.ts` counts.** A listener added through `context.hooks`
  would be added again on every request that ran the line, so it is ignored.
- **They run after the response.** Sign-in never waits on a listener. Each
  listener runs on its own: one that throws is logged, one that runs longer
  than five seconds is left behind, and the others run either way.
- **You can't fire one.** `doAction("user-login", …)` throws, and the build
  skips an app whose source does it. Only the platform says a sign-in happened.
- **No secrets.** No payload carries a password, token, code, provider profile
  or typed email.

The ways to sign in (`sign-in-providers`) and the second factors
(`two-factor-providers`) are hooks too, but only the platform registers on
them. A new way to sign in is a connector that declares `signIn`
([Sign-in connectors](../connectors/sign-in.md)), never an app's listener.

## Brand hooks

`brand-name`, `menu-bar-logo` and `login-logo` let an app change what the
install calls itself and the marks beside that name. They reach every user,
signed in or not, so they are tighter than an ordinary filter.

**Declare them.** List the hooks in `app.json` with a reason. The admin sees it
on the app's details dialog before activating it:

```jsonc
"branding": {
  "hooks": ["brand-name", "menu-bar-logo"],
  "reason": "Brands this install as Acme for the Acme rollout.",
  "logos": ["branding/acme-mark.png"]
}
```

The build fails on any of these:
- a brand hook registered anywhere but `hooks.ts`;
- a brand hook registered there but not declared;
- a hook declared but never registered;
- a logo that is not a `.png`, `.jpg` or `.webp` directly under `branding/`.

**Return what the platform accepts.** After each filter the platform
re-validates the result. If the result is not acceptable, the platform keeps the
previous value and logs a warning:

| Hook | You may return |
| --- | --- |
| `brand-name` | A string of 1–40 characters on one line. |
| `menu-bar-logo`, `login-logo` | `null` to show no mark; the value you were given, to pass; or the `file` of one of **your own** declared logos, e.g. `"branding/acme-mark.png"`. |

There is no way to return a URL. Every mark on the sign-in page is a file the
build published, at its measured size.

**Every slot has one second, shared.** All of a slot's filters together get one
second per request. A filter that throws, or is still running when the second
runs out, is skipped. So is any filter after it. The platform logs each distinct
problem once per process, and again after a `hooks.ts` is reloaded.

**One bad request does not change the brand.** If any filter for a slot failed
on a request, the platform serves the last value that slot resolved to without
a failure, as long as the theme and the active apps are the same. A filter that
fails every time never sets that value, so its result is at least consistent.
The same applies when the database can't be reached to check which apps are
active.

**Each page runs only the filters it needs.** The sign-in page never runs a
`menu-bar-logo` filter. Signed-in pages run `login-logo` only while the welcome
tour is showing.

```ts
// apps/my-app/hooks.ts
export default function register(hooks: HookRegistrar) {
  hooks.addFilter("brand-name", () => "Acme Workspace");
  hooks.addFilter("menu-bar-logo", () => "branding/acme-mark.png");
}
```

**The theme comes first.** Each slot resolves on its own:

1. If the active theme's `theme.json` claims the slot under `branding`, the
   theme's value is used and no app filter runs for that slot.
2. Otherwise the filters of **active** apps run in a fixed order: by priority,
   then by app slug. They start from "MixOS" for the name and from the theme's
   `assets.logo` for both marks. Each filter gets the previous one's value, so
   when two apps filter the same slot, the last one's value is shown. The Apps
   admin page warns when more than one active app filters a slot.

A mark keeps its own aspect ratio. It is drawn 23px high in the menu bar (at most
160px wide) and 69px high on the sign-in page (at most 240px wide).

## App Hooks

Registered apps may expose their own hooks. The registry auto-counts `.doAction(...)` and `.applyFilters(...)` calls in your source and populates `hookCounts` on the manifest. App hooks are always prefixed with the app slug, e.g. `my-app:<action-name>`.
