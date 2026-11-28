/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * A Registry app's pages where its code runs in a runner (src/lib/apps/loader.ts):
 * its module never imported on the server, a client page loaded in the
 * browser only, a server page refused.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import type { ReactElement } from "react";
import { clientPages, pageLoaders } from "@/generated/app-page-loaders";
import { registryInstalls } from "@/generated/registry-installs";
import { loadAppPage } from "@/lib/apps/loader";
import { BrowserOnlyAppPage } from "@/components/apps/browser-only-page";
import { forceAppIsolation } from "./app-runners";
import { isolationSupport } from "./supervisor";

const skip = isolationSupport().supported ? false : "this Node has no network permission";
const SLUG = "paged-registry-app";
let imported = 0;

function setUp() {
  (process.env as Record<string, string>).NODE_ENV = "production";
  registryInstalls.push({ kind: "app", slug: SLUG } as never);
  for (const key of [`${SLUG}/pages/Main`, `${SLUG}/pages/server/Main`]) {
    pageLoaders[key] = async () => {
      imported++;
      return { default: () => null };
    };
  }
  (clientPages as Set<string>).add(`${SLUG}/pages/Main`);
  forceAppIsolation(true);
}

test("a client page loads in the browser only: its module is never imported here", { skip }, async () => {
  setUp();
  const Page = await loadAppPage(SLUG, []);
  assert.ok(Page);
  const element = (Page as () => ReactElement<{ pageKey: string }>)();
  assert.equal(element.type, BrowserOnlyAppPage);
  assert.equal(element.props.pageKey, `${SLUG}/pages/Main`);
  assert.equal(imported, 0);
});

test("a server page is refused, and says why, without being imported", { skip }, async () => {
  const Page = await loadAppPage(SLUG, ["server"]);
  const element = (Page as () => ReactElement<{ children: string }>)();
  assert.equal(element.type, "p");
  assert.match(element.props.children, /must be a client page/);
  assert.equal(imported, 0);
});

test("where apps run in the server process, the page is imported as before", { skip }, async () => {
  forceAppIsolation(false);
  await loadAppPage(SLUG, ["server"]);
  assert.equal(imported, 1);
});
