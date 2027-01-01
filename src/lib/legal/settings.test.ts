/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_LEGAL_SETTINGS,
  LEGAL_TEXT_MAX_LENGTH,
  mainText,
  parseLegalSettings,
  validateLegalSettings,
  type LegalSettingsInput,
} from "./settings";
import { STARTER_TEXT } from "./starter";
import { LEGAL_PAGES } from "./types";

const INPUT: LegalSettingsInput = {
  organization: "Acme Ltd",
  email: "privacy@acme.example",
  effectiveDate: "2027-01-01",
  privacy: null,
  terms: null,
};

function saved(input: Partial<LegalSettingsInput>) {
  const result = validateLegalSettings({ ...INPUT, ...input });
  assert.ok(result.ok, result.ok ? "" : result.error);
  return result.settings;
}

function refusal(input: unknown): string {
  const result = validateLegalSettings(input);
  assert.ok(!result.ok);
  return result.error;
}

test("nothing stored is not published", () => {
  assert.equal(parseLegalSettings(null), DEFAULT_LEGAL_SETTINGS);
  assert.equal(DEFAULT_LEGAL_SETTINGS.published, false);
});

test("what's saved reads back the same, and a broken value is an error rather than 'not published'", () => {
  const settings = saved({ terms: "Be kind." });
  assert.deepEqual(parseLegalSettings(JSON.stringify(settings)), settings);
  assert.throws(() => parseLegalSettings("{"));
  assert.throws(() => parseLegalSettings('{"published":true}'));
});

test("publishing needs who, where to write, and a date", () => {
  assert.match(refusal({ ...INPUT, organization: "  " }), /name of your organization/);
  assert.match(refusal({ ...INPUT, email: "acme" }), /email address/);
  assert.match(refusal({ ...INPUT, effectiveDate: "" }), /date/);
  assert.match(refusal({ ...INPUT, effectiveDate: "2027-02-31" }), /date/);
  assert.match(refusal({ ...INPUT, terms: "x".repeat(LEGAL_TEXT_MAX_LENGTH + 1) }), /too long/);
  assert.match(refusal(null), /aren't valid/);
});

test("the starter text isn't stored, so a better one reaches whoever kept it", () => {
  assert.equal(saved({ privacy: STARTER_TEXT.privacy }).privacy, null);
  assert.equal(saved({ privacy: STARTER_TEXT.privacy.replaceAll("\n", "\r\n") }).privacy, null);
  assert.equal(saved({ privacy: "  \n" }).privacy, null);
  assert.equal(saved({ privacy: "Ours.\r\n" }).privacy, "Ours.");
});

test("placeholders are filled in, as typed, and other braces are left alone", () => {
  const settings = saved({ organization: "A $& B", privacy: "{name} by {organization}, {email}. {other}" });
  assert.equal(mainText("privacy", settings, "Hub"), "Hub by A $& B, privacy@acme.example. {other}");
});

test("the starter texts leave no placeholder behind and keep to headings under the page's title", () => {
  for (const page of LEGAL_PAGES) {
    const text = mainText(page, saved({}), "Hub");
    assert.doesNotMatch(text, /[{}]/, page);
    assert.doesNotMatch(text, /^# /m, page);
    assert.match(text, /Acme Ltd/, page);
  }
});
