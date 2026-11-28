/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The app dialog's Reach tab, rendered on the server: the hosts an app's own
 * code may call, from its `egress`, under its connectors, and the empty state
 * for an app that declares none.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AppManifest } from "@/lib/apps/types";
import type { AppReachDetails } from "@/lib/apps/app-reach";
import { AppReachTab } from "./app-details-dialog";

/** The text a reader sees, tags and entities aside. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

function app(extra: Partial<AppManifest>): AppManifest {
  return {
    slug: "notes",
    name: "Notes",
    description: "",
    tagline: null,
    icon: "notebook",
    connectors: [],
    optionalConnectors: [],
    connectorRequirements: [],
    database: false,
    updatedAt: [],
    notifications: false,
    hasPages: true,
    pageCount: 1,
    global: false,
    roles: [],
    defaultRole: null,
    hookCounts: { actions: 0, filters: 0 },
    hooks: { emits: { actions: [], filters: [] }, listens: { actions: [], filters: [] } },
    authors: [],
    keywords: [],
    screenshots: [],
    license: null,
    appUrl: null,
    appSupportUrl: null,
    lastUpdated: null,
    escapes: [],
    env: [],
    egress: [],
    sync: [],
    routes: [],
    widgets: [],
    schedules: [],
    telemetry: [],
    provides: [],
    consumes: [],
    emits: [],
    listensTo: [],
    branding: null,
    search: [],
    mcp: [],
    ...extra,
  };
}

/** The tab as it first renders, before its read returns. */
const reach = (manifest: AppManifest) =>
  renderToStaticMarkup(createElement(AppReachTab, { app: manifest, missingConnectors: [], details: null }));

/** The tab once its read has returned. */
const reachWith = (manifest: AppManifest, details: Partial<AppReachDetails>) =>
  renderToStaticMarkup(
    createElement(AppReachTab, {
      app: manifest,
      missingConnectors: [],
      details: {
        tier: "in-process",
        observed: { connectorMethods: [], hosts: [] },
        connectorNames: {},
        limited: [],
        writesDenied: [],
        ownCredentials: [],
        writable: [],
        disabled: [],
        optionalUnready: [],
        anomalies: [],
        history: [],
        ...details,
      } as AppReachDetails,
    }),
  );

test("an app declaring egress lists each host, in mono, under Network", () => {
  const html = reach(app({ egress: ["api.example.com", "files.example.net"] }));
  const words = text(html);
  assert.match(words, /Connectors This app calls no connector/);
  assert.match(words, /Network The only hosts this app's own code can call\. Each request, and each redirect, is checked against this list\./);
  for (const host of ["api.example.com", "files.example.net"]) {
    assert.ok(html.includes(`font-mono text-xs">${host}</code>`), `${host} isn't listed in mono`);
  }
  assert.doesNotMatch(words, /makes no outbound calls/);
  assert.doesNotMatch(words, /one level of subdomain/);
});

test("a wildcard entry says what it covers", () => {
  const words = text(reach(app({ egress: ["*.example.com"] })));
  assert.match(words, /An entry starting with \*\. covers one level of subdomain under the name after it, and not that name itself\./);
});

test("an app declaring no egress says it reaches outside services only through its connectors", () => {
  const words = text(
    reach(
      app({
        connectors: ["crm"],
        connectorRequirements: [{ name: "crm", optional: false, access: "read", version: "1.2.0" }],
      }),
    ),
  );
  assert.match(words, /Network This app makes no outbound calls of its own\. It reaches outside services only through its connectors\./);
  assert.match(words, /Connectors crm crm 1\.2\.0 or later Ready Can Reads data Set by an admin Last 30 days/);
  assert.doesNotMatch(words, /Changes data/);
});

test("a connector the app changes data in says so", () => {
  const words = text(
    reach(
      app({
        connectors: ["crm"],
        connectorRequirements: [{ name: "crm", optional: false, access: "write", version: "2.0.0" }],
      }),
    ),
  );
  assert.match(words, /crm 2\.0\.0 or later Ready Can Reads and changes data/);
});

test("everything is in the tab: it links to no page of its own", () => {
  const html = reach(app({ egress: ["api.example.com"] }));
  assert.doesNotMatch(html, /\/reach/);
  // Labels come from its manifest, so they show before the read returns.
  assert.match(text(html), /Labels Read-only .*? Its own data only .*? No public routes /);
  assert.match(text(html), /History Reading…/);
});

test("once read, each connector says what an admin set and what it called", () => {
  const words = text(
    reachWith(
      app({
        connectors: ["crm", "mail"],
        connectorRequirements: [
          { name: "crm", optional: false, access: "write", version: "2.0.0" },
          { name: "mail", optional: true, access: "read", version: "1.0.0" },
        ],
      }),
      {
        writable: ["crm"],
        limited: ["crm"],
        ownCredentials: ["crm"],
        disabled: ["mail"],
        observed: { connectorMethods: [{ subject: "crm.listDeals", calls: 12, refused: 1 }], hosts: [] } as never,
      },
    ),
  );
  assert.match(
    words,
    /crm 2\.0\.0 or later Ready Can Reads and changes data Set by an admin Limited · Its own credentials Last 30 days 12 calls , 1 refused Calls by method listDeals 12 calls, 1 refused/,
  );
  assert.match(words, /mail 1\.0\.0 or later · optional Disabled Can Reads data Set by an admin Nothing Last 30 days No calls/);
  assert.match(words, /Needs attention 1 call to crm was refused Connectors ↓/);
});

test("a write an admin took away, or a connector that may not change data here, doesn't say it changes data", () => {
  const crm = app({ connectors: ["crm"], connectorRequirements: [{ name: "crm", optional: false, access: "write", version: "2.0.0" }] });
  const notHere = text(reachWith(crm, { writable: [] }));
  assert.match(notHere, /Can Reads data\. Changing data in it isn't allowed here\./);
  assert.doesNotMatch(notHere, /Reads and changes data/);
  const takenAway = text(reachWith(crm, { writable: ["crm"], writesDenied: ["crm"] }));
  assert.match(takenAway, /Can Reads data\. An admin took away changing it\./);
  assert.doesNotMatch(takenAway, /Reads and changes data/);
});

test("once read, the hosts it may call say how often, and a host it was refused is apart, as blocked", () => {
  const words = text(
    reachWith(app({ egress: ["api.example.com", "files.example.net"] }), {
      observed: {
        connectorMethods: [],
        hosts: [
          { host: "api.example.com", calls: 3, refused: 0 },
          { host: "evil.example.org", calls: 2, refused: 2 },
        ],
      } as never,
    }),
  );
  assert.match(words, /checked against this list\. api\.example\.com 3 requests files\.example\.net Not used yet Blocked/);
  assert.match(
    words,
    /Blocked It tried to reach a host it isn't allowed to\. Every request was refused\. evil\.example\.org 2 tries, refused/,
  );
  assert.match(words, /Needs attention It tried to reach evil\.example\.org , which it isn't allowed to Network ↓/);
  assert.match(words, /Hosts 2 1 blocked/);
});

test("a host a wildcard covers is under that entry, which counts its requests", () => {
  const words = text(
    reachWith(app({ egress: ["*.cdn.example.net"] }), {
      observed: {
        connectorMethods: [],
        hosts: [
          { host: "img.cdn.example.net", calls: 12, refused: 0 },
          { host: "js.cdn.example.net", calls: 3, refused: 1 },
        ],
      } as never,
    }),
  );
  assert.match(words, /\*\.cdn\.example\.net 15 requests , 1 refused img\.cdn\.example\.net 12 requests js\.cdn\.example\.net 3 requests, 1 refused/);
  assert.doesNotMatch(words, /through a wildcard|Not used yet|Blocked/);
  assert.match(words, /Needs attention 1 request to js\.cdn\.example\.net was refused Network ↓/);
});

test("its labels, where its code runs, its unusual activity and its history are in the tab", () => {
  const words = text(
    reachWith(app({ consumes: [{ app: "files", service: "list" }], egress: ["api.example.com"] }), {
      tier: "isolated",
      anomalies: ["Called a method that changes data for the first time"],
      history: [{ action: "app.activate", actor: "admin@example.com", at: "2026-11-28T10:00:00.000Z" }],
    }),
  );
  // The labels this manifest earns; where its code runs is in the summary, not a label.
  assert.match(
    words,
    /Labels Read-only No connector entry asks to change data, .*? Its own tables it may\. No public routes Every route needs a signed-in person.*? MixOS enforces each label/,
  );
  assert.doesNotMatch(words, /Runs isolated|Stays on this instance|Its own data only|What makes it true/);
  assert.match(words, /Needs attention Called a method that changes data for the first time Unusual activity ↓/);
  assert.match(words, /Its code runs Isolated a process of its own/);
  assert.match(words, /Unusual activity Called a method that changes data for the first time/);
  assert.match(words, /History When What happened By 2026-11-28 10:00 app\.activate admin@example\.com/);
});

test("at a glance: where its code runs, its review, its connectors and hosts, and unusual activity", () => {
  const html = renderToStaticMarkup(
    createElement(AppReachTab, {
      app: app({
        connectors: ["crm"],
        connectorRequirements: [{ name: "crm", optional: false, access: "write", version: "2.0.0" }],
        egress: ["api.example.com"],
      }),
      missingConnectors: [],
      trust: { provenance: "Installed from mixos.org", reviewed: true, reviewedBy: "ana@example.com", modified: false } as never,
      details: {
        tier: "in-process",
        observed: { connectorMethods: [], hosts: [] },
        connectorNames: {},
        limited: [],
        writesDenied: [],
        ownCredentials: [],
        writable: ["crm"],
        disabled: [],
        anomalies: ["A spike in calls"],
        history: [],
      } as never,
    }),
  );
  assert.match(
    text(html),
    /Its code runs In the server MixOS's own process Code review Reviewed by ana@example\.com Connectors 1 1 changes data Hosts 1 it may reach Unusual activity 1 open, below/,
  );
});

test("a label is its name and meaning, with how isolation works one link away; a connector's calls by method are closed", () => {
  const html = reachWith(
    app({ connectors: ["crm"], connectorRequirements: [{ name: "crm", optional: false, access: "read", version: "1.0.0" }] }),
    { observed: { connectorMethods: [{ subject: "crm.listDeals", calls: 4, refused: 0 }], hosts: [] } as never },
  );
  assert.match(text(html), /Labels Read-only No connector entry asks to change data/);
  assert.match(
    html,
    /<a href="https:\/\/docs\.mixos\.org\/security\/app-isolation" target="_blank" rel="noopener noreferrer"[^>]*>Learn how app isolation works/,
  );
  assert.match(html, /<details class="group mt-2"><summary[^>]*>.*?Calls by method<\/summary>.*?listDeals/);
  assert.doesNotMatch(html, /<details[^>]* open/);
});

test("an app that keeps to no label says why there are none", () => {
  const words = text(
    reach(
      app({
        egress: ["api.example.com"],
        connectors: ["crm"],
        connectorRequirements: [{ name: "crm", optional: false, access: "write", version: "1.0.0" }],
        consumes: [{ app: "files", service: "list" }],
        routes: [{ path: "x", params: [], methods: [{ method: "GET", auth: ["public"] }] }] as never,
      }),
    ),
  );
  assert.match(words, /Labels None\. An app earns a label only when its manifest keeps to it/);
});

test("what needs an admin is first, each with where it is below; an app with nothing to look at has no box", () => {
  const crm = app({ connectors: ["crm"], connectorRequirements: [{ name: "crm", optional: false, access: "read", version: "1.0.0" }] });
  const words = text(
    renderToStaticMarkup(
      createElement(AppReachTab, {
        app: crm,
        missingConnectors: [{ name: "crm", displayName: "Acme CRM", state: "unconfigured" }],
        details: null,
      }),
    ),
  );
  assert.match(words, /^Needs attention Acme CRM isn't configured Connectors ↓ From its manifest/);
  assert.match(words, /Acme CRM crm 1\.0\.0 or later Not configured/);
  assert.doesNotMatch(text(reach(crm)), /Needs attention/);
});

test("an optional connector says it's optional until read, then whether it's ready and what it needs", () => {
  const manifest = app({
    optionalConnectors: ["cal", "mail"],
    connectorRequirements: [
      { name: "cal", optional: true, access: "read", version: "1.0.0" },
      { name: "mail", optional: true, access: "read", version: "1.0.0" },
    ],
  });
  assert.match(text(reach(manifest)), /cal 1\.0\.0 or later Optional/);
  const words = text(
    reachWith(manifest, { optionalUnready: [{ name: "cal", displayName: "Acme Calendar", state: "needs-authorization" }] }),
  );
  assert.match(words, /cal 1\.0\.0 or later · optional Needs authorization/);
  assert.match(words, /mail 1\.0\.0 or later · optional Ready/);
  // Optional, so it isn't something to fix before the app runs.
  assert.doesNotMatch(words, /Needs attention/);
});
