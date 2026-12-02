# Sign-in connectors

A sign-in connector lets people sign in to MixOS with another service: "Continue with GitHub", "Continue with Google", a company's SSO. It declares `signIn` in `connector.json`. Once an admin saves its client ID and secret on **Admin > Connectors** and turns it on under **Admin > Configuration > Authentication**, the sign-in page offers it, in the order the admin chose.

A sign-in connector does one thing: say who signed in. It reads no data for apps, and apps can call nothing on it. A service you want both to sign in with and to read data from is two connectors, each with its own OAuth client, grant and consent.

## The manifest

OpenID Connect, where the provider has an issuer with a discovery document:

```jsonc
"auth": { "strategy": "none", "credentialKeys": ["clientId", "clientSecret"] },
"credentialFields": [
  { "key": "clientId", "label": "Client ID", "type": "text" },
  { "key": "clientSecret", "label": "Client secret", "type": "password" }
],
"telemetry": [],
"signIn": {
  "label": "Google",
  "protocol": "oidc",
  "issuer": "https://accounts.google.com",
  "scopes": ["openid", "email", "profile"]
}
```

OAuth 2.0 without OpenID Connect, where the profile comes from the provider's API:

```jsonc
"http": { "baseUrl": "https://api.github.com", "hosts": ["github.com"] },
"signIn": {
  "label": "GitHub",
  "protocol": "oauth2",
  "authorizeUrl": "https://github.com/login/oauth/authorize",
  "tokenUrl": "https://github.com/login/oauth/access_token",
  "scopes": ["read:user", "user:email"]
}
```

The build holds a sign-in connector to these rules:

- `auth.strategy` is `none`. The connector authenticates as nothing of its own.
- `credentialFields` has `clientId` and `clientSecret`. The platform hands both to Auth.js.
- For `oidc`: `issuer` is set; `authorizeUrl` and `tokenUrl` are not; and `scopes` include `openid` and nothing beyond `email` and `profile`.
- For `oauth2`: `authorizeUrl` and `tokenUrl` are set.
- Exactly one `setup.steps` entry sets `showRedirectUri`. For a sign-in connector the dialog shows `<origin>/api/auth/callback/<registryId>`, Auth.js's callback, to register with the provider.
- It isn't `userScoped`, takes no webhooks, and has no method that `mutates`.

`label` is the provider's name as the button says it: "Continue with `label`".

## The class

Every connector implements `testConnection()`. A provider usually can't confirm a client secret without someone signing in, but most will exchange an authorization code. Given a code that can't exist, the provider refuses the code when it accepts the client, and refuses the client when it doesn't, so the two errors tell the cases apart. Both connectors in this repository work this way, and nothing is ever granted.

An `oauth2` connector also implements `signInIdentity()`. Only the platform calls it, once per sign-in, on an instance initialized with that sign-in's access token. `HttpConnector` sends the token as the bearer, so `this.request()` reads the API as the person who just signed in:

```ts
async signInIdentity(): Promise<SignInIdentity> {
  const user = await this.requestBody("/user", {}, { schema: GitHubUser });
  const emails = await this.requestBody("/user/emails", {}, { schema: z.array(GitHubEmail) });
  const primary = emails.find((e) => e.primary && e.verified) ?? null;
  return { subject: String(user.id), email: primary?.email ?? null, emailVerified: primary !== null, name: user.name ?? user.login };
}
```

Like `testConnection()`, it is never listed in `telemetry` and no app can reach it. An `oidc` connector doesn't implement it: the person comes from the ID token Auth.js has already verified (`sub`, `email`, `email_verified`, `name`).

What it returns, and what the platform does with each field:

| Field | Rule |
|---|---|
| `subject` | The provider's stable id for the account: a numeric user id, an OIDC `sub`. Never an email or a username, which can change hands. Required, at most 255 characters; a sign-in without one fails. |
| `email` | Used once, to find an existing account on the first sign-in. |
| `emailVerified` | True only when the provider says it checked the address. An unverified email matches nothing and creates nothing. |
| `name` | The display name of an account the sign-in creates. |

## What the platform does

Auth.js runs the round trip with PKCE and `state`, and for OIDC a `nonce` and full ID-token verification. Then the platform decides who the person is:

1. **An identity already linked** (`user_identities`, keyed by connector and subject) signs in as that account.
2. **A verified email** that belongs to an existing account that isn't an admin's links the identity to that account and signs in. An admin account is reached only through a provider the admin linked while signed in, on their Account page.
3. **No account:** the admin's **New accounts** setting decides whether one is created: never, for anyone, or only for emails at listed domains. A created account is never an admin's and has no password. `ALLOWED_EMAIL_DOMAINS` still applies.
4. **Otherwise** it's refused, and the sign-in page says why without saying whether an account exists.

The provider's tokens are discarded once the person is known. A session from a provider ends when the admin switches that provider off, or when the person unlinks it.

## Hooks

Sign-in options are offered through `sign-in-providers`, and second factors through `two-factor-providers`. Both are core filters that only the platform registers on, for the built-in password, each sign-in connector, and the authenticator app. An app can't add a way in. An app can listen to the platform's sign-in events (`user-login`, `user-login-failed`, `user-logout`, `user-created`, the identity and two-factor events); see [Hooks](../apps/hooks.md#the-platforms-events).

## Two-factor authentication

A second factor is asked for after a **password** sign-in only. A provider sign-in relies on that provider's own protection. The admin chooses whether it's required for users, for admins, or both. Anyone can turn it on for themselves on their Account page. The built-in method is an authenticator app (TOTP).
