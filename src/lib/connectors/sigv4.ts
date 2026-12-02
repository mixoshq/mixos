/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { createHash, createHmac } from "node:crypto";

/**
 * AWS Signature Version 4, as pure functions: no I/O, no clock unless asked.
 *
 * WHY IT IS HERE. S3 and every S3-compatible store (Cloudflare R2, Backblaze,
 * Wasabi, MinIO) authenticate each request with an HMAC over the request
 * itself, computed with a secret key. A connector may not write its own auth
 * (connectors/AGENTS.md: "Declare policy, don't code it"), so a connector
 * declares `auth.strategy: "awsSigV4"` and `HttpConnector` signs with this,
 * once per attempt, so a retry carries a fresh date and signature.
 *
 * WHAT IT SIGNS, AND WHAT IT SENDS. The path and query are rewritten into
 * their canonical form — every segment and parameter percent-encoded per RFC
 * 3986, parameters sorted — and the request goes out in exactly that form. The
 * server then reads the same bytes it canonicalizes, which removes the
 * classic SigV4 failure of a client and server encoding a character
 * differently. Path segments are encoded once, S3's rule.
 *
 * Every header the request carries is signed, except the few a hop may add or
 * rewrite (UNSIGNED_HEADERS). For S3, `x-amz-content-sha256` is added, as S3
 * requires it on every request.
 *
 * Tested against AWS's published SigV4 test suite and the worked S3 examples
 * (./sigv4.test.ts).
 */

export const ALGORITHM = "AWS4-HMAC-SHA256";
export const UNSIGNED_PAYLOAD = "UNSIGNED-PAYLOAD";
/** SHA-256 of the empty string: the payload hash of a request with no body. */
export const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

/** The longest a presigned URL may live: 7 days, AWS's and R2's limit. */
export const MAX_PRESIGN_SECONDS = 604_800;

export interface SigV4Key {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  service: string;
}

/**
 * Headers left out of the signature: ones a hop or the HTTP stack may add or
 * rewrite on the way, and the signature itself.
 */
const UNSIGNED_HEADERS = new Set([
  "authorization",
  "user-agent",
  "content-length",
  "connection",
  "expect",
  "transfer-encoding",
  "accept-encoding",
  "x-amzn-trace-id",
]);

export function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

/** RFC 3986 percent-encoding: everything but `A–Z a–z 0–9 - . _ ~`. */
export function uriEncode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    // A stray `%` that isn't an escape is a literal percent sign.
    return segment;
  }
}

/** `/a b/c+d` → `/a%20b/c%2Bd`: each segment decoded, then encoded once. */
export function canonicalPath(pathname: string): string {
  if (pathname === "" || pathname === "/") return "/";
  return pathname
    .split("/")
    .map((segment) => uriEncode(safeDecode(segment)))
    .join("/");
}

/** Parameters encoded per RFC 3986 and sorted by name, then value. A bare `?uploads` becomes `uploads=`. */
export function canonicalQuery(search: string): string {
  const pairs: [string, string][] = [];
  for (const [name, value] of new URLSearchParams(search)) {
    pairs.push([uriEncode(name), uriEncode(value)]);
  }
  pairs.sort(([a, av], [b, bv]) => (a < b ? -1 : a > b ? 1 : av < bv ? -1 : av > bv ? 1 : 0));
  return pairs.map(([n, v]) => `${n}=${v}`).join("&");
}

/** `2015-08-30T12:36:00Z` → `20150830T123600Z` and `20150830`. */
export function timestamps(now: Date): { amzDate: string; dateStamp: string } {
  const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  return { amzDate, dateStamp: amzDate.slice(0, 8) };
}

export function signingKey(key: SigV4Key, dateStamp: string): Buffer {
  const kDate = hmac(`AWS4${key.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, key.region);
  const kService = hmac(kRegion, key.service);
  return hmac(kService, "aws4_request");
}

function credentialScope(key: SigV4Key, dateStamp: string): string {
  return `${dateStamp}/${key.region}/${key.service}/aws4_request`;
}

/** Lowercased names, trimmed values with inner runs of whitespace collapsed, sorted by name. */
function canonicalHeaders(headers: Headers, host: string): { block: string; signed: string } {
  const entries = new Map<string, string>([["host", host]]);
  headers.forEach((value, name) => {
    const lower = name.toLowerCase();
    if (UNSIGNED_HEADERS.has(lower) || lower === "host") return;
    entries.set(lower, value.trim().replace(/\s+/g, " "));
  });
  const names = [...entries.keys()].sort();
  return {
    block: names.map((n) => `${n}:${entries.get(n)}\n`).join(""),
    signed: names.join(";"),
  };
}

function stringToSign(amzDate: string, scope: string, canonicalRequest: string): string {
  return [ALGORITHM, amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
}

export interface SignInput {
  method: string;
  url: string;
  headers: Headers;
  /** Hex SHA-256 of the body, or `UNSIGNED-PAYLOAD`. */
  payloadHash: string;
  /** The signing time. Defaults to now. */
  now?: Date;
}

export interface Signed {
  /** The URL to send: path and query in canonical form. */
  url: string;
  /** The request's headers plus `x-amz-date`, `x-amz-content-sha256` (S3) and `authorization`. */
  headers: Headers;
  /** Exposed for tests and diagnostics. Never contains a secret. */
  canonicalRequest: string;
}

/** Sign a request for the `Authorization` header. */
export function signRequest(key: SigV4Key, input: SignInput): Signed {
  const now = input.now ?? new Date();
  const { amzDate, dateStamp } = timestamps(now);

  const url = new URL(input.url);
  url.pathname = canonicalPath(url.pathname);
  const query = canonicalQuery(url.search);
  url.search = query ? `?${query}` : "";

  const headers = new Headers(input.headers);
  headers.delete("authorization");
  headers.set("x-amz-date", amzDate);
  if (key.service === "s3" && !headers.has("x-amz-content-sha256")) {
    headers.set("x-amz-content-sha256", input.payloadHash);
  }

  const { block, signed } = canonicalHeaders(headers, url.host);
  const canonicalRequest = [
    input.method.toUpperCase(),
    url.pathname,
    query,
    block,
    signed,
    input.payloadHash,
  ].join("\n");

  const scope = credentialScope(key, dateStamp);
  const signature = createHmac("sha256", signingKey(key, dateStamp))
    .update(stringToSign(amzDate, scope, canonicalRequest), "utf8")
    .digest("hex");

  headers.set(
    "authorization",
    `${ALGORITHM} Credential=${key.accessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${signature}`,
  );
  return { url: url.toString(), headers, canonicalRequest };
}

export interface PresignInput {
  method: string;
  url: string;
  /** Seconds the URL stays valid: 1 to MAX_PRESIGN_SECONDS. */
  expiresIn: number;
  now?: Date;
}

/**
 * A query-signed URL anyone holding it can use until it expires: a bearer
 * capability for one method on one resource. Only `host` is signed and the
 * payload is `UNSIGNED-PAYLOAD`, as S3 and R2 expect for presigned requests.
 */
export function presignUrl(key: SigV4Key, input: PresignInput): string {
  if (!Number.isInteger(input.expiresIn) || input.expiresIn < 1 || input.expiresIn > MAX_PRESIGN_SECONDS) {
    throw new RangeError(
      `A presigned URL lives between 1 second and ${MAX_PRESIGN_SECONDS} seconds (7 days); got ${input.expiresIn}.`,
    );
  }
  const now = input.now ?? new Date();
  const { amzDate, dateStamp } = timestamps(now);
  const scope = credentialScope(key, dateStamp);

  const url = new URL(input.url);
  url.pathname = canonicalPath(url.pathname);
  url.searchParams.set("X-Amz-Algorithm", ALGORITHM);
  url.searchParams.set("X-Amz-Credential", `${key.accessKeyId}/${scope}`);
  url.searchParams.set("X-Amz-Date", amzDate);
  url.searchParams.set("X-Amz-Expires", String(input.expiresIn));
  url.searchParams.set("X-Amz-SignedHeaders", "host");
  const query = canonicalQuery(url.search);

  const canonicalRequest = [
    input.method.toUpperCase(),
    url.pathname,
    query,
    `host:${url.host}\n`,
    "host",
    UNSIGNED_PAYLOAD,
  ].join("\n");
  const signature = createHmac("sha256", signingKey(key, dateStamp))
    .update(stringToSign(amzDate, scope, canonicalRequest), "utf8")
    .digest("hex");

  url.search = `?${query}&X-Amz-Signature=${signature}`;
  return url.toString();
}
