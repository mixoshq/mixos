/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** The tab a link to an app's details names (./app-dialog-tabs.ts). */

import { test } from "node:test";
import assert from "node:assert/strict";
import { dialogTabFromParam } from "./app-dialog-tabs";

test("a link names a tab by its label: reach is the Reach tab", () => {
  assert.equal(dialogTabFromParam("reach"), "connectors");
  assert.equal(dialogTabFromParam("Reach"), "connectors");
  assert.equal(dialogTabFromParam("hooks"), "wiring");
  assert.equal(dialogTabFromParam("mcp"), "mcp");
  assert.equal(dialogTabFromParam(["database", "mcp"]), "database");
});

test("no tab, or one it doesn't have, opens on Overview", () => {
  assert.equal(dialogTabFromParam(undefined), "overview");
  assert.equal(dialogTabFromParam(""), "overview");
  assert.equal(dialogTabFromParam("constructor"), "overview");
  assert.equal(dialogTabFromParam("nonsense"), "overview");
});
