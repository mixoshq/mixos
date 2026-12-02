# /mixos connector

You are creating or modifying a connector under `connectors/`.

## Write a plan first (before any code)

For anything beyond a trivial one-line tweak, **write a build plan to `connectors/<slug>/plans/YYYYMMDD_HHMM-<plan-name>.md`** before editing code — the plan lives **inside the connector it describes**, so it travels with the code. Cover: **Context** (why this change), **Decisions** (anything locked with the user), **Structure** (the file-level changes — `connector.json`, `index.ts`), **Operations** (see below), and **Verification** (how you'll prove it works). Get it reviewed when the change is non-trivial.

**Operations: build to the provider's API, not to one app.** A connector mirrors its provider, and apps decide what to do with it; that is what lets the next app use it unchanged ([the contract](connectors/AGENTS.md#the-contract-a-connector-mirrors-its-provider)). So the plan lists, from the provider's API reference, every operation on each resource the connector will touch, reads and writes alike, and maps each to one method with the `operation` it calls. A request phrased as one app's need ("our dashboard needs the totals") names the resources to cover, not the methods to write. Writes are declared `"mutates": true` and ship off: an admin allows them per install.

**Changing an existing connector:** say which kind of change it is. A new operation, an optional parameter or a new field in a result is a new **minor** version. Removing or renaming a method, changing what one takes or returns, or making a read into a write is a new **major** version, and every app that names the old one must be checked against it. A bug fix that changes neither is a **patch**. Set `version` in `connector.json` accordingly. An app's request alone is never a reason to reshape a method.

- **Creating a new connector?** Run `npm run new -- connector <name> --plan` first: it mints the id and makes `connectors/<name>-<id>/plans/`, for the plan, before `connector.json`. Then `npm run new -- connector <name>-<id>` (with `--oauth` for the OAuth template) fills it.
- **Read the existing plans in that folder first** when modifying a connector — especially the auth strategy and failure-mapping decisions, which are the expensive ones to get wrong twice.
- **Changing the connector base layer** (`src/lib/connectors/`, the retry/backoff/auth machinery shared by every connector) is a *platform* plan and goes to `docs/plans/` instead.

See [`docs/plans/README.md`](docs/plans/README.md) for the full convention.

## Required reading (do this first, in order)

1. [connectors/AGENTS.md](connectors/AGENTS.md) — hard invariants and the guide index.
2. The four guides it links, in order:
   - [docs/connectors/architecture.md](docs/connectors/architecture.md)
   - [docs/connectors/implementation.md](docs/connectors/implementation.md)
   - [docs/connectors/usage-in-apps.md](docs/connectors/usage-in-apps.md)
   - [docs/connectors/credentials.md](docs/connectors/credentials.md)
   - [docs/connectors/telemetry.md](docs/connectors/telemetry.md) — declaring which connector methods to auto-instrument
   - [docs/connectors/registry-ux.md](docs/connectors/registry-ux.md) — **the admin experience the manifest builds.** Read this before writing `setup`
   - [docs/connectors/scopes.md](docs/connectors/scopes.md) — reading a provider's permissions in its own words
3. Authoritative types: [src/lib/connectors/types.ts](src/lib/connectors/types.ts).
4. For reference shape, read the Gmail connector at [italianst4/mixos-connector-gmail](https://github.com/italianst4/mixos-connector-gmail) — the worked example for all of it: a scraped scope page, a three-step provider guide with inline links and emboldened values, and a redirect URI placed on the step that registers it.
5. If updating an existing connector, read its current files before proposing edits.

Do not infer conventions from surrounding code alone, and do not guess based on training data.

## Build the configuration experience, not just the client

A connector is not finished when it can call an API. It is finished when an
admin who has never heard of the service can configure it without leaving the
dialog.

**Two surfaces are yours. The rest is not.** The registry renders the same
three-tab dialog for every connector — Details, Configure, Usage Logs — and you
do not design, choose or reorder them. **Details and Usage Logs need no
authoring at all**: dependency counts come from other apps' manifests,
permissions from the manifest's own scope catalogue, status from the credential row, and the log from
telemetry you already declare. What you write is:

1. **`setup`** — the Configure wizard's provider-side steps.
2. **`auth.scopesUrl`** — the page the permissions list is read from.

Wanting to reshape Details or Usage Logs for one connector is a platform change
and a `docs/plans/` plan, never a manifest workaround.

These fields are required and the build rejects a connector without them:

| Field | What it drives |
| --- | --- |
| `icon` | The registry tile. Written as a full path — `"assets/icon.svg"`. Square, ≥512x512 for raster; a `viewBox` for SVG |
| `setup.title` | The provider-side step's name — "Create a Google Cloud OAuth app" |
| `setup.steps[]` | What the admin does in the provider's console |
| `auth.scopesUrl` | The page the permissions list is read from. Not needed when `auth.strategy` is `none`: a public API has no permissions to list |

Three-legged OAuth also requires `showRedirectUri` on **exactly one** step.

### Scopes refresh

`auth.scopes` is the provider's whole documented catalogue, each entry flagged
with whether this connector asks for it:

```jsonc
"scopes": [
  { "scope": "…/records.readonly", "description": "View your records and settings",
    "access": "read",  "requested": true },
  { "scope": "…/records.modify",   "description": "Create, edit and delete your records",
    "access": "write", "requested": false }
]
```

**The refresh is the only thing that writes it.** When a user asks for a scopes
refresh, or when you add `auth.scopesUrl` to a new connector:

```
npx tsx scripts/check-scopes.ts <name>            # report only — read this first
npx tsx scripts/check-scopes.ts <name> --write    # rewrite auth.scopes in place
npx tsx scripts/generate-project-registry.ts      # pick the change up
```

Then **show the user the diff**. That diff is the whole point of keeping the
catalogue in the manifest: a provider quietly adding a write scope is something
a human should see, and there is no admin-facing Refresh button that could
introduce it behind everyone's back.

Two rules the refresh follows, and you must not work around:

- **It preserves `requested`.** Refreshing the catalogue never changes what the
  connector asks for. Adding a scope to the request is a **hand edit**, and it
  is a security decision — invariant 17, minimum scopes only. Say so in the PR.
- **It keeps a requested scope the page no longer documents** rather than
  dropping it. Silently un-requesting a scope the connector needs would break
  authorization at the next reconnect; a provider reorganising their docs is not
  consent to change what we ask for. The script warns instead.

When the provider's docs say one scope **includes** others ("`data:read_write`
includes `task:add` and `data:read`"), add them by hand to the broader entry:
`"includes": ["task:add", "data:read"]`. The provider may name only the broader
scope in its grant, and without `includes` the narrower one reads Refused, and
every method needing it "Scope refused" on the Methods tab, though it works. The
refresh keeps `includes`, as it keeps `requested`. See
[Scopes](docs/connectors/scopes.md#a-scope-that-includes-others).

Read the output. "14 scopes parsed" is not the test — whether the descriptions
are English sentences and the read/write split looks right is the test.

### Getting the icon

Find the provider's logo — their brand or press page, their own docs, or a
favicon at a usable size — then:

```
npx tsx scripts/prepare-icon.ts <connector-name> <url-or-file>
```

It keys out a flat background, trims the margin and re-pads to 512x512, so one
connector's mark is not twice the size of its neighbour's in the same grid.
**Then look at it.** Keying is a heuristic, and it reports when it declines to
key a photographic or gradient backdrop — that is a signal to find a better
source, not to ship it.

### Writing the steps

Read [registry-ux.md](docs/connectors/registry-ux.md) first. In short:

- `text` is the instruction **and nothing else** — one imperative sentence.
- `values` are literal values the admin picks (`Internal`, `Web application`);
  they are emboldened in place, and the build rejects one that is not in `text`.
- `why` is the justification, behind a `?`. **Never an instruction.**
- `link` is linked **in place** where `link.label` appears in `text` — so write
  the sentence so it names the destination: "On the **OAuth consent screen**, set
  User type to **Internal**."
- `setup.notes.{credentials,authorize,verify}` attaches a provider-specific
  warning to a platform step, so it appears beside the control it is about.
- **Do not** write an OAuth explainer, restate the redirect URI, or list the
  scopes. The registry renders all three itself.

## Non-negotiable invariants (from connectors/AGENTS.md)

- A connector mirrors its provider: every operation on the resources it touches, one method each with its `operation`, returning what the provider returns (`z.looseObject`, nothing converted lossily, field lists as optional parameters). Never a method shaped for one app.
- `version` (`X.Y.Z`) is required. Within a major version only add.
- `registryId` in `connector.json` is the connector's name, and the folder is named after it (`connectors/my-service-3f9a2c1b/`); apps name it by its `registryId`. Create one with `npm run new -- connector <name>` (`--oauth` for OAuth), which mints the id, names the folder and writes `registryId`; the build refuses a folder and `registryId` that differ. No leading underscore on shipped connectors. mixos.org lists the connector under its `registryId` and never mints one. Never rename one by hand: `npm run rename -- connector/<name>` rewrites `registryId`, and the new OAuth redirect URI and webhook URL then need registering with the provider.
- Connectors are server-side only. Never import one from client code.
- Credentials flow through `initialize(credentials)` only — no env vars, no hardcoded secrets, no fallbacks. `credentialFields[].key` must match what `initialize()` reads.
- Stateless: no caching across requests.
- `configured` must be `true` only when every required credential is present.
- Never set `lastUpdated` in `connector.json`; never hand-edit `src/generated/connector-registry.ts`.
- **Every public method on the class must be declared in `telemetry`**, with its `operation` and `mutates: true` on anything that changes state upstream. The build rejects an undeclared one: the registry reports what a connector can do from that list, so a method missing from it is one an admin is never told about. It is also all an app can call.
- A scope only the write methods need is `"requested": "write"`, asked for only once an admin allows changes.
- Every JSON file starts with `$schema`: `connector.json` with `"$schema": "https://mixos.org/schemas/connector/v1.json"`, `release-notes.json` with `".../release-notes/v1.json"`. Start from the template, which has both. The build refuses a file without it.
- Release notes go in `release-notes.json` beside `connector.json`, never in the manifest: `{ "$schema", "notes": [...] }`, newest first, one line of plain text each, 300 characters or fewer, with the `version` each shipped as.

## Verify before reporting done

1. `npx tsx scripts/generate-project-registry.ts` — confirm the connector appears in the regenerated registry.
2. `npm run typecheck`.
3. `npm run verify:connectors`.
4. `npx tsx scripts/check-connector-contract.ts` after staging, for a change to an existing connector: it refuses a version that goes backwards, and a removed method or a read made into a write without a new major version.
5. `npx tsx scripts/check-scopes.ts <name>` — proves `auth.scopesUrl` parses. **Read the output.** "14 scopes parsed" is not the test; whether the descriptions are English sentences and the read/write split is right is the test. A requested scope the page never documents is flagged — that is usually a typo in `auth.scopes`.
6. Dev server → Administration → Connector Registry. Confirm it renders, save real credentials, and exercise it from a test app API route. For write methods, call one while the connector is read-only (it is refused), then allow changes, connect again if it uses OAuth, and call it again. Do not claim "done" without actually calling it.
7. **Walk the wizard as an admin would**, from an unconfigured state. Each step's instructions should be followable without leaving the dialog, and each tick should appear only after the platform actually verified something.
8. **Write the release note.** For each new version, add its entry first in `notes` in `connectors/<name>/release-notes.json`, a `{ "$schema": "https://mixos.org/schemas/release-notes/v1.json", "notes": [...] }` file as the template has it (a new connector starts the list with `First release: …`): `{ "date": "<today, YYYY-MM-DD>", "version": "<connector.json's version>", "note": "…" }`, one line of plain text, 300 characters or fewer, written for an admin rather than a developer. Say what the connector can now do and anything they must do: **Allow changes** for a new write, connecting again for a new scope. Put the line in your report for the user to read, and run step 1 again: the generator checks the file. See [Release notes](docs/connectors/architecture.md#release-notes).

## User request

The arguments the dispatcher passed — everything after `connector` in the invocation.
