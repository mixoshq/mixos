/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_SHA256,
  canonicalPath,
  canonicalQuery,
  presignUrl,
  sha256Hex,
  signRequest,
  type SigV4Key,
} from "./sigv4";

const signatureOf = (authorization: string | null) => authorization?.split("Signature=")[1];
const signedHeadersOf = (authorization: string | null) =>
  /SignedHeaders=([^,]+)/.exec(authorization ?? "")?.[1];

// ── AWS's SigV4 test suite ──────────────────────────────────────────────────
// The cases and their expected Authorization headers as AWS publishes them
// (aws-sdk-ruby gems/aws-sigv4/spec/suite/<case>/<case>.req and .authz).

const SUITE_KEY: SigV4Key = {
  accessKeyId: "AKIDEXAMPLE",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
  region: "us-east-1",
  service: "service",
};
const SUITE_TIME = new Date("2015-08-30T12:36:00Z");

const suite: {
  name: string;
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
  signedHeaders: string;
  signature: string;
}[] = [
  {
    name: "get-vanilla",
    method: "GET",
    path: "/",
    signedHeaders: "host;x-amz-date",
    signature: "5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
  },
  {
    name: "get-vanilla-query-order-key-case",
    method: "GET",
    path: "/?Param2=value2&Param1=value1",
    signedHeaders: "host;x-amz-date",
    signature: "b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500",
  },
  {
    name: "get-vanilla-query-unreserved",
    method: "GET",
    path:
      "/?-._~0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz=-._~0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz",
    signedHeaders: "host;x-amz-date",
    signature: "9c3e54bfcdf0b19771a7f523ee5669cdf59bc7cc0884027167c21bb143a40197",
  },
  {
    name: "get-utf8",
    method: "GET",
    path: "/ሴ",
    signedHeaders: "host;x-amz-date",
    signature: "8318018e0b0f223aa2bbf98705b62bb787dc9c0e678f255a891fd03141be5d85",
  },
  {
    name: "get-header-value-trim",
    method: "GET",
    path: "/",
    headers: { "My-Header1": " value1", "My-Header2": ' "a   b   c"' },
    signedHeaders: "host;my-header1;my-header2;x-amz-date",
    signature: "acc3ed3afb60bb290fc8d2dd0098b9911fcaa05412b367055dee359757a9c736",
  },
  {
    name: "post-header-key-sort",
    method: "POST",
    path: "/",
    headers: { "My-Header1": "value1" },
    signedHeaders: "host;my-header1;x-amz-date",
    signature: "c5410059b04c1ee005303aed430f6e6645f61f4dc9e1461ec8f8916fdf18852c",
  },
  {
    name: "post-vanilla-query",
    method: "POST",
    path: "/?Param1=value1",
    signedHeaders: "host;x-amz-date",
    signature: "28038455d6de14eafc1f9222cf5aa6f1a96197d7deb8263271d420d138af7f11",
  },
  {
    name: "post-x-www-form-urlencoded",
    method: "POST",
    path: "/",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "Param1=value1",
    signedHeaders: "content-type;host;x-amz-date",
    signature: "ff11897932ad3f4e8b18135d722051e5ac45fc38421b1da7b9d196a0fe09473a",
  },
];

for (const c of suite) {
  test(`AWS SigV4 suite: ${c.name}`, () => {
    const signed = signRequest(SUITE_KEY, {
      method: c.method,
      url: `https://example.amazonaws.com${c.path}`,
      headers: new Headers(c.headers ?? {}),
      payloadHash: c.body ? sha256Hex(c.body) : EMPTY_SHA256,
      now: SUITE_TIME,
    });
    const authorization = signed.headers.get("authorization");
    assert.equal(signedHeadersOf(authorization), c.signedHeaders);
    assert.equal(signatureOf(authorization), c.signature);
    assert.ok(
      authorization?.startsWith("AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, "),
    );
  });
}

// ── AWS's worked S3 examples ────────────────────────────────────────────────
// "Signature Calculations for the Authorization Header: Transferring Payload in
// a Single Chunk", and "Authenticating Requests: Using Query Parameters".
// Their signatures are AWS's published answers for its example key, not
// secrets: `ggignore` on a line tells GitGuardian's scan so.

const S3_KEY: SigV4Key = {
  accessKeyId: "AKIAIOSFODNN7EXAMPLE",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
  region: "us-east-1",
  service: "s3",
};
const S3_TIME = new Date("2013-05-24T00:00:00Z");

test("S3 example: GET Object with a range", () => {
  const signed = signRequest(S3_KEY, {
    method: "GET",
    url: "https://examplebucket.s3.amazonaws.com/test.txt",
    headers: new Headers({ Range: "bytes=0-9" }),
    payloadHash: EMPTY_SHA256,
    now: S3_TIME,
  });
  const authorization = signed.headers.get("authorization");
  assert.equal(signedHeadersOf(authorization), "host;range;x-amz-content-sha256;x-amz-date");
  assert.equal(signatureOf(authorization), "f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"); // ggignore
  // S3 requires the payload hash as a header, and the signer adds it.
  assert.equal(signed.headers.get("x-amz-content-sha256"), EMPTY_SHA256);
});

test("S3 example: PUT Object, with a $ in the key", () => {
  const body = "Welcome to Amazon S3.";
  const signed = signRequest(S3_KEY, {
    method: "PUT",
    url: "https://examplebucket.s3.amazonaws.com/test$file.text",
    headers: new Headers({
      Date: "Fri, 24 May 2013 00:00:00 GMT",
      "x-amz-storage-class": "REDUCED_REDUNDANCY",
    }),
    payloadHash: sha256Hex(body),
    now: S3_TIME,
  });
  assert.equal(new URL(signed.url).pathname, "/test%24file.text");
  assert.equal(
    signatureOf(signed.headers.get("authorization")),
    "98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd", // ggignore
  );
});

test("S3 example: GET Bucket (list objects) with a query", () => {
  const signed = signRequest(S3_KEY, {
    method: "GET",
    url: "https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J",
    headers: new Headers(),
    payloadHash: EMPTY_SHA256,
    now: S3_TIME,
  });
  // The query goes out sorted, as it was signed.
  assert.equal(new URL(signed.url).search, "?max-keys=2&prefix=J");
  assert.equal(
    signatureOf(signed.headers.get("authorization")),
    "34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7", // ggignore
  );
});

test("S3 example: presigned GET for 24 hours", () => {
  const url = presignUrl(S3_KEY, {
    method: "GET",
    url: "https://examplebucket.s3.amazonaws.com/test.txt",
    expiresIn: 86_400,
    now: S3_TIME,
  });
  assert.equal(
    url,
    "https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256" +
      "&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request" +
      "&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host" +
      "&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404",
  );
});

// ── Encoding, and the shape of what goes out ────────────────────────────────

test("a path is encoded once per segment, whatever encoding it arrived in", () => {
  assert.equal(canonicalPath("/a b/c+d/e~f"), "/a%20b/c%2Bd/e~f");
  assert.equal(canonicalPath("/a%20b/c%2Bd"), "/a%20b/c%2Bd");
  assert.equal(canonicalPath("/caf%C3%A9/x!y"), "/caf%C3%A9/x%21y");
  // An encoded slash inside a key stays inside the segment.
  assert.equal(canonicalPath("/bucket/a%2Fb"), "/bucket/a%2Fb");
  assert.equal(canonicalPath(""), "/");
});

test("a query is encoded per RFC 3986 and sorted; a bare flag gets an empty value", () => {
  assert.equal(canonicalQuery("?uploads"), "uploads=");
  assert.equal(canonicalQuery("?prefix=a%2Fb+c&continuation-token=x%3Dy"), "continuation-token=x%3Dy&prefix=a%2Fb%20c");
  assert.equal(canonicalQuery("?b=2&a=2&a=1"), "a=1&a=2&b=2");
  assert.equal(canonicalQuery(""), "");
});

test("the request goes out in the form it was signed in", () => {
  const signed = signRequest(S3_KEY, {
    method: "POST",
    url: "https://acct.r2.cloudflarestorage.com/bucket/photo (1).jpg?uploads",
    headers: new Headers(),
    payloadHash: EMPTY_SHA256,
    now: S3_TIME,
  });
  const url = new URL(signed.url);
  assert.equal(url.pathname, "/bucket/photo%20%281%29.jpg");
  assert.equal(url.search, "?uploads=");
  assert.ok(signed.canonicalRequest.startsWith("POST\n/bucket/photo%20%281%29.jpg\nuploads=\n"));
  assert.ok(!signed.canonicalRequest.includes(S3_KEY.secretAccessKey));
});

test("headers a hop may rewrite are not signed", () => {
  const signed = signRequest(S3_KEY, {
    method: "GET",
    url: "https://acct.r2.cloudflarestorage.com/bucket/key",
    headers: new Headers({ "User-Agent": "x", "Content-Length": "0", Accept: "application/json" }),
    payloadHash: EMPTY_SHA256,
    now: S3_TIME,
  });
  assert.equal(
    signedHeadersOf(signed.headers.get("authorization")),
    "accept;host;x-amz-content-sha256;x-amz-date",
  );
});

test("a caller's UNSIGNED-PAYLOAD is kept, not replaced by a hash", () => {
  const signed = signRequest(S3_KEY, {
    method: "PUT",
    url: "https://acct.r2.cloudflarestorage.com/bucket/key",
    headers: new Headers({ "x-amz-content-sha256": "UNSIGNED-PAYLOAD" }),
    payloadHash: "UNSIGNED-PAYLOAD",
    now: S3_TIME,
  });
  assert.equal(signed.headers.get("x-amz-content-sha256"), "UNSIGNED-PAYLOAD");
  assert.ok(signed.canonicalRequest.endsWith("\nUNSIGNED-PAYLOAD"));
});

test("a later attempt is signed afresh", () => {
  const sign = (now: Date) =>
    signRequest(S3_KEY, {
      method: "GET",
      url: "https://acct.r2.cloudflarestorage.com/bucket/key",
      headers: new Headers(),
      payloadHash: EMPTY_SHA256,
      now,
    }).headers;
  const first = sign(new Date("2026-12-01T10:00:00Z"));
  const retry = sign(new Date("2026-12-01T10:00:02Z"));
  assert.notEqual(first.get("x-amz-date"), retry.get("x-amz-date"));
  assert.notEqual(signatureOf(first.get("authorization")), signatureOf(retry.get("authorization")));
});

test("a presigned URL lives between 1 second and 7 days", () => {
  const base = { method: "GET", url: "https://acct.r2.cloudflarestorage.com/b/k" };
  assert.throws(() => presignUrl(S3_KEY, { ...base, expiresIn: 0 }), RangeError);
  assert.throws(() => presignUrl(S3_KEY, { ...base, expiresIn: 604_801 }), RangeError);
  assert.throws(() => presignUrl(S3_KEY, { ...base, expiresIn: 1.5 }), RangeError);
  assert.match(presignUrl(S3_KEY, { ...base, expiresIn: 604_800 }), /X-Amz-Expires=604800/);
});
