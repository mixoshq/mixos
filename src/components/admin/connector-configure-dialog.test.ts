/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The connector dialog, rendered on the server: the Read-Only badge beside
 * the name, the Configure wizard with no step for read-only, and the summary
 * a finished setup gives way to, with its one way back in.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ConnectorConfigureDialog from "./connector-configure-dialog";
import type { ConnectorWithStatus } from "./connector-registry-list";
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

const UNVERIFIED = { verifiedAt: null, detail: null, configuredAt: null, configuredBy: null };
const VERIFIED = { verifiedAt: 1, detail: "Found 3 deals.", configuredAt: null, configuredBy: null };

function connector(over: Partial<ConnectorWithStatus> = {}): ConnectorWithStatus {
  const telemetry = over.telemetry ?? [READ, WRITE];
  const reach = connectorReach({
    connector: { name: "crm", telemetry },
    apps: [{ slug: "pipeline", name: "Pipeline", connectorRequirements: [{ name: "crm", optional: false, access: "write" }] }],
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

const dialog = (c: ConnectorWithStatus, initialTab: "details" | "configure" = "configure") =>
  text(
    renderToStaticMarkup(
      createElement(ConnectorConfigureDialog, {
        connector: c,
        open: true,
        onClose: () => {},
        initialTab,
        configureAction: async () => true,
        testAction: async () => ({ ok: true as const, detail: null }),
      }),
    ),
  );

test("a connector with a method that changes data has no Read-Only badge, and no step to make it read-only", () => {
  const words = dialog(connector());
  assert.doesNotMatch(words, /Read-Only/);
  assert.doesNotMatch(words, /Choose whether it can change data|Allow changes|Make read-only/);
});

test("a connector whose every method only reads says Read-Only beside its name", () => {
  const words = dialog(connector({ telemetry: [READ], dependents: { required: ["Pipeline"], optional: [], writes: [] } }));
  assert.match(words, /^Acme CRM Read-Only A CRM\./);
});

test("mid-setup, the wizard shows its step and Back/Next, and no row of shortcuts", () => {
  const words = dialog(connector());
  assert.match(words, /Verify the connection/);
  assert.match(words, /Back/);
  assert.doesNotMatch(words, /Update credentials|Change access|Reconnect|Verify again|Re-setup/);
});

test("after the credentials, a step lists the connector's methods, before Verify", () => {
  const labels = [
    ...renderToStaticMarkup(
      createElement(ConnectorConfigureDialog, {
        connector: connector(),
        open: true,
        onClose: () => {},
        initialTab: "configure",
        configureAction: async () => true,
        testAction: async () => ({ ok: true as const, detail: null }),
      }),
    ).matchAll(/aria-label="(Step [^"]*)"/g),
  ].map((m) => text(m[1]));
  assert.deepEqual(labels, [
    "Step 1 of 3: Save your API Key (completed)",
    "Step 2 of 3: This connector's methods (completed)",
    "Step 3 of 3: Verify the connection",
  ]);
});

test("a connector declaring no method has no methods step", () => {
  const words = dialog(connector({ telemetry: [], dependents: { required: ["Pipeline"], optional: [], writes: [] } }));
  assert.doesNotMatch(words, /This connector's methods/);
});

test("set up, the wizard gives way to what it produced, with Re-setup at the bottom", () => {
  const words = dialog(connector({ verification: VERIFIED }));
  assert.match(words, /Set up and working/);
  assert.match(words, /Credentials API Key saved/);
  assert.match(words, /Connection Works — Found 3 deals\./);
  assert.match(words, /Changes data Yes, through 1 method, for apps that ask to\./);
  assert.match(words, /for apps that ask to\. Re-setup /, "last, below the summary");
  assert.doesNotMatch(words, /Verify the connection|Back|Next|Update credentials|Change access|Verify again/);
});

test("the summary of a read-only connector says it changes nothing", () => {
  const words = dialog(
    connector({ telemetry: [READ], verification: VERIFIED, dependents: { required: ["Pipeline"], optional: [], writes: [] } }),
  );
  assert.match(words, /Changes data No\. Every method only reads\./);
});

test("the Details tab counts every method, and those that change data", () => {
  const words = dialog(connector(), "details");
  assert.match(words, /What apps can call Version 1\.4\.0 · 2 methods, 1 of which changes data\./);
});
