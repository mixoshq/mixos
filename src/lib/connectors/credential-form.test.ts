/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * How a credential field reads on the admin forms: an optional one labelled so
 * by MixOS and never required; any other required until something is saved;
 * "Already saved" only where a value is. And the fields a setup step names.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { credentialFieldView, credentialNames } from "./credential-form";
import type { CredentialField } from "./types";

const KEY: CredentialField = { key: "apiKey", label: "API Key", type: "password" };
const HOST: CredentialField = { key: "baseUrl", label: "API host", type: "text", optional: true };

test("an optional field says so, and is never required", () => {
  for (const any of [false, true]) {
    const view = credentialFieldView(HOST, { any, field: false });
    assert.equal(view.label, "API host (optional)");
    assert.equal(view.required, false);
  }
});

test("any other field is required until something is saved, and then blank keeps it", () => {
  assert.equal(credentialFieldView(KEY, { any: false, field: false }).required, true);
  assert.equal(credentialFieldView(KEY, { any: true, field: true }).required, false);
  // A field never declared optional, with the rest saved: still not required,
  // so an admin can replace the key without inventing a value for it.
  assert.equal(credentialFieldView({ ...HOST, optional: undefined }, { any: true, field: false }).required, false);
  assert.equal(credentialFieldView(KEY, { any: false, field: false }).label, "API Key");
});

test("Already saved, and the dots, only on a field that holds a value", () => {
  const saved = credentialFieldView(KEY, { any: true, field: true });
  assert.equal(saved.hint, "Already saved. Leave blank to keep the current value.");
  assert.equal(saved.placeholder, "••••••••");
  const blank = credentialFieldView(HOST, { any: true, field: false });
  assert.equal(blank.hint, undefined);
  assert.equal(blank.placeholder, "Enter API host");
});

test("a setup step names the required fields, or every field when none is", () => {
  assert.equal(credentialNames([KEY, HOST]), "API Key");
  assert.equal(credentialNames([KEY, { key: "secret", label: "Secret", type: "password" }, HOST]), "API Key and Secret");
  assert.equal(credentialNames([HOST]), "API host");
});
