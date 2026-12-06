# The Connector Registry experience

Every connector gets the same admin experience, and it is not assembled by hand
per connector. The registry builds it from the manifest — so what a connector
declares *is* its configuration UI. This document is the contract: what the
platform renders, what the manifest must supply, and why each piece is shaped
the way it is.

The one-line summary: **an admin should be able to configure a connector they
have never heard of, without leaving the dialog to work out what to do next.**

And the one-line summary of an author's job: **write the steps for the
provider's own console, and point at the provider's scope page.** The rest of
the dialog builds itself.

---

## The registry contract

A connector cannot ship without these. The generator rejects the build and names
everything missing at once, because learning about four gaps in four
consecutive builds is how an author gives up.

| Field | Why the platform cannot invent it |
| --- | --- |
| `icon` | Otherwise the grid is a wall of identical plug glyphs |
| `setup.title` | Names the provider-side step: "Create a Google Cloud OAuth app" |
| `setup.steps[]` | What the admin does in someone else's console |
| `auth.scopesUrl` | The page the scope catalogue is read from — see [Scopes](scopes.md) — linked at the foot of the Methods tab for an admin whose method reads **Scope refused**. Not needed by a connector that authenticates with nothing (`auth.strategy` `none`): a public API has no permissions to list |

An `oauth2_authorization_code` connector additionally must set
`showRedirectUri` on **exactly one** step. It is the only value in the whole
guide the manifest cannot contain — it is built from the running deployment's
origin — and a connector that never shows it strands the admin: the URI cannot
be guessed and the provider rejects the flow without it.

---

## What is fixed, and what you actually write

Read this before anything else, because it is smaller than it looks.

**The dialog is identical for every connector.** Four tabs, in this order,
always. An author does not design them, choose them, reorder them or add to
them — the platform renders the same shell for Gmail and for a connector written
next year.

| Tab | Built from | You write |
| --- | --- | --- |
| **Configuration** | the credential form with your provider-side steps behind **How to set up**; once saved, a summary of what the setup produced, with Connect and Verify on their rows | **`setup`** |
| **Apps** | other apps' manifests and switches, the last 30 days of `telemetry_events`, each app's own credentials and limits | *nothing structural* |
| **Methods** | `telemetry`: each method, its operation and description, whether it changes data, its latest call from `telemetry_events`, and **Scope refused** where the grant lacks a scope it needs; citing `auth.scopesUrl` | **`telemetry[].scopes`**, **`auth.scopesUrl`** |
| **Usage Logs** | `telemetry_events`: the last 100 recorded calls, filtered by app, user and method | *nothing* |

So there are exactly **three authored surfaces**:

1. **`setup`** — the provider-side steps behind **How to set up**: what an
   admin does in someone else's console before they have anything to paste in.
2. **`auth.scopesUrl`** — which page the scope catalogue is read from, and
   where the Methods tab sends an admin to read what a scope allows.
3. **`telemetry[].scopes`** — which of the scopes you request each method needs,
   read from the provider's reference for that operation. Where it says "one
   of" several, name the one you request. The build holds each to `auth.scopes`,
   and warns about a read that needs a scope requested only with `"write"`,
   which fails on an install that is read-only. A method without it is never
   marked **Scope refused** on the Methods tab.

Plus `icon` and `description`, which are content rather than design.

Everything else on all four tabs is derived from data the platform already
holds. **Usage Logs takes no authoring at all** — declare your methods in
`telemetry` (which invariant 16 requires anyway) and the log populates itself.
**Apps takes none either**: its Reach section comes from other apps'
manifests, their switches and the recorded calls. The scope catalogue,
`auth.scopes`, is no tab of its own: `scripts/check-scopes.ts` writes it from
your `auth.scopesUrl`, each grant is checked against it, and a method needing
a scope the grant lacks reads **Scope refused** on the Methods tab. Where the
provider grants one scope as part of another, add `includes` to the broader
entry by hand (see [Scopes](scopes.md#a-scope-that-includes-others)), or a
grant that names only the broader one reports the narrower one refused.

If you find yourself wanting to change the shape of Apps or Usage Logs for
one connector, that is a platform change and a `docs/plans/` plan — not
something to work around in a manifest.

### The shell you get

The status pill lives in the **tab band**, not in a panel: status belongs to the
connection rather than to any one view of it, so it stays put while the tabs
change beneath it. The header carries the icon, the display name and the
`description`; the footer carries provenance — last updated, and the author.
The dialog opens on **Configuration**. The **Apps** and **Methods** tabs say how
many they list ("1 App", "23 Methods"), so an admin sees what a change reaches
before opening either. Once credentials are saved, **Re-configure**, below the
Configuration summary, brings their form back.

Only an enabled connector has the dialog. A disabled connector's tile offers
**Enable** in place of **Configure**, **Delete** (the dialog footer's Remove),
and, while it holds a setup, a red **Reset**, which asks first and then forgets
its shared setup: the saved credentials, the deployment's grant, its last
verification and the grant's scope snapshot. Each person's own connection and
an app's own credentials stay. Enabling it again starts from the credential
form. A link back to a disabled connector, such as the OAuth return,
lands on the grid.

Tabs are **never filtered or disabled**: all four (Configuration, Apps, Methods and
Usage Logs) render for every connector, and one with nothing to show says why
in words — a connector that declares no methods, a log no app has written to
yet. A disabled tab poses a question ("why can't I
click that?") the tab bar has no room to answer.

### The Reach section

The Apps tab's **Reach** section answers two questions an admin asks before
changing a connector, and one they ask during an incident: which apps does
this affect, and what could each one do with it? For every app that declares
the connector, required or optional:

- whether it runs. An inactive app runs none of its code, so it calls nothing,
  and it is listed last with an **Inactive** pill, since activating it hands
  it what its row lists;
- what MixOS lets it call: every declared read, and every declared write only
  when its entry asks for `"access": "write"` *and* an admin has allowed
  changes. Its row carries a **Changes data** pill then, and **Read-only
  here** when it asks and the connector is read-only. These are the rules the
  app's facade enforces
  ([`connector-reach.ts`](../../src/lib/apps/connector-reach.ts)), applied in
  [`src/lib/connectors/reach.ts`](../../src/lib/connectors/reach.ts);
- what it called in the last 30 days, method by method, with failures, from
  `telemetry_events`. A method it called that it can't call now says so. Calls
  from an app that no longer declares the connector are listed beneath.

Each row of a tenant connector that authenticates also offers **Give it its
own credentials…**, which opens that app's credentials inline: the connector's
fields, **Connect its account** for OAuth, **Verify its connection**, and
**Use the shared credentials** to take them away. A row with its own carries an
**Own credentials** pill that says how far they are set up, and the section's
first line counts who shares the credential and who has their own. The way
back from an app's Connect lands on its row, opened.

Each row also offers **Limits…**: **Can't change data** for an app that asks
to, and a list of the methods it may call, ticked. It only narrows what the
manifest and Allow changes give the app, and a row with limits carries a
**Limited** pill and says what it can still call.

The tile carries the summary: "Used by 3 active apps · 1 can change data".

The section shows what MixOS allows, not what the provider does: that is the
credential's scopes, and a method the provider refused one for reads **Scope
refused** on the Methods tab. It is shown before the
credentials are saved too, since saving them is what hands the connector to
these apps.

Two things it never does, because both would show less reach than there is:

- **Guess that an app is off.** When the apps' switches can't be read, every
  app counts as running, and the section says so.
- **Say "no calls" when it doesn't know.** The calls are streamed in after the
  page, from one query for every connector, and a table that can't be read
  reads "Couldn't read which methods it called."

The calls are evidence, not a full account: recording is best-effort. A call
the platform refused (a method the connector doesn't declare, a write the app
may not make, a disabled connector, a route over its budget) never reached the
connector, and is counted apart, as refused, since detection records it too
(§26 of the security architecture).

### The Methods tab

Every method the connector declares, with its provider operation, a **Changes
data** pill on a write, and two answers an admin looks for when a call goes
wrong.

**Last used** says what the method's latest call did, whoever made it, across
every app and every person:

| | Badge |
| --- | --- |
| No call recorded | grey, **No calls in 90 days** (this install's `MIXOS_CONNECTOR_TELEMETRY_DAYS`), or **No recorded calls** where every call is kept, never "not used": an install that once kept fewer days has lost its older calls |
| It worked | green, how long ago and the app that made it, the exact time on hover |
| It failed | red, the failure in words — **Rate limited**, **Permission denied**, **Credentials rejected** — and what to do about it on hover |
| MixOS refused it | red, **Blocked by MixOS:** and why — this app's limits leave it out, the app didn't ask to change data, budget used up, connector disabled |

The latest call wins. A method that worked yesterday and failed an hour ago
reads as failed; on a user-scoped connector one person's broken grant turns it
red for everyone. Success means the method settled without throwing: no HTTP
status is recorded, since one method can make several requests, and no error
message, since the instrumentation sees the method's name and nothing else
(see [Telemetry](telemetry.md)). A refusal is worded apart from a failure
because the provider never saw the call, and what unblocks it is MixOS's to
change.

Like the Reach section's calls, the badges stream in after the page, from one
query for every connector through an index of their own, and a table that
can't be read reads **Call history unavailable**, never "not used". Usage Logs
words its rows the same way.

**Scope refused** marks a method that needs a scope the provider didn't grant
([Scopes](scopes.md#which-methods-a-scope-decides)): the one warning that comes
before a call fails. On a user-scoped connector the grant is the viewing
admin's own, and its tooltip says so: someone else's may hold the scope.
Below the list, or in its place when the connector declares no methods, sit
the link to the provider's scope documentation (`auth.scopesUrl`) and, for an
API-key or HTTP Basic connector, a note that what the credential may do was
decided in the provider's console.

### The Usage Logs tab

It opens on the connector's latest 100 calls: when, which app, which user,
which method, and the result, worded as the Methods tab's badges word it.
Three dropdowns narrow them, by **App**, **User** and **Method**, each offering
every value among the calls kept (`MIXOS_CONNECTOR_TELEMETRY_DAYS`), plus
**No app** or **System (no user)** when some calls had none: a scheduled job,
a webhook, an account since deleted. A filter asks the server, which searches
every call kept rather than the 100 already shown, so an older call is found;
the heading then says how many matched. A name two users share carries each
one's email.

---

## The Configuration tab

### The form, until credentials are saved

Until a connector holds a usable credential set, the tab is its form: the
credential fields, the manifest's `setup.notes.credentials` above them, and
**Save** bottom-right. Save saves and does nothing else. With nothing typed on
a set already saved there is nothing to save, so it writes nothing and audits
nothing.

**How to set up**, top right, opens the provider-side steps in a large panel
under the button: `setup.steps[]`, this deployment's redirect URI under the
step that asks for it, and `setup.docs`. The panel and not a step of its own,
because the fields are what the tab is for, and the steps stay one click away
while they are filled in. Escape or a press outside closes the panel, never the
dialog underneath. It is labelled the same for every connector, so it is not
"How to get keys" on one and "How to connect" on another.

What an app can call through the connector is the Methods tab's, not a step
here.

### The summary, once they are

Once a set is saved the form gives way to a table of what the setup produced,
one row each: when it was configured and by whom, the credentials saved, the
account and the access it was granted (OAuth only), whether it changes data,
and whether it is **Verified**. A row that something here can change carries
that control at its right end:

- **Account** carries **Connect**, or **Reconnect** once connected. A plain
  anchor, since it starts a full-page navigation out to the provider and back.
  `setup.notes.authorize` sits in this row until the grant holds.
- **Verified** carries **Verify**, or **Re-verify** once it has been checked,
  passed or failed. It reads **Not verified**, **Verified** with *Last verified
  18 hr ago* and the connector's own `detail`, or **Failed**. A failure's
  reason, the platform's hint and the provider's request id go below the
  table. `setup.notes.verify` sits in the row until the first check. An OAuth
  connector's Verify waits for a grant, since it calls the provider with one.

**Re-configure**, bottom-right, brings the form back, with **Cancel**. A
connector that declares no `credentialFields` has nothing to save: its tab is
the summary from the start, with no Re-configure, and How to set up above the
table when it has a guide.

### Instructions

Steps come from `setup.steps[]`, and each carries at most four things:

- **`text`** — the instruction, one imperative sentence. Nothing else.
- **`values`** — literal values the admin must choose (`Internal`, `Web
  application`), **emboldened in place**. The build rejects a value that does not
  appear in the sentence, since it would silently render nothing.
- **`why`** — the justification, behind a **?** that opens on hover *and*
  keyboard focus. Gmail's "set User type to Internal" is four words of
  instruction carrying thirty words about CASA assessments and 7-day refresh
  tokens. Inline, that buries the instruction; deleted, the next person changes
  the setting back. Rationale only — a tooltip is not somewhere an instruction
  can live.
- **`link`** — where the step is carried out. **If `link.label` appears in
  `text`, that phrase becomes the link**: "On the [OAuth consent screen], set
  User type to **Internal**." A trailing "OAuth consent screen ↗" after the full
  stop makes the reader read the name twice and click the second one. Where the
  label does not appear, the link trails the sentence — fine for a destination
  the sentence never names.

Write the sentence so the destination is named in it. `setup.notes` puts a
provider-specific warning at a *platform* control instead — Gmail's "sign in as
the shared mailbox, not as yourself" belongs beside the Connect button, not in
a paragraph read four minutes earlier.

**Do not hand-write an OAuth explanation.** The registry already explains that
credentials must be saved before Connect will work and that whoever approves is
the account the whole deployment acts as.

---

## Validation is checked, never asked

Every state in this tab is a fact the platform verified. There are no
"I've done this" checkboxes: a tick that records only that someone clicked it is
worse than no tick, because it looks like the same thing.

| Row | Read from |
| --- | --- |
| Credentials | every declared `credentialKeys` present |
| Account | a refresh or access token stored |
| Verified | the latest Verify: `connector_configs.last_verified_at` for a pass, `last_verify_failed_at` for a failure |

A `userScoped` connector has no deployment-wide grant, so its Account row is the
admin's own account, and Verify makes its call with that grant. The tile reads
**Configured** once the client id and secret are saved, since everyone else
connects their own account at `/account/connections`.

A pass clears an earlier failure. A failure keeps the last pass, shown beside
it, since "it worked on Tuesday" is still true and more useful than a blank.
Saving credentials that differ from the stored ones, or a new grant from
Connect, forgets both: neither says anything about credentials nobody has
checked. A token refresh renews the same grant and forgets nothing.

---

## Colour, contrast and the things that bite

- **Status is never colour alone.** Every tint carries its words. See
  `src/components/ui/status.tsx`.
- **`text-muted-foreground` on `bg-muted` is 4.34:1** — under the floor. The
  striped permission rows use `bg-muted/60`, measured at 4.51:1; at 75% it is
  4.46:1 and fails. Dividers carry the rest of the separation, because they cost
  nothing in contrast.
- **Dimming a token is legal only on a genuinely disabled control**, via the
  `disabled:` variant. A bare `opacity-50` on a token is not.
- **Anything relative to *now* is client-only.** The dialog is server-rendered
  when the OAuth return reopens it, so "3 days ago" computed during render is a
  hydration mismatch. Use `useClientValue`.

---

## Referenced by

[`connectors/AGENTS.md`](../../connectors/AGENTS.md) ·
[`/mixos connector`](../../.claude/skills/mixos/actions/connector.md) ·
[Architecture](architecture.md) · [Scopes](scopes.md)
