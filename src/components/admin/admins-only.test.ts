/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** What an admin page shows anyone who isn't an admin. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import AdminsOnly from "./admins-only";

test("it says the page is for admins, and points to the person's own apps", () => {
  const html = renderToStaticMarkup(createElement(AdminsOnly));
  assert.match(html, /Only admins can open this page/);
  assert.match(html, /href="\/apps"[^>]*>Open App Manager</);
});
