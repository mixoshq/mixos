/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  base32Decode,
  base32Encode,
  hotp,
  matchTotp,
  newTotpSecret,
  otpauthUri,
  totpStep,
} from "./totp";

// RFC 6238 Appendix B, SHA-1: the ASCII secret "12345678901234567890" and
// eight-digit codes.
const RFC_SECRET = Buffer.from("12345678901234567890", "ascii");
const RFC_VECTORS: [number, string][] = [
  [59, "94287082"],
  [1111111109, "07081804"],
  [1111111111, "14050471"],
  [1234567890, "89005924"],
  [2000000000, "69279037"],
  [20000000000, "65353130"],
];

test("hotp matches the RFC 6238 SHA-1 vectors", () => {
  for (const [seconds, code] of RFC_VECTORS) {
    assert.equal(hotp(RFC_SECRET, totpStep(seconds * 1000), 8), code, `at ${seconds}s`);
  }
});

test("base32 round-trips, and forgives case, spaces and padding", () => {
  const bytes = Buffer.from("12345678901234567890", "ascii");
  const encoded = base32Encode(bytes);
  assert.equal(encoded, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.deepEqual(base32Decode(encoded), bytes);
  assert.deepEqual(base32Decode("gezd gnbv gy3t qojq gezd gnbv gy3t qojq=="), bytes);
  assert.throws(() => base32Decode("not!base32"));
});

test("a new secret is 20 bytes of base32", () => {
  const secret = newTotpSecret();
  assert.match(secret, /^[A-Z2-7]{32}$/);
  assert.equal(base32Decode(secret).length, 20);
  assert.notEqual(newTotpSecret(), secret);
});

test("matchTotp accepts the current code and its neighbours, and nothing further", () => {
  const secret = base32Encode(RFC_SECRET);
  const now = 1_700_000_000_000;
  const step = totpStep(now);
  const code = (s: number) => hotp(RFC_SECRET, s);

  assert.equal(matchTotp(secret, code(step), now), step);
  assert.equal(matchTotp(secret, code(step - 1), now), step - 1);
  assert.equal(matchTotp(secret, code(step + 1), now), step + 1);
  assert.equal(matchTotp(secret, code(step - 2), now), null);
  assert.equal(matchTotp(secret, code(step + 2), now), null);
});

test("matchTotp refuses a code at or before the last accepted step", () => {
  const secret = base32Encode(RFC_SECRET);
  const now = 1_700_000_000_000;
  const step = totpStep(now);
  const code = hotp(RFC_SECRET, step);
  assert.equal(matchTotp(secret, code, now, step), null, "the same code twice");
  assert.equal(matchTotp(secret, hotp(RFC_SECRET, step - 1), now, step - 1), null);
  assert.equal(matchTotp(secret, code, now, step - 1), step);
});

test("matchTotp refuses anything that isn't six digits", () => {
  const secret = base32Encode(RFC_SECRET);
  const now = 1_700_000_000_000;
  const code = hotp(RFC_SECRET, totpStep(now));
  assert.equal(matchTotp(secret, `${code.slice(0, 3)} ${code.slice(3)}`, now), totpStep(now));
  assert.equal(matchTotp(secret, "", now), null);
  assert.equal(matchTotp(secret, "12345", now), null);
  assert.equal(matchTotp(secret, "1234567", now), null);
  assert.equal(matchTotp(secret, "abcdef", now), null);
});

test("the setup link names the issuer and the account", () => {
  const uri = otpauthUri("GEZDGNBV", "ana@example.com", "MixOS");
  assert.ok(uri.startsWith("otpauth://totp/MixOS%3Aana%40example.com?"));
  const params = new URL(uri).searchParams;
  assert.equal(params.get("secret"), "GEZDGNBV");
  assert.equal(params.get("issuer"), "MixOS");
  assert.equal(params.get("digits"), "6");
});
