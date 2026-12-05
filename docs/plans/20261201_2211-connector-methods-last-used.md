# Each method shows its last call, the Scopes tab goes, and an app's own grant asks for what the shared one does

## Context

The connector dialog in Admin → Connectors has a Methods tab and a Scopes tab.
Both answer *can this call work?*

- **Scopes** lists every scope the provider documents (`auth.scopes` in
  `connector.json`), each with a Read/Write pill, an "Included in" pill where
  one applies, and a verdict from the grant snapshot taken at the OAuth
  callback (`connector_scope_status`): granted, refused or unknown. Most rows
  read unknown, because the connector never asks for them.
- **Methods** lists every declared method, the scopes it needs with the same
  verdicts, and a "Scope refused" pill when one of them is missing. It already
  carries the part of Scopes that decides anything.

Neither answers *did it work?* Usage Logs does, but only for the last 100
calls, so a method called rarely drops off it.

The outcome: one tab, Methods, that says for each method what happened the
last time an app called it, and keeps the one predictive warning still worth
its space, a refused scope.

Separately, an app given its own OAuth credentials gets a narrower grant than
the shared one when its entry only reads: Connect for the app asks for the
write scopes only if the entry asks for `"access": "write"`. That difference
goes.

## Decisions (confirmed with the user 2026-12-01)

1. **The Scopes tab goes.** The dialog's tabs become Configure, Apps, Methods
   and Usage Logs. The scopes still listed on the Configure tab stay: the
   authorize step's "Access requested" and the summary's Access row, since
   Connect still asks for them.
2. **Each method gets a Last used badge, and the latest call wins**, across
   every app and every user. That includes user-scoped connectors, where one
   person's broken grant turns the method red for everyone; accepted.
   - **Grey**, no recorded call: "No calls in *N* days", *N* being this
     install's retention (`MIXOS_CONNECTOR_TELEMETRY_DAYS`, 90 unless set), or
     "No recorded calls" where every call is kept (planned as "Not used yet";
     see As built).
   - **Green**, the latest call succeeded: how long ago, and the app that made
     it. Success is outcome `ok`, a method that settled without throwing. No
     HTTP status is recorded (one method can make several requests), so "any
     2xx" is read as `ok`.
   - **Red**, the latest call failed: the error category in words. Never a
     message: only the category is recorded, on purpose, because the
     instrumentation sees the method name and nothing else
     (`instrumentConnector`, `src/lib/apps/telemetry.ts`).
   - **Red, "Blocked by MixOS: …"**, the latest call was refused by the
     platform before the connector ran it. Worded apart from the provider's
     failures so an admin can tell which side said no.
3. **"Scope refused" stays** on each method it affects: it is the only warning
   that comes before a call fails. The per-method "Needs …" line, its icon key,
   and the "nobody has connected yet" note that explained them go.
4. **Per-app limits stay as they are**, the method list and the "Can't change
   data" switch both (`connector_app_access`). Dropping the method list was
   considered and kept.
5. **An app's own OAuth grant asks for the same scopes as the shared grant.**
   A reading app's own grant will hold the write scopes. What stops it writing
   is MixOS's facade (the entry not asking for `"write"`, or an admin's
   limits), no longer the provider as well. Existing read-only app grants keep
   working untouched: the activation gate checks write scopes only for an app
   that asks to write (`connector-gates.ts`), so nothing prompts a reconnect.

### Decided here

- **The provider's scope documentation link** (`auth.scopesUrl`) and the
  API-key note ("what that key may do was decided in the provider's console")
  move to the foot of the Methods tab. Both still say something true, and the
  Scopes tab was their only home.
- **The last calls stream**, as `observed` does for the Apps tab: the page does
  not wait for them, and the badges render when they arrive.
- **One query for the page, through a new index.** Usage Logs' 100 rows can't
  answer for a rarely called method, and the existing indexes can't find the
  newest row per method without scanning a connector's whole history.
- **Usage Logs shows a refused call in the same words.** Today such a row
  renders "—", because `ConnectorLogEntry.outcome` leaves out `refused`.
- **Category labels are short, with a tooltip of their own** saying what to do.
  (Planned as the existing `ADMIN_HINTS` in `src/lib/connectors/errors.ts`;
  built with its own, since one of those points at "the request id below",
  which a badge doesn't show.)

## Design

### The badge

| Latest call | Tone | Text | Tooltip |
|---|---|---|---|
| None recorded, retention *N* days | neutral | No calls in *N* days | Calls older than that aren't kept. |
| None recorded, every call kept | neutral | No recorded calls | No call to it is on record. |
| `ok` | success | 3 hr ago · *App name* | The exact local time |
| `error` | danger | The category's label (below) | The category's admin hint, and the time and app |
| `refused` | danger | Blocked by MixOS: *reason* (below) | What would unblock it, and the time and app |
| History unreadable | neutral | Call history unavailable | |

The app is named as the registry names it, falling back to its slug for an app
this build doesn't carry. Relative time depends on the reader's clock, so it
renders on the client through `useClientValue`, as `LogTime` does in the same
dialog.

### A failure, in words

| `error_category` | Label |
|---|---|
| `unconfigured` | Not set up |
| `auth_failed` | Credentials rejected |
| `forbidden` | Permission denied |
| `rate_limited` | Rate limited |
| `not_found` | Not found |
| `invalid_request` | Invalid request |
| `conflict` | Conflict |
| `payload_too_large` | Request too large |
| `timeout` | Timed out |
| `upstream_error` | Provider error |
| `network_error` | Couldn't reach the provider |
| `unexpected_response` | Unexpected response |
| null, or anything else | Failed |

### A refusal, in words

| `error_category` on a `refused` row | Text |
|---|---|
| `narrowed` | Blocked by MixOS: this app's limits leave it out |
| `write-not-asked` | Blocked by MixOS: the app didn't ask to change data |
| `write-not-allowed` | Blocked by MixOS: changes weren't allowed |
| `budget` | Blocked by MixOS: budget used up |
| `disabled` | Blocked by MixOS: connector disabled |
| anything else | Blocked by MixOS |

`write-not-allowed` is no longer raised now that every connector may change
data (`src/lib/connectors/writable.ts`), but rows from before that change stay
within retention, so it keeps a wording. `undeclared` never reaches a badge:
it names a method the connector doesn't declare, which has no row.

### Reading the last calls

`getLastMethodCalls` in `src/lib/connectors/observed.ts`, beside
`getObservedConnectorCalls`. It takes the (connector, method) pairs the
registry declares, so it never reports a method the connector doesn't have,
and makes one index probe per pair:

```sql
select m.connector, m.method,
       e.caller_app_slug, e.outcome, e.error_category, e.created_at
  from unnest(${connectors}::text[], ${methods}::text[]) as m(connector, method)
  cross join lateral (
    select caller_app_slug, outcome, error_category, created_at
      from public.telemetry_events
     where source_type = 'connector'
       and source_slug = m.connector
       and event_name = m.method
     order by created_at desc
     limit 1
  ) e
```

A method with no row is absent from the result, which the badge reads as no
recorded call. Like `getObservedConnectorCalls`, it resolves null rather than
rejecting when the table can't be read.

No time window in the query: the prune (`pruneConnectorTelemetry`) already
bounds the table to the retention, which is what the grey badge's *N* says.

### Migration `0012_connector_method_last_call.sql`

```sql
create index idx_telemetry_events_connector_method
  on public.telemetry_events (source_slug, event_name, created_at desc)
  where source_type = 'connector';
```

Partial on `source_type = 'connector'`, like the route, egress and prune
indexes, so it costs the other inserts nothing. It sets
`platform_schema_version` to `12`, as every migration does;
`EXPECTED_SCHEMA_VERSION` follows from the highest-numbered file on its own.

### An app's own grant

In `startConnectorOAuth` (`src/lib/connectors/oauth-flow.ts`), the app branch
computes `writes` as the shared branch does, `await isConnectorWritable(name)`,
and `asks` goes. Nothing else changes: the flow cookie, the app's own client
id, the callback writing that app's row alone, and the scope snapshot with
`app_slug`.

## File-level changes

| File | Change |
|---|---|
| `supabase/migrations/0012_connector_method_last_call.sql` | New: the index above, schema version 12 |
| `src/lib/connectors/reach.ts` | `LastMethodCall` type beside `ObservedCall`; the header comment's "Methods and Scopes tabs" becomes "Methods tab" |
| `src/lib/connectors/observed.ts` | `getLastMethodCalls()` |
| `src/lib/connectors/last-call.ts` | New, pure and client-safe: `describeLastCall(history, method, retentionDays)` and the failure and refusal wording, `describeFailure` and `describeRefusal`, which Usage Logs uses too |
| `src/lib/connectors/access.ts` | `ConnectorLogEntry.outcome` gains `"refused"` |
| `src/app/(main)/admin/connectors/page.tsx` | Start `getLastMethodCalls` beside `observed`, unawaited; pass it with `connectorTelemetryRetention().days` |
| `src/components/admin/connector-registry-list.tsx` | Thread both to the dialog as `observed` is threaded; the comment naming the Scopes tab |
| `src/components/admin/connector-configure-dialog.tsx` | Drop `"scopes"` from `DialogTab` and the tab list; delete the Scopes panel, `SCOPE_TONE`, `SCOPE_LABEL`, `IncludedInPill` and `includedIn`. In `MethodsPanel`, drop the "Needs …" line, the key and the unknown-grant note; keep `methodNote`; add the badge to each row; add the `scopesUrl` link and the API-key note at the foot. Usage Logs renders a refused row with the refusal's words |
| `src/components/admin/connector-reach-section.tsx` | "on the Methods and Scopes tabs" becomes "on the Methods tab" |
| `src/lib/connectors/oauth-flow.ts` | Decision 5 |
| `src/lib/connectors/app-config.ts` | Header comment: an app's own grant asks for what the shared one does |
| `src/lib/connectors/app-config.integration.test.ts` | "writes only if it may" flips: a reading app's own Connect asks for the write scopes too |
| `docs/connectors/scopes.md` | "The per-scope verdict", the "Included in" pill and "Which methods a scope decides": verdicts now show only as "Scope refused" on the Methods tab |
| `docs/connectors/registry-ux.md` | The `auth.scopesUrl` row, the public-API note and the Reach section's paragraph, each of which names the Scopes tab; a paragraph on the Last used badge |
| `docs/connectors/credentials.md` | An app's own OAuth grant no longer narrows to reads |
| `docs/security-architecture.md` | §3.4's "OAuth for an app" bullet and the OAuth section's "asks for the write scopes only if the app may change data": say what holds a reading app's writes back now. The same §3.4 list still names Allow changes, which is gone |
| `docs/plans/README.md` | A row for this plan |

## Verification

- `npm run typecheck`, `npm run lint`, `npm test`.
- **Unit, `last-call.test.ts`:** no call with 90 days and with every call kept;
  `ok` with a known app and with a slug this build lacks; every error category
  and an unknown one; every refusal reason and an unknown one; null history.
- **Dialog, `connector-configure-dialog.test.ts`:** the tabs are Configure,
  Apps, Methods and Usage Logs; a method needing a refused scope still carries
  "Scope refused"; no "Needs" line; the scope documentation link sits at the
  foot of Methods; a refused log row reads "Blocked by MixOS: …".
- **Integration, against `MIXOS_TEST_DATABASE_URL`:** `getLastMethodCalls`
  returns the newest row per method across apps, counts a `refused` row as the
  latest when it is, ignores other connectors and other source types, and
  leaves out a method nobody called. `EXPLAIN` on a seeded table uses
  `idx_telemetry_events_connector_method`.
- **Integration, `app-config`:** Connect for a reading app seals
  `writes: true`.
- **By hand:** run the app; make one method succeed, one fail and one be
  refused by an app's limits; open the connector's dialog and check the three
  badges, the grey one on a method never called, and the same refusal in
  Usage Logs.

## Out of scope

- Recording an HTTP status or an error message per call.
- Per-app limits and the 90-day write expiry, which keep working as they do.
- My Account → Connections, which has neither tab.

## As built

- **Usage Logs words failures as well as refusals**, with the badge's labels:
  a raw `rate_limited` beside a badge saying "Rate limited" read as two
  different things.
- **"Scope refused" names the scope in the provider's words** where the
  catalogue has a description for it ("deals.readonly ("See your deals")"):
  the Scopes tab was the only place those descriptions showed, and they are
  what the consent screen called the permission that was left unticked.
  `methodNote` is exported for its test, since a tooltip's text renders only
  once it opens.
- **Also updated:** the connector skill's note on `includes`
  (`.claude/skills/mixos/actions/connector.md`), the Scopes tab mention in
  `scripts/manifest-schemas.ts`'s comment on `telemetry[].scopes`, and
  `docs/connectors/telemetry.md`.
- **Two dialog tweaks the user asked for on this branch:** the connector
  tile no longer carries a **Disabled** pill (its primary Enable already says
  it is off), and the Configure summary's green "Set up and working" shows
  only right after a Verify passes in the open dialog, gone once another tab
  is opened. The "Configured … by …" it carried moved into the summary's rows.
- **From the review:** with every call kept the grey badge reads "No recorded
  calls", not "Not used yet", since an install that once kept 90 days, or
  whose setting stopped parsing, has lost its older calls; a retention too
  large to be a number (`Infinity`) counts as keeping every call. The
  console note is per strategy: an API key's, HTTP Basic's in its own words,
  and none for client credentials, whose scopes come from the manifest (it
  read "API key" for every strategy but authorization code, on the Scopes
  tab before). A connector with no methods still shows the note and the
  scope documentation link. On a user-scoped connector, "Scope refused"
  says the grant is the admin's own.
- **From the second review:** "Permission denied" says where the permission
  is granted by how the connector signs in (Connect for browser OAuth, the
  provider's console otherwise); the wording tables read only their own keys,
  since a category is whatever a thrown error carried; and the Methods tab
  says so when no grant is on record yet, so no "Scope refused" doesn't pass
  for every scope granted.
