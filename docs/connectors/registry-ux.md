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
| **Configuration** | the platform's save / authorize / verify steps, plus your provider-side steps; once they are done, a summary of what they produced | **`setup`** |
| **Apps** | other apps' manifests and switches, the last 30 days of `telemetry_events`, each app's own credentials and limits | *nothing structural* |
| **Methods** | `telemetry`: each method, its operation and description, whether it changes data, its latest call from `telemetry_events`, and **Scope refused** where the grant lacks a scope it needs; citing `auth.scopesUrl` | **`telemetry[].scopes`**, **`auth.scopesUrl`** |
| **Usage Logs** | `telemetry_events`: the last 100 recorded calls, filtered by app, user and method | *nothing* |

So there are exactly **three authored surfaces**:

1. **`setup`** — the provider-side steps of the Configure wizard: what an admin
   does in someone else's console before they have anything to paste in.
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
before opening either. Once setup is done, **Re-configure**, below the
Configuration summary, walks the wizard again from its first step.

Only an enabled connector has the dialog. A disabled connector's tile offers
**Enable** in place of **Configure**, **Delete** (the dialog footer's Remove),
and, while it holds a setup, a red **Reset**, which asks first and then forgets
its shared setup: the saved credentials, the deployment's grant, when it was
last verified and the grant's scope snapshot. Each person's own connection and
an app's own credentials stay. Enabling it again starts the wizard from the
first step. A link back to a disabled connector, such as the OAuth return,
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

## The Configure wizard

### One step at a time, with a rail

Only the current step's content renders. That is the point — an admin pasting a
client secret does not need three other steps in view — but hiding the rest
costs the two things a list gave for free: *where am I* and *how much is left*.
A progress rail across the top gives both back in one line, and it is where the
green ticks live, so progress stays visible while content does not. Its circles
are buttons: once a step is no longer rendered, that is the only way back to
re-copy a redirect URI or replace a leaked secret.

### Next vs. the step's own action

This is the distinction the whole wizard turns on:

- A step the platform **can check** carries its own action — *Connect*,
  *Verify connection* — and advances by **succeeding**. It has no Next,
  because completing it *is* advancing. The credentials step's action is
  itself labelled **Next**: it saves what was typed and moves on, and with
  nothing typed on a set already saved it only moves on. It never has a
  second button beside it.
- A step the platform **cannot check** carries a plain **Next**. Only the
  provider-side step is in this category: nothing here can tell whether you
  enabled an API in someone else's console.

The primary control sits **bottom-right of every step**, whichever kind it is. A
wizard whose button moves per step makes the reader hunt for it four times.

### Advancing must never resolve backwards

Advance by pinning the next step **by id**. Never by clearing state and letting
it fall back to "the first unfinished step": immediately after a save the
revalidated props have not landed, so the checklist still says step one and the
wizard snaps backwards, then jumps forward a moment later.

Equally, do not advance blindly. Whether a step completed is a **server** fact —
the action just did the write, so it returns the answer. A client that guesses
gets it wrong in one of two directions: advance regardless and an empty submit
skips a step; re-derive from stale props and it snaps back.

### Whether it can change data

A connector with a method declared `mutates` gets one more step, before Connect
because it decides which scopes Connect asks for: **Choose whether it can change
data**. It shows whether the connector is read-only or allowed to change data,
lists the methods that change data, names the apps that ask to, and lists the
scopes allowing changes adds at Connect. Its action is **Allow changes** or
**Make read-only**, and you write nothing for it: it is built from `telemetry`,
`auth.scopes` and the apps' entries.

Read-only is a finished choice, so the step needs nothing done, except while an
app asks to change data in the connector and changes aren't allowed: that app
can't be activated, so the checklist stops there. It never locks a later step,
because keeping a connector read-only is allowed. When changes are allowed on a
connector whose grant was taken while it was read-only, the Connect step is
unfinished again until it is connected once more.

### Gating

A step that takes a value or proves something is `mustComplete`. Everything
after the first incomplete one of those is **locked** — the rail's buttons are
disabled and Next is not rendered — because those steps cannot be attempted
anyway: *Connect* without a client secret is a request the provider rejects.

Gate the **controls**, not the open step. Clamping which step may be open fights
that same post-save moment where the server has confirmed a write the props do
not yet reflect.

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
provider-specific warning on a *platform* step instead — Gmail's "sign in as the
shared mailbox, not as yourself" belongs beside the Connect button, not in a
paragraph read four minutes earlier.

**Do not hand-write an OAuth explanation.** The registry already explains what
OAuth is, that credentials must be saved before Connect will work, that tokens
are stored encrypted and refreshed, and that whoever approves is the account the
whole deployment acts as.

---

## Validation is checked, never asked

Every tick in this dialog is a fact the platform verified. There are no
"I've done this" checkboxes: a tick that records only that someone clicked it is
worse than no tick, because it looks like the same thing.

| Step | Ticked by |
| --- | --- |
| Provider-side setup | *inferred* — credentials exist, so the app behind them does |
| Save credentials | every declared `credentialKeys` present |
| Authorize | a refresh or access token stored |
| Verify | `connector_configs.last_verified_at` set by a real call |

A connector that declares no `credentialFields` has no Save step: there is
nothing to save. A `userScoped` connector has no deployment-wide grant, so its
Authorize step connects the admin's own account, and Verify makes its call with
that grant. The tile reads **Configured** once the client id and secret are
saved, since everyone else connects their own account at `/account/connections`.

The first is inferred rather than self-reported: you cannot hold a Client ID for
an app you never created. Only a **successful** verify writes its timestamp — a
failure leaves "it worked on Tuesday" standing, which is still true and more
useful than a blank.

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
