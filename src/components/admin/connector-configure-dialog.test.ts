/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The connector dialog, rendered on the server: its tabs, Configuration first and
 * no Details or Scopes; the Read-Only badge beside the name; the Configuration
 * tab's form with Save and How to set up until credentials are saved, then the
 * summary, with Connect on the account, Verify on Verified, a failure's reason
 * under the table, and Re-configure; the Methods tab's Last used line and its
 * "Scope refused"; Usage Logs' failures and refusals in words. And the tile
 * that opens it, which offers Configure only while the connector is enabled.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ConnectorConfigureDialog, { methodNote, SetupSteps, verifyView } from "./connector-configure-dialog";
import ConnectorTile from "./connector-tile";
import AppCredentialsPanel from "./app-credentials-panel";
import type { ConnectorWithStatus } from "./connector-registry-list";
import type { LastMethodCalls } from "@/lib/connectors/reach";
import { connectorReach } from "@/lib/connectors/reach";

/** The text a reader sees, tags and entities aside. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

const READ = { method: "listDeals", operation: "GET /deals", description: "Listed deals" };
const WRITE = { method: "createDeal", operation: "POST /deals", description: "Created a deal", mutates: true };

const UNVERIFIED = { verifiedAt: null, detail: null, failure: null, configuredAt: null, configuredBy: null };
const VERIFIED = { ...UNVERIFIED, verifiedAt: 1, detail: "Found 3 deals." };
const FAILED = {
  ...VERIFIED,
  failure: {
    at: 2,
    message: "The provider rejected the credentials.",
    adminHint: "Check the key hasn't been revoked.",
    upstreamRequestId: "req-123",
  },
};

function connector(over: Partial<ConnectorWithStatus> = {}): ConnectorWithStatus {
  const telemetry = over.telemetry ?? [READ, WRITE];
  const reach = connectorReach({
    connector: { name: "crm", telemetry },
    apps: [{ slug: "pipeline", name: "Pipeline", icon: "kanban", connectorRequirements: [{ name: "crm", optional: false, access: "write" }] }],
    active: { pipeline: false },
    disabled: false,
    changesAllowed: true,
  });
  return {
    name: "crm",
    displayName: "Acme CRM",
    version: "1.4.0",
    description: "A CRM.",
    credentialFields: [{ key: "apiKey", label: "API Key", type: "password" }],
    authors: [],
    lastUpdated: null,
    telemetry,
    auth: { strategy: "apiKey", credentialKeys: ["apiKey"] },
    state: "ready",
    savedCredentialKeys: ["apiKey"],
    verification: UNVERIFIED,
    access: { granted: [], grantedKnown: false, log: [] },
    scopeStatus: [],
    dependents: { required: ["Pipeline"], optional: [], writes: ["Pipeline"] },
    reach,
    disabledAt: null,
    replacement: null,
    changesAllowed: true,
    oauth: null,
    ...over,
  } as ConnectorWithStatus;
}

type Tab = "configure" | "apps" | "methods" | "logs";

/** The dialog's markup, opened on `initialTab`, or on its default when omitted. */
const dialogHtml = (c: ConnectorWithStatus, initialTab?: Tab) =>
  renderToStaticMarkup(
    createElement(ConnectorConfigureDialog, {
      connector: c,
      open: true,
      onClose: () => {},
      ...(initialTab ? { initialTab } : {}),
      configureAction: async () => true,
      testAction: async () => ({ ok: true as const, detail: null }),
    }),
  );

/**
 * The words a reader sees. Configuration stays mounted, hidden, while another
 * tab is open, so half-typed credentials survive: its words are left out then.
 */
const dialog = (c: ConnectorWithStatus, initialTab?: Tab) =>
  text(dialogHtml(c, initialTab).replace(/<section hidden="">[\s\S]*?<\/section>/, ""));

/** The folder tabs' labels, in order, and which one is open (ui/folder-tabs.tsx). */
function tabsOf(html: string) {
  const tabs = [...html.matchAll(/<button[^>]*rounded-t-md[^>]*>([\s\S]*?)<\/button>/g)];
  return {
    labels: tabs.map((m) => text(m[1])),
    selected: tabs.filter((m) => /aria-current="page"/.test(m[0])).map((m) => text(m[1])),
  };
}

test("a connector with a method that changes data has no Read-Only badge, and no step to make it read-only", () => {
  const words = dialog(connector());
  assert.doesNotMatch(words, /Read-Only/);
  assert.doesNotMatch(words, /Choose whether it can change data|Allow changes|Make read-only/);
});

test("a connector whose every method only reads says Read-Only beside its name", () => {
  const words = dialog(connector({ telemetry: [READ], dependents: { required: ["Pipeline"], optional: [], writes: [] } }));
  assert.match(words, /^Acme CRM Read-Only A CRM\./);
});

/** The buttons' labels, in order, as a reader sees them. */
const buttonsOf = (html: string) => [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((m) => text(m[1]));

const GUIDE = {
  title: "Create an Acme API key",
  steps: [
    { text: "Open API keys in the Acme console.", link: { label: "API keys", url: "https://acme.test/keys" } },
    { text: "Add this redirect URI to the app.", showRedirectUri: true },
  ],
  notes: { credentials: "Paste the key that starts with ak_.", verify: "This reads one deal." },
  docs: [{ label: "API reference", url: "https://acme.test/docs", why: "To see what each method calls." }],
};

test("with nothing saved, the tab is the form: its fields, How to set up, and Save, which submits it", () => {
  const html = dialogHtml(connector({ state: "unconfigured", savedCredentialKeys: [], setup: GUIDE }));
  const words = text(html);
  assert.match(words, /Save your API Key How to set up Paste the key that starts with ak_\. API Key/);
  // The provider's steps wait behind the button; the methods are the Methods tab's.
  assert.doesNotMatch(words, /Open API keys|Create an Acme API key|listDeals|Listed deals/);
  // Saving is all it does: no Next, no Verify, no step rail.
  assert.doesNotMatch(words, /Next|Back|Verif|Step 1|Cancel/);
  const save = [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].filter((m) => text(m[1]) === "Save");
  assert.equal(save.length, 1);
  assert.match(save[0][0], /type="submit"/);
  assert.match(save[0][0], /form="connector-credentials-form"/);
  assert.deepEqual(buttonsOf(html).filter((b) => b === "How to set up"), ["How to set up"]);
});

test("a connector with no setup guide has no How to set up", () => {
  const words = dialog(connector({ state: "unconfigured", savedCredentialKeys: [] }));
  assert.match(words, /Save your API Key/);
  assert.doesNotMatch(words, /How to set up/);
});

test("How to set up holds the provider's steps, the redirect URI under the step that asks for it, and the reference links", () => {
  const steps = (redirectUri: string | null) =>
    text(renderToStaticMarkup(createElement(SetupSteps, { setup: GUIDE, hasRedirect: true, redirectUri })));
  const words = steps("https://mixos.test/cb");
  assert.match(words, /1 Open API keys in the Acme console\. 2 Add this redirect URI to the app\./);
  assert.match(words, /Copy Reference API reference/);
  assert.match(renderToStaticMarkup(createElement(SetupSteps, { setup: GUIDE, hasRedirect: true, redirectUri: "https://mixos.test/cb" })), /value="https:\/\/mixos\.test\/cb"/);
  // No origin configured: it says what to set instead.
  assert.match(steps(null), /Set NEXTAUTH_URL/);
});

test("saved and never verified, the summary says Not verified, with Verify and the manifest's note", () => {
  const html = dialogHtml(connector({ setup: GUIDE }));
  const words = text(html);
  assert.match(words, /Credentials API Key saved/);
  assert.match(words, /Changes data Yes, through 1 method, for apps that ask to\. Verified Not verified This reads one deal\. Verify /);
  assert.match(words, /Verify Re-configure Updated/, "Re-configure last, below the table");
  // The form and its guide give way to the summary.
  assert.doesNotMatch(words, /Save your API Key|How to set up|Next|Back/);
});

test("verified, the row says so with the connector's detail, and Re-verify stays on offer", () => {
  const words = dialog(connector({ verification: VERIFIED }));
  // The time is the reader's clock's, so the server renders the detail alone.
  assert.match(words, /Verified Verified Found 3 deals\. Re-verify/);
  assert.doesNotMatch(words, /Not verified|Failed|Set up and working/);
});

test("a failed check says Failed on the row, with Re-verify, and its reason under the table", () => {
  const words = dialog(connector({ verification: FAILED }));
  assert.match(words, /Verified Failed Re-verify/);
  assert.match(
    words,
    /Re-verify The provider rejected the credentials\. Check the key hasn't been revoked\. Reference: req-123 Re-configure/,
  );
  // A pass shows no reason box.
  assert.doesNotMatch(dialog(connector({ verification: VERIFIED })), /Reference:/);
});

test("the Verified row reads the latest check: this dialog's own, else the stored failure, else the stored pass", () => {
  assert.deepEqual(verifyView(UNVERIFIED, null), { kind: "unverified" });
  assert.deepEqual(verifyView(VERIFIED, null), { kind: "passed", at: 1, detail: "Found 3 deals." });
  assert.deepEqual(verifyView(FAILED, null), { kind: "failed", ...FAILED.failure, lastPassedAt: 1 });
  // Pressed here: newer than anything stored, pass or fail.
  assert.deepEqual(verifyView(FAILED, { at: 9, ok: true, detail: null }), { kind: "passed", at: 9, detail: null });
  assert.deepEqual(
    verifyView(VERIFIED, { at: 9, ok: false, message: "No.", adminHint: null, upstreamRequestId: null }),
    { kind: "failed", at: 9, message: "No.", adminHint: null, upstreamRequestId: null, lastPassedAt: 1 },
  );
});

/** A three-legged OAuth connector with its client id and secret saved. */
const oauthConnector = (connected: boolean, over: Partial<ConnectorWithStatus> = {}) =>
  connector({
    credentialFields: [
      { key: "clientId", label: "Client ID", type: "text" },
      { key: "clientSecret", label: "Client Secret", type: "password" },
    ],
    savedCredentialKeys: ["clientId", "clientSecret"],
    auth: {
      strategy: "oauth2_authorization_code",
      credentialKeys: ["clientId", "clientSecret"],
      scopes: [{ scope: "deals:read", requested: true, access: "read" }],
    },
    state: connected ? "ready" : "needs-authorization",
    oauth: { connected, expiresAt: null, redirectUri: "https://mixos.test/cb", scopes: [] },
    ...over,
  } as Partial<ConnectorWithStatus>);

test("an OAuth connector not yet connected: Connect on its Account row, and Verify waits for it", () => {
  const html = dialogHtml(oauthConnector(false));
  const words = text(html);
  assert.match(words, /Account Not connected\. Connect sends you to Acme CRM to approve; .* Connect Access deals:read/);
  assert.match(words, /Verified Not verified Connect first: Verify tests with the grant\. Verify/);
  const verify = [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].find((m) => text(m[1]) === "Verify");
  assert.match(verify?.[0] ?? "", /disabled=""/);
  assert.match(html, /href="\/api\/connectors\/crm\/oauth\/start\?return=%2Fadmin%2Fconnectors%3Fconnector%3Dcrm"/);
  // No grant, so no scope is marked granted or refused yet.
  assert.doesNotMatch(html, /Granted by the provider|Not requested by this connector/);
});

test("connected, the Account row says so and offers Reconnect, and Verify can run", () => {
  const html = dialogHtml(oauthConnector(true));
  const words = text(html);
  assert.match(words, /Account Connected\. Reconnect/);
  const verify = [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].find((m) => text(m[1]) === "Verify");
  assert.ok(verify);
  assert.doesNotMatch(verify[0], /disabled=""/);
});

test("a public API, with nothing to save, is the summary from the start, with no Re-configure", () => {
  const words = dialog(connector({ credentialFields: [], savedCredentialKeys: [], auth: { strategy: "none" } }));
  assert.match(words, /Verified Not verified Verify Updated/);
  assert.doesNotMatch(words, /Credentials|Save|Re-configure/);
});

test("the summary of a read-only connector says it changes nothing", () => {
  const words = dialog(
    connector({ telemetry: [READ], verification: VERIFIED, dependents: { required: ["Pipeline"], optional: [], writes: [] } }),
  );
  assert.match(words, /Changes data No\. Every method only reads\./);
});

test("the tabs start at Configuration, which opens by default, and there is no Details or Scopes", () => {
  const { labels, selected } = tabsOf(dialogHtml(connector()));
  assert.deepEqual(labels, ["Configuration", "1 App", "2 Methods", "Usage Logs"]);
  assert.deepEqual(selected, ["Configuration"]);
  assert.match(dialog(connector()), /Verified Not verified/);
});

test("Apps and Methods count what they list, one and many", () => {
  const one = connector({ telemetry: [READ] });
  const none = { ...one, reach: { ...one.reach, apps: [] } };
  assert.deepEqual(tabsOf(dialogHtml(one)).labels.slice(1, 3), ["1 App", "1 Method"]);
  assert.deepEqual(tabsOf(dialogHtml(none)).labels.slice(1, 3), ["0 Apps", "1 Method"]);
});

test("the Apps tab lists each app that declares the connector", () => {
  const words = dialog(connector(), "apps");
  assert.deepEqual(tabsOf(dialogHtml(connector(), "apps")).selected, ["1 App"]);
  assert.match(words, /Reach/);
  assert.match(words, /Pipeline/);
});

// ── Methods and Usage Logs ─────────────────────────────────────────────────

/** An OAuth connector whose grant was refused the one scope its read needs. */
const refusedGrant = () =>
  connector({
    telemetry: [{ ...READ, scopes: ["https://api.acme.test/auth/deals.readonly"] }, WRITE],
    auth: {
      strategy: "oauth2_authorization_code",
      credentialKeys: ["clientId", "clientSecret"],
      scopesUrl: "https://acme.test/docs/scopes",
      scopes: [
        {
          scope: "https://api.acme.test/auth/deals.readonly",
          requested: true,
          access: "read",
          description: "See your deals",
        },
      ],
    },
    oauth: { connected: true, expiresAt: null, redirectUri: "https://mixos.test/cb", scopes: [] },
    access: { granted: ["https://api.acme.test/auth/other"], grantedKnown: true, log: [] },
    scopeStatus: [{ scope: "https://api.acme.test/auth/deals.readonly", status: "refused", recordedAt: 1 }],
  } as Partial<ConnectorWithStatus>);

test("each method says when it was last used, and a refused scope still shows, without the scope list", () => {
  const words = dialog(refusedGrant(), "methods");
  assert.match(words, /listDeals GET \/deals Scope refused Listed deals Last used/);
  // Nothing to read the history from, rendered alone: unknown, never "not used".
  assert.match(words, /Last used Call history unavailable/);
  assert.doesNotMatch(words, /Needs|Not used yet|No calls in/);
  assert.doesNotMatch(words, /deals\.readonly/, "the scopes themselves aren't listed");
  assert.match(words, /Permissions: Acme CRM API scopes documentation/);
});

/**
 * A promise React reads as already settled (`use` takes `status` and `value`
 * off a thenable), so the streamed badges render in one server pass.
 */
function settled<T>(value: T): Promise<T> {
  return Object.assign(Promise.resolve(value), { status: "fulfilled", value });
}

test("the badges: grey with the retention for none, the app for a success, why for a failure or a block", () => {
  const withCalls = (calls: LastMethodCalls | null, callRetentionDays: number | null = 90) =>
    text(
      renderToStaticMarkup(
        createElement(ConnectorConfigureDialog, {
          connector: connector({ telemetry: [READ, WRITE, { ...READ, method: "getDeal" }] }),
          open: true,
          onClose: () => {},
          initialTab: "methods",
          configureAction: async () => true,
          testAction: async () => ({ ok: true as const, detail: null }),
          lastCalls: settled(calls),
          callRetentionDays,
        }),
      ),
    );
  const words = withCalls({
    crm: {
      listDeals: { appSlug: "pipeline", appName: "Pipeline", outcome: "ok", category: null, at: 1 },
      createDeal: { appSlug: "pipeline", appName: "Pipeline", outcome: "refused", category: "write-not-asked", at: 2 },
    },
  });
  // The time is the reader's clock's, so the server renders a dash for it.
  assert.match(words, /listDeals .* Last used — · Pipeline/);
  assert.match(words, /createDeal .* Last used Blocked by MixOS: the app didn't ask to change data/);
  assert.match(words, /getDeal .* Last used No calls in 90 days/);
  assert.match(withCalls({ crm: {} }, null), /Last used No recorded calls/);
  assert.match(withCalls(null), /Last used Call history unavailable/);
});

test("a refused scope's pill names it in the provider's own words, where the catalogue has them", () => {
  const c = refusedGrant();
  const scopeOf = new Map((c.auth?.scopes ?? []).map((s) => [s.scope, s]));
  const note = methodNote(c.telemetry[0], () => "refused", scopeOf);
  assert.equal(note?.label, "Scope refused");
  assert.equal(
    note?.tip,
    'The provider didn\'t grant deals.readonly ("See your deals"), so it fails. Connect again and approve every permission.',
  );
  // One the catalogue doesn't describe is named by its id alone.
  assert.match(methodNote(c.telemetry[0], () => "refused", new Map())?.tip ?? "", /didn't grant deals\.readonly, so/);
  assert.equal(methodNote(c.telemetry[0], () => "held", scopeOf), null);
});

test("on a connector where each person connects their own account, Scope refused says it is your grant", () => {
  const c = refusedGrant();
  const scopeOf = new Map((c.auth?.scopes ?? []).map((s) => [s.scope, s]));
  const tip = methodNote(c.telemetry[0], () => "refused", scopeOf, true)?.tip ?? "";
  assert.match(tip, /^Your own grant doesn't include deals\.readonly \("See your deals"\), so it fails when it runs as you\./);
  assert.match(tip, /theirs may hold it/);
});

test("with no grant on record, the Methods tab says no method can read Scope refused yet", () => {
  const unconnected = (userScoped: boolean) =>
    dialog(
      { ...refusedGrant(), access: { granted: [], grantedKnown: false, log: [] }, scopeStatus: [], userScoped },
      "methods",
    );
  assert.match(unconnected(false), /Nobody has connected this yet, .* No method can read Scope refused until someone does\./);
  assert.match(unconnected(true), /You haven't connected your own account yet, .* until you do\./);
  // Connected: the marks are the answer, and no note.
  assert.doesNotMatch(dialog(refusedGrant(), "methods"), /connected this yet|own account yet/);
  // An API key records no grant to check: nothing to say.
  assert.doesNotMatch(dialog(connector(), "methods"), /connected this yet/);
});

test("an API-key or Basic connector's Methods tab says its credential's permissions are the provider's to show", () => {
  assert.match(dialog(connector(), "methods"), /authenticates with an API key/);
  const basic = dialog(connector({ auth: { strategy: "basic", credentialKeys: ["username", "password"] } }), "methods");
  assert.match(basic, /signs in with HTTP Basic credentials/);
  assert.doesNotMatch(basic, /API key/);
  // Client credentials ask for the manifest's scopes: no console to point at.
  const client = dialog(
    connector({ auth: { strategy: "oauth2_client_credentials", credentialKeys: ["clientId", "clientSecret"] } }),
    "methods",
  );
  assert.doesNotMatch(client, /API key|HTTP Basic|provider's own console/);
});

test("a connector declaring no methods still links its scope documentation, and says it has nothing to call", () => {
  const words = dialog(
    connector({
      telemetry: [],
      dependents: { required: ["Pipeline"], optional: [], writes: [] },
      auth: { strategy: "apiKey", credentialKeys: ["apiKey"], scopesUrl: "https://acme.test/docs/scopes" },
    }),
    "methods",
  );
  assert.match(words, /declares no methods/);
  assert.match(words, /authenticates with an API key/);
  assert.match(words, /Permissions: Acme CRM API scopes documentation/);
});

test("Usage Logs words a failure, and a call MixOS blocked, the way the badges do", () => {
  const words = dialog(
    connector({
      access: {
        granted: [],
        grantedKnown: false,
        log: [
          { method: "createDeal", appSlug: "pipeline", appName: "Pipeline", userName: null, outcome: "refused", errorCategory: "narrowed", at: 2 },
          { method: "listDeals", appSlug: "pipeline", appName: "Pipeline", userName: "Ana", outcome: "error", errorCategory: "rate_limited", at: 1 },
        ],
      },
    }),
    "logs",
  );
  assert.match(words, /createDeal Blocked by MixOS: this app's limits leave it out/);
  assert.match(words, /listDeals Rate limited/);
  assert.doesNotMatch(words, /rate_limited|narrowed/);
});

// ── an optional credential field ───────────────────────────────────────────

const API_KEY = { key: "apiKey", label: "API Key", type: "password" as const };
const API_HOST = { key: "baseUrl", label: "API host", type: "text" as const, optional: true };

test("an optional credential field says so and isn't required; the step names the required ones", () => {
  const words = dialog(
    connector({ state: "unconfigured", savedCredentialKeys: [], credentialFields: [API_KEY, API_HOST] }),
  );
  assert.match(words, /Save your API Key /);
  assert.doesNotMatch(words, /Save your API Key and/);
  // The asterisk, and its "(required)" for a screen reader, on the key only.
  assert.match(words, /API Key \* \(required\)/);
  assert.match(words, /API host \(optional\)/);
  assert.doesNotMatch(words, /API host \(optional\) \*/);
  const html = dialogHtml(connector({ state: "unconfigured", savedCredentialKeys: [], credentialFields: [API_KEY, API_HOST] }));
  // The inputs themselves, whatever order React writes their attributes in.
  const input = (name: string) => html.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))?.[0] ?? "";
  assert.match(input("apiKey"), /required=""/);
  assert.doesNotMatch(input("baseUrl"), /required=""/);
});

test("an app's own credentials: optional says so, and Already saved only on what is saved", () => {
  const panel = (own: Parameters<typeof AppCredentialsPanel>[0]["own"]) =>
    text(
      renderToStaticMarkup(
        createElement(AppCredentialsPanel, {
          connectorName: "crm",
          connectorDisplayName: "Acme CRM",
          appSlug: "pipeline",
          appName: "Pipeline",
          fields: [API_KEY, API_HOST],
          isOAuth: false,
          own,
          actions: { configure: async () => true, test: async () => ({ ok: true as const, detail: null }), remove: async () => {} },
        }),
      ),
    );
  const fresh = panel(undefined);
  assert.match(fresh, /API Key \* \(required\)/);
  assert.match(fresh, /API host \(optional\)/);
  assert.doesNotMatch(fresh, /API host \(optional\) \*/);

  const saved = panel({
    appSlug: "pipeline",
    state: "ready",
    savedKeys: ["apiKey"],
    configuredAt: null,
    configuredBy: null,
    verifiedAt: null,
    verifiedDetail: null,
  });
  assert.match(saved, /API Key Already saved\. Leave blank to keep the current value\./);
  assert.doesNotMatch(saved, /API host \(optional\) Already saved/);
});

// ── the tile ────────────────────────────────────────────────────────────────

const tile = (c: ConnectorWithStatus) =>
  text(
    renderToStaticMarkup(
      createElement(ConnectorTile, {
        connector: c,
        onConfigure: () => {},
        onDisable: () => {},
        onEnable: () => {},
        onReset: () => {},
        onRemove: () => {},
        switching: false,
      }),
    ),
  );

/** Configured: a credential row was saved. */
const SAVED = { ...UNVERIFIED, configuredAt: 1 };
const OFF = "2026-11-30T12:00:00.000Z";

test("an enabled tile offers Disable and Configure, and neither Reset nor Delete", () => {
  const words = tile(connector({ verification: SAVED }));
  assert.match(words, /Disable Configure/);
  assert.doesNotMatch(words, /Reset|Delete|Enable/);
});

test("a disabled, configured tile offers Delete, Reset and Enable, and no Configure", () => {
  const words = tile(connector({ verification: SAVED, disabledAt: OFF }));
  assert.match(words, /Delete Reset Enable/);
  assert.doesNotMatch(words, /Disabled/, "Enable says it is off; no pill repeats it");
  assert.doesNotMatch(words, /\bConfigure\b/, "the status pill still says Configured");
});

test("a disabled tile with nothing set up offers no Reset", () => {
  // Nothing saved yet.
  assert.doesNotMatch(tile(connector({ state: "unconfigured", disabledAt: OFF })), /Reset/);
  // Reads as Configured, since it asks for no credentials, with nothing stored.
  assert.doesNotMatch(
    tile(connector({ credentialFields: [], auth: { strategy: "none" }, disabledAt: OFF })),
    /Reset/,
  );
  assert.match(tile(connector({ state: "unconfigured", disabledAt: OFF })), /Delete Enable/);
});

test("set up with only optional fields and none saved, the summary doesn't call them saved", () => {
  const words = dialog(
    connector({
      verification: VERIFIED,
      auth: { strategy: "none" },
      credentialFields: [{ key: "apiKey", label: "Developer API key", type: "password", optional: true }],
      savedCredentialKeys: [],
    }),
  );
  assert.match(words, /Credentials None saved\. Every field is optional\./);
  assert.doesNotMatch(words, /Developer API key saved/);
});
