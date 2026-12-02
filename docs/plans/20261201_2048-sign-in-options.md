# Sign-in options: provider hooks, connector sign-in, two-factor, and Admin > Configuration

**Status:** implemented, uncommitted (branch `feat/sign-in-options`)
**Scope:** platform — `src/lib/hooks/`, `src/lib/auth/`, `src/lib/connectors/`, `src/app/(auth)/login/`, `src/app/(main)/admin/configuration/` (new), `src/app/(main)/account/`, `src/lib/admin/sections.ts`, `scripts/` (manifest schema, generator checks), `supabase/migrations/0011_sign_in_options.sql`, docs. Two connectors built against it: GitHub sign-in and Google sign-in.

Builds on [Login extensions](20261004_2301-login-extensions.md), which stays the reference for the threat model. Where this plan decides differently, it says so and why.

## Context

Email and password is the only way into MixOS. The goal: connectors that let people sign in with GitHub, Google, an SSO provider and more; second-factor providers; and one admin page where an admin decides which ways in are offered, in what order, who may get a new account by signing in, and who must use a second factor.

What exists: a hook bus with app-scoped hooks and three bounded core filters (the brand hooks), attributed registrations, per-dispatch activation (`src/lib/hooks/`). Auth.js v5 with a per-request config factory, the credentials provider, JWT sessions with `session_version` revocation (`src/lib/auth/config.ts`). Connector OAuth with PKCE and sealed state (`src/lib/connectors/oauth.ts`).

## Decisions (confirmed with the user 2026-12-01)

| Question | Decision |
|---|---|
| How many sign-in options | At least one must stay on. Any of them can be turned off, password included. |
| Lockout | Turning an option off is refused when no admin could sign in afterwards: an admin can sign in with password when they have one, and with a provider when they have linked it. |
| New accounts from a provider sign-in | An admin setting: only existing accounts, anyone, or only emails at listed domains. |
| Linking | People link and unlink providers from their Account page. |
| Two-factor | Admin checkboxes: require for users, require for admins, either or both. Asked after a **password** sign-in only. |
| Connectors to build | GitHub and Google. |
| Order | Admin drags the options into the order the sign-in page shows them. |
| Provider settings | Client id and secret live in the connector's own settings (Admin > Connectors), not on the Configuration page. |

### Decided here

| Question | Choice | Why |
|---|---|---|
| Matching a first provider sign-in to an existing account | By the provider's **verified** email, for accounts that are not admins. An admin account is only ever reached through a provider the admin linked while signed in. | The user asked for "existing users can sign in". Matching on a verified email is what makes that work without each person linking first. Admin accounts are the ones an email-takeover would be worth most against, and linking makes "which admins can sign in this way" an exact question for the lockout rule. |
| An unverified provider email | Never matches an account, and never creates one. | An unverified email is a claim, not an identity. |
| Identity key | `(provider, subject)` in `user_identities`, written the first time a provider sign-in reaches an account. The email is used only to find the account the first time. | A changed provider email must not move an identity, and must not lose it. |
| Where providers come from | Connectors that declare `signIn` in `connector.json`. The platform registers each one on the `sign-in-providers` core hook, beside the built-in password provider. Apps cannot register on it. | The one thing that opens a new way in is a declared provider an admin enabled ([login extensions](20261004_2301-login-extensions.md#locked)). |
| The built-in second factor | An authenticator app (TOTP, RFC 6238), registered on `two-factor-providers` the same way. | Checkboxes that require a second factor need at least one to exist. |
| Who verifies OAuth | Auth.js: state, PKCE, nonce, ID token. The connector supplies the profile for a non-OIDC provider through `signInIdentity()`, a platform-only method like `testConnection()`. | Unchanged from the earlier plan. |
| Second factor and the session | No session exists until the second factor is checked. After a correct password the credentials provider sets a sealed, 10-minute ticket cookie and refuses with `two_factor_required`; a second credentials provider, `two-factor`, opens the ticket, checks the code and only then returns the user. | A "half signed-in" session would need every session reader to know about it. |
| A provider that stops working | When every enabled option is unusable (its connector removed, switched off or unconfigured), password sign-in is offered again. | Otherwise nobody, admins included, can ever sign in again without database access. |

## Design

### Core hooks

`src/lib/hooks/types.ts` gains:

**Provider filters**, platform-registered only (`PLATFORM_ONLY_HOOKS`): an app's registrar refuses them.

| Hook | Value |
|---|---|
| `sign-in-providers` | `SignInProvider[]`: `{ id, label, kind: "password" \| "oauth", icon?, connector? }` |
| `two-factor-providers` | `TwoFactorProvider[]`: `{ id, label, description, enroll(user), verify(user, secret, code) }` |

**Events** (core actions). Apps listen; apps cannot fire a core action (the registrar refuses, and the generator's scan finds it).

| Hook | Payload |
|---|---|
| `user-login` | `{ userId, method, isNewUser }` |
| `user-login-failed` | `{ method, reason }` |
| `user-logout` | `{ userId }` |
| `user-created` | `{ userId, via }` |
| `user-identity-linked` / `user-identity-unlinked` | `{ userId, provider }` |
| `user-two-factor-enabled` / `user-two-factor-disabled` | `{ userId, method, by }` |

No passwords, tokens, codes, raw profiles or attempted emails in any payload. Observers run after the response (`after()`), each caught and logged, so a slow or throwing listener can't block or break sign-in.

### A connector that signs people in

```jsonc
// connector.json
"signIn": {
  "label": "GitHub",
  "protocol": "oauth2",
  "authorizeUrl": "https://github.com/login/oauth/authorize",
  "tokenUrl": "https://github.com/login/oauth/access_token",
  "scopes": ["read:user", "user:email"]
}
```

```jsonc
"signIn": {
  "label": "Google",
  "protocol": "oidc",
  "issuer": "https://accounts.google.com",
  "scopes": ["openid", "email", "profile"]
}
```

- `oidc`: the profile is the verified ID token's claims: `sub`, `email`, `email_verified`, `name`.
- `oauth2`: the connector implements `signInIdentity()`, which the platform calls with the sign-in's access token and which returns `{ subject, email, emailVerified, name }`. It is platform-only, like `testConnection()`: never in `telemetry`, never reachable from an app.
- The client id and secret are ordinary `credentialFields` (`clientId`, `clientSecret`), saved on Admin > Connectors.
- The redirect URI is `<origin>/api/auth/callback/<connector>`, shown on the connector's `showRedirectUri` step.
- The connector is the Auth.js provider id. `password` and `two-factor` are reserved names.

### Settings: `platform_settings.authentication`

One JSON value, validated with zod on read and on write:

```ts
{
  methods: { id: string; enabled: boolean }[];   // order = sign-in page order; "password" is one id
  newAccounts: { mode: "existing" | "anyone" | "domains"; domains: string[] };
  twoFactor: { requireForUsers: boolean; requireForAdmins: boolean };
}
```

Absent: password only, existing accounts only, no second factor required. That is today's behaviour.

**Effective options** = the saved order, filtered to options that are enabled and usable (password always usable; a connector only while it is in the build, switched on, and has its client id and secret), plus any usable provider the settings don't name yet, which shows up last and off. If that leaves nothing, password.

### Data model: `0011_sign_in_options.sql`

```sql
create table public.user_identities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  provider text not null,
  subject text not null check (length(subject) between 1 and 255),
  email text,
  created_at timestamptz not null default now(),
  last_login_at timestamptz,
  unique (provider, subject),
  unique (user_id, provider)
);

create table public.user_two_factor (
  user_id uuid primary key references public.users(id) on delete cascade,
  method text not null,
  encrypted_secret text not null,
  last_used_step bigint,
  created_at timestamptz not null default now()
);
```

RLS enabled on both; `platform_schema_version` set to `11`, last. TOTP secrets are encrypted with the connector key's sibling `USER_OAUTH_ENCRYPTION_KEY` (both are per-user secrets at rest). `last_used_step` refuses a code that has already been used.

### Sign-in flow

1. **Password.** `authorize()` checks the password as today. If the user has a second factor, or the policy requires one for their role, it seals a ticket `{ userId, exp, enroll?: secret }` into `mixos_two_factor` and throws `TwoFactorRequired`. The login card swaps to "Enter the code from your authenticator app", or for a required but unenrolled user, a QR code to scan first.
2. **Second factor.** `signIn("two-factor", { code })`: the ticket opens, hasn't expired, a per-user limiter allows the attempt, and the provider verifies the code. On enrolment it saves the factor. The ticket cookie is cleared; the user is returned; the session is minted.
3. **Provider.** `signIn(<connector>)` → provider → `/api/auth/callback/<connector>` → `callbacks.signIn`:
   - **Link intent** (a sealed 10-minute cookie minted by the Account page's server action, for the same signed-in user): link the identity, redirect to `/account`, keep the current session.
   - **Known identity**: that user.
   - **Verified email of a non-admin account**: that user; the identity is recorded.
   - **Otherwise** the new-accounts setting decides: create an account (verified email only; domain-checked when `domains`), or refuse with `no-account`.
   - The resolved id is written onto `user.id`, which Auth.js hands the jwt callback unchanged, so `token.sub` is set by the existing line. `token.authMethod` records the method.
4. **Every later session resolution.** When `authMethod` is a provider that is no longer an effective option, the session ends.

### Lockout rule (server-side, on every save)

The saved settings must leave at least one enabled option, and at least one admin who can sign in with an enabled option: `password` and the admin has a `password_hash`, or a provider the admin has linked. The Configuration page shows the same answer before the click, as a reason beside the disabled switch.

### Admin > Configuration

New section under Administration, after Analytics: `/admin/configuration`. One card today, **Authentication**:
- **Sign In Options**: a drag-to-reorder list (`useListReorder`), each row with the option's icon, name, a status line ("Needs setup on Connectors" with a link, "2 admins can use this") and a switch.
- **New accounts**: three radio options; the domain list is a comma-separated input under the third.
- **Two-factor authentication**: two checkboxes, Users and Admins, and which second-factor methods exist.

Every save is `requireAdmin()` and `recordAdminAction("auth.configure", …)`.

### Account page

A **Sign-in methods** card: password (set or not), each enabled provider with Link / Unlink, and **Two-factor authentication** with Set up / Remove. Unlink is refused when it would leave the person no enabled way in. Removing the second factor is refused while the policy requires one for them. Unlinking bumps `session_version`.

Admin > Users gets **Reset two-factor** in the user dialog, for someone who lost their device.

## File-level changes

- `supabase/migrations/0011_sign_in_options.sql`
- `src/lib/hooks/types.ts`, `scope.ts`, `hook-system.ts`: provider filters, core actions, platform-only and core-action firing refused for apps; `notify()` for observers.
- `src/lib/auth/settings.ts` (new): read/validate/save `authentication`; effective options; lockout rule.
- `src/lib/auth/providers.ts` (new): the provider registry (`sign-in-providers`, `two-factor-providers`); Auth.js provider composition from connectors.
- `src/lib/auth/identities.ts` (new): lookup, resolve-or-provision, link, unlink, link intent.
- `src/lib/auth/two-factor/` (new): `totp.ts`, `ticket.ts`, `store.ts`, `provider.ts`.
- `src/lib/auth/config.ts`: providers, `signIn`/`jwt` callbacks, `pages.error`, events.
- `src/lib/connectors/types.ts`, `scripts/manifest-schemas.ts`, generator checks: `signIn`.
- `src/app/(auth)/login/`: provider buttons, second-factor step, error messages.
- `src/app/(main)/admin/configuration/` (new), `src/components/admin/configuration/` (new), `src/lib/admin/sections.ts`.
- `src/app/(main)/account/page.tsx`, `src/components/account/sign-in-methods.tsx` (new), `src/lib/account/sign-in-actions.ts` (new).
- `docs/connectors/sign-in.md` (new), `docs/apps/hooks.md`, `connectors/AGENTS.md`, `docs/security-architecture.md`.

## Verification

1. Unit: settings validation and the lockout rule; TOTP against the RFC 6238 vectors; ticket seal/open/expiry; identity resolution (known identity, verified email, admin email, unverified, each new-accounts mode); hook system refuses an app registering a provider hook or firing a core action.
2. `npm run typecheck`, `npm run lint`, `npm test`, the generator with both connectors.
3. Against the local stack: turn password off with no admin linked (refused); link GitHub as admin, turn password off (allowed), sign out, sign in with GitHub; Google sign-in as a new person under each new-accounts mode; require 2FA for admins, sign in with password, enrol, sign out, sign in with the code; a used code refused; Account page unlink rules.

## As built

- The connectors are `connectors/github-sign-in-4e721e25/` (`oauth2`, `signInIdentity()` reads `GET /user` and `GET /user/emails`) and `connectors/google-sign-in-3850a743/` (`oidc`). Both verify their client ID and secret by exchanging a code that can't exist: the provider refuses the code when it accepts the client, and the client when it doesn't.
- `HttpConnector` sends a sign-in connector's `oauth_access_token` credential as the bearer, so `signInIdentity()` uses `this.request()` and hand-rolls no header. The platform puts the sign-in's token there and nowhere else.
- Connector JSON Schema v1 gained the optional `signIn`, with `since` set back to "unreleased", following the earlier exceptions in `scripts/json-schemas.ts`.
- Added the `uqr` dependency (MIT, no dependencies) for the QR code.
- The sign-in page shows the code step whenever a ticket cookie is open; "Sign in as someone else" drops it.
- Verified in a browser against a throwaway Postgres: the options page and its lockout guard, drag to reorder, the sign-in page order, the authorize redirects to GitHub and Google (PKCE, state, and for Google the nonce), 2FA enrolment at sign-in, a reused code refused, password off and the credentials endpoint refusing it, and the full GitHub round trip (with GitHub's endpoints stubbed in the server) for each account-matching case, linking and unlinking from the Account page, and a provider session ending when the provider is switched off.

## Out of scope, next

- A connector supplying a **second factor** (SMS, push). The hook and provider contract are in; the `connector.json` declaration for one waits for the first such connector.
- App **gates** on sign-in (`user-can-login`), and the `authHooks` declaration they need.
- Recovery codes. Admin reset covers a lost device for now.
- Guarding Admin > Connectors' own on/off switch and Remove with the lockout rule. If the last provider admins can use is switched off there, password sign-in comes back (effective options never go empty), so nobody is locked out, but the admin isn't warned first.
- A real round trip against GitHub and Google with real OAuth apps: needs credentials only the user can create.
