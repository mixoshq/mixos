/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The App Manager with nothing to list says why: nothing was granted, or what
 * was granted is switched off.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import AppManagerList from "./app-manager-list";

const empty = (switchedOff?: number) =>
  renderToStaticMarkup(createElement(AppManagerList, { apps: [], installedSlugs: [], switchedOff })).replace(/&#x27;/g, "'");

test("with nothing granted, it says to ask an admin", () => {
  assert.match(empty(), /No apps have been granted to you yet\. Ask an admin to grant access\./);
});

test("with what was granted switched off, it says so, and that it comes back", () => {
  assert.match(empty(1), /An admin has switched off the app you were given\. It will be back here when it is switched on again\./);
  assert.match(empty(2), /An admin has switched off the 2 apps you were given\. They will be back here/);
  assert.doesNotMatch(empty(1), /No apps have been granted/);
});
