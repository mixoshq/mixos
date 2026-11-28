/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The welcome tour's last card offers what the person can do: an admin, add
 * to the install; anyone else, use what an admin gave them. Only an admin
 * adds apps, connectors or themes, so nobody else is told to.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { nextSteps } from "./installed";

test("an admin is offered what there is to add", () => {
  assert.deepEqual(nextSteps(true).map((s) => s.label), ["Add Apps", "Add Connectors", "Add Themes"]);
});

test("anyone else is offered what is theirs, and nothing only an admin can do", () => {
  const labels = nextSteps(false).map((s) => s.label);
  assert.deepEqual(labels, ["Your Apps", "My Connections", "Search"]);
  assert.ok(labels.every((l) => !l.startsWith("Add ")));
});
