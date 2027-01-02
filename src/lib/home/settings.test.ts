/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** What an admin may publish as the home page, and how the stored value is read. */

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_HOME_SETTINGS,
  fillName,
  HOME_HEADLINE_MAX_LENGTH,
  HOME_INTRO_MAX_LENGTH,
  parseHomeSettings,
  validateHomeSettings,
} from "./settings";

test("nothing stored is not published, and a broken value throws rather than taking the page down", () => {
  assert.equal(parseHomeSettings(null), DEFAULT_HOME_SETTINGS);
  assert.equal(parseHomeSettings("").published, false);
  assert.throws(() => parseHomeSettings("{"));
  assert.throws(() => parseHomeSettings('{"published":"yes"}'));
});

test("publishing tidies the text, and what is saved reads back the same", () => {
  const result = validateHomeSettings({ headline: "  Find\n work ", intro: " One.\r\nTwo. " });
  assert.ok(result.ok);
  assert.deepEqual(result.settings, { published: true, headline: "Find work", intro: "One.\nTwo." });
  assert.deepEqual(parseHomeSettings(JSON.stringify(result.settings)), result.settings);
});

test("publishing needs a headline and an introduction, neither too long", () => {
  const error = (input: unknown) => {
    const result = validateHomeSettings(input);
    return result.ok ? null : result.error;
  };
  assert.match(error({ headline: " ", intro: "x" }) ?? "", /headline/);
  assert.match(error({ headline: "x", intro: " " }) ?? "", /introduction/);
  assert.match(error({ headline: "x".repeat(HOME_HEADLINE_MAX_LENGTH + 1), intro: "x" }) ?? "", /under 120/);
  assert.match(error({ headline: "x", intro: "x".repeat(HOME_INTRO_MAX_LENGTH + 1) }) ?? "", /under 1,000/);
  assert.match(error(null) ?? "", /aren't valid/);
});

test("the name is filled in as it is, wherever it appears", () => {
  assert.equal(fillName("{name}: why {name}?", "A $& B"), "A $& B: why A $& B?");
});
