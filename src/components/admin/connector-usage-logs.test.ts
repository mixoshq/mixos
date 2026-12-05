/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The Usage Logs' filters: what each dropdown offers, from the calls kept, and
 * the heading over what they matched. Rendered without a browser, the tab shows
 * its dropdowns disabled until the server says what they offer.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ConnectorUsageLogs, { filterOptions, logHeading } from "./connector-usage-logs";
import type { ConnectorLogEntry, ConnectorLogFacets } from "@/lib/connectors/access";

const FACETS: ConnectorLogFacets = {
  apps: [
    { slug: "pipeline-1a2b3c4d", name: "Pipeline" },
    { slug: "gone-app", name: null },
    { slug: null, name: null },
  ],
  users: [
    { id: "u1", name: "Ana", email: "ana@a.test" },
    { id: "u2", name: "Ana", email: "ana@b.test" },
    { id: "u3", name: "Bo", email: "bo@a.test" },
    { id: null, name: null, email: null },
  ],
  methods: ["createDeal", "listDeals"],
};

const ROW: ConnectorLogEntry = {
  method: "listDeals",
  appSlug: "pipeline-1a2b3c4d",
  appName: "Pipeline",
  userName: "Ana",
  outcome: "ok",
  errorCategory: null,
  at: 1,
};

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

test("each dropdown: All first, every value kept, and the calls with none last", () => {
  const o = filterOptions(FACETS);
  assert.deepEqual(o.app, [
    { value: "all", label: "All apps" },
    { value: "=pipeline-1a2b3c4d", label: "Pipeline" },
    // An app this build doesn't carry is named by its slug.
    { value: "=gone-app", label: "gone-app" },
    { value: "none", label: "No app" },
  ]);
  assert.deepEqual(o.user, [
    { value: "all", label: "All users" },
    // Two people share a name: each carries an email to tell them apart.
    { value: "=u1", label: "Ana (ana@a.test)" },
    { value: "=u2", label: "Ana (ana@b.test)" },
    { value: "=u3", label: "Bo" },
    { value: "none", label: "System (no user)" },
  ]);
  assert.deepEqual(o.method, [
    { value: "all", label: "All methods" },
    { value: "=createDeal", label: "createDeal" },
    { value: "=listDeals", label: "listDeals" },
  ]);
});

test("no call without an app or a user: no choice for them; nothing read: only All", () => {
  const o = filterOptions({ apps: [{ slug: "a", name: "A" }], users: [{ id: "u", name: "U", email: null }], methods: [] });
  assert.ok(!o.app.some((x) => x.value === "none"));
  assert.ok(!o.user.some((x) => x.value === "none"));
  assert.deepEqual(filterOptions(null), {
    app: [{ value: "all", label: "All apps" }],
    user: [{ value: "all", label: "All users" }],
    method: [{ value: "all", label: "All methods" }],
  });
});

test("the heading: the latest unfiltered, and how many a filter matched", () => {
  assert.equal(logHeading([ROW, ROW], false), "Last 2 requests");
  assert.equal(logHeading([], false), "Last 100 requests");
  assert.equal(logHeading(Array(100).fill(ROW), true), "Last 100 matching requests");
  assert.equal(logHeading([ROW], true), "1 matching request");
  assert.equal(logHeading([], true), "0 matching requests");
});

test("the tab: filters, held off until the server says what they offer, and the app by name", () => {
  const actions = { read: async () => [], facets: async () => FACETS };
  const html = renderToStaticMarkup(
    createElement(ConnectorUsageLogs, { connectorName: "crm", latest: [ROW], actions }),
  );
  const words = text(html);
  assert.match(words, /Last 1 requests App All apps User All users Method All methods/);
  assert.equal((html.match(/<select[^>]*disabled=""/g) ?? []).length, 3);
  // The app's name, its slug in the title.
  assert.match(html, /<td[^>]*title="pipeline-1a2b3c4d"[^>]*>Pipeline<\/td>/);
});

test("no actions, or nothing recorded: no filters", () => {
  const actions = { read: async () => [], facets: async () => FACETS };
  const bare = text(renderToStaticMarkup(createElement(ConnectorUsageLogs, { connectorName: "crm", latest: [ROW] })));
  assert.doesNotMatch(bare, /All apps/);
  const empty = text(
    renderToStaticMarkup(createElement(ConnectorUsageLogs, { connectorName: "crm", latest: [], actions })),
  );
  assert.doesNotMatch(empty, /All apps/);
  assert.match(empty, /Nothing recorded yet\. No app has called this connector\./);
});

test("calls the page couldn't read say so, not that nothing was recorded", () => {
  const actions = { read: async () => [], facets: async () => FACETS };
  const html = text(
    renderToStaticMarkup(createElement(ConnectorUsageLogs, { connectorName: "crm", latest: null, actions })),
  );
  assert.match(html, /Couldn(?:'|&#x27;)t read the calls\./);
  assert.doesNotMatch(html, /Nothing recorded yet/);
  assert.doesNotMatch(html, /All apps/);
});
