# Connector auth: AWS Signature Version 4

**Status:** approved 2026-12-01 (the S3 route, with the built-in XML reader). **Built 2026-12-02.**

Verified so far:
- `sigv4.test.ts`: 19 pass. These include AWS's suite cases (`get-vanilla`, `get-vanilla-query-order-key-case`, `get-vanilla-query-unreserved`, `get-utf8`, `get-header-value-trim`, `post-header-key-sort`, `post-vanilla-query`, `post-x-www-form-urlencoded`) and AWS's S3 examples (GET Object, PUT Object, list objects, presigned GET), all matching byte for byte.
- `xml.test.ts`: 6 pass, including the DOCTYPE and entity refusals.
- Required fields: superseded by `optional` on credential fields (P5).
- `verify:connectors`: 143/143, including 8 `awsSigV4` checks. A stub recomputes each signature from the wire, with re-signed retries, a presigned link limited to its method, and a wrong secret classified `forbidden`.
- Relay: a signed binary PUT verifies after crossing `relayConnectorFetch`.
- `manifest-schemas.test.ts` covers the schema rules.
- `npm test`: 1989 pass, 0 fail, 14 skipped. Typecheck and lint are clean.

Still to do: the live checks in step 4, with a real R2 bucket.
**First consumer:** the Cloudflare R2 connector (`connectors/cloudflare-r2-58aeaf98/plans/20261201_2039-cloudflare-r2-connector.md`), and through it image storage for the Parties app.

## Context

Cloudflare R2, AWS S3, Backblaze B2, Wasabi, DigitalOcean Spaces and MinIO all speak the S3 API. The S3 API authenticates every request with **AWS Signature Version 4 (SigV4)**: an HMAC over the method, path, query, chosen headers and a hash of the body, computed per request with a secret key.

A connector can declare only `none`, `apiKey`, `basic`, `oauth2_client_credentials` and `oauth2_authorization_code` (`scripts/manifest-schemas.ts`). The connector rules forbid writing auth into a connector ("Declare policy, don't code it"; "Do not hand-roll … an `Authorization` header"). So no S3-compatible connector can be built today without breaking those rules.

Cloudflare's REST API, which takes a plain token, does offer four R2 object endpoints: list, get, upload and delete. It was considered and rejected for R2:
- Its object writes need the account-wide `Workers R2 Storage Write` permission. Bucket-scoped object tokens work only with the S3 API.
- Upload doesn't document setting `Content-Type`, which images need.
- Cloudflare recommends the S3 API "for most workloads".

## Decisions (proposed)

- **P1: a declared `awsSigV4` strategy.** In `connector.json`:

  ```jsonc
  "auth": {
    "strategy": "awsSigV4",
    "credentialKeys": ["accessKeyId", "secretAccessKey"],
    "service": "s3",
    "region": "auto",
    "scopesUrl": "https://…"
  }
  ```

  - **Schema rules:** exactly two `credentialKeys`, the access key id and then the secret; `service` is required; `region` is required unless the connector has a `region` credential field.
  - **Region override:** a `region` credential wins over the manifest's `region`, as a `baseUrl` credential wins over `http.baseUrl`. That lets an AWS connector take the region from the admin, while R2 fixes it at `auto`.
  - **Schema version:** connector schema v1 is changed in place, as `auth.scopes[].includes` was. A connector using `awsSigV4` needs a MixOS that knows it, which mixos.org records per release.
- **P2: signing in `HttpConnector`, per attempt.**
  - **Where:** after `buildHeaders()`, inside each attempt, so every retry gets a fresh `x-amz-date` and signature.
  - **What's signed:** `host`, `x-amz-date`, `x-amz-content-sha256`, plus `content-type`, `content-md5` and every `x-amz-*` header the request carries.
  - **Body hash:** the payload hash is the SHA-256 of the body. Connectors already send strings or bytes, and a stream is refused.
  - **Canonical form:** the canonical URI is the path exactly as sent, with no double encoding (S3's rule). The canonical query is sorted and RFC 3986 encoded.
  - **Crypto:** `node:crypto` HMAC-SHA256, in the base layer only. The secret never reaches a connector method, as with every other strategy.
  - Pure functions live in a new `src/lib/connectors/sigv4.ts`.
- **P3: `presignUrl()` for SigV4 connectors.** A protected `HttpConnector` helper that returns a query-signed URL:
  - **Parameters:** `X-Amz-Algorithm`, `X-Amz-Credential`, `X-Amz-Date`, `X-Amz-Expires` (1 second to 7 days), `X-Amz-SignedHeaders=host` and `UNSIGNED-PAYLOAD`.
  - **Why:** large or private files can then be read without passing through MixOS, since a runner's relay caps a response at 10 MB.
  - **Rules:** the URL is a time-limited bearer capability, so a public method returning one is declared in `telemetry` like any other. One that grants writes, such as a presigned PUT, is declared `mutates`.
- **P4: a small XML reader, `src/lib/connectors/xml.ts`.** S3 answers lists, multi-deletes, copies and multipart steps in XML.
  - **What it reads:** elements, text and attributes, with the five predefined entities and numeric character references. Helpers find children and text.
  - **What it refuses:** any `<!DOCTYPE` or `<!ENTITY`, so there's no XML-entity attack (XXE) or entity-expansion bomb.
  - **Size:** bounded by the response cap.
  - **Why not a package:** no new dependency. The alternative would be `fast-xml-parser`, which AWS's own SDK uses; see the open decision.
- **P5: fields that aren't keys.** R2's endpoint carries the account id, and a bucket name is needed to verify the connection. Neither is an auth key.
  - **Built first as** `required: true` on a credential field, counted by the form and by readiness. **Superseded** before this reached `main` by `"optional": true` ([`20261201_2332-optional-credential-fields.md`](20261201_2332-optional-credential-fields.md)), the opposite flag: a field without it is required on the first save, in both forms, so R2's endpoint and bucket need no flag at all.
  - **Readiness** counts only the two keys, as for every connector: counting every unflagged field would break connectors that never declared `optional`. Verify connection is what proves the endpoint and bucket.
  - **A `region` field** can't be optional while `auth.region` is unset, since it is what every request is signed for. The build refuses it.
- **P6: error handling unchanged.** Classification stays by status, and error bodies are still never read.
  - S3's 403s (`AccessDenied`, `SignatureDoesNotMatch`, `RequestTimeTooSkewed`) all arrive as `forbidden`, which the Registry already explains as a permissions problem.
  - A 404 `NoSuchKey` or `NoSuchBucket` is `not_found`.

## Structure

| File | Change |
|---|---|
| `src/lib/connectors/types.ts` | `ConnectorAuthPolicy`: the `awsSigV4` strategy, `service` and `region` |
| `scripts/manifest-schemas.ts` | the enum value and its cross-field rules; a `region` field can't be optional without `auth.region` |
| `src/lib/connectors/sigv4.ts` (new) | canonical request, string to sign, signing key, header signing, presigning: pure, no I/O |
| `src/lib/connectors/sigv4.test.ts` (new) | AWS's published SigV4 test-suite vectors (`get-vanilla`, `get-vanilla-query-order-key`, `post-x-www-form-urlencoded`, …) and AWS's S3 worked examples (GET Object, PUT Object, presigned GET) |
| `src/lib/connectors/http-connector.ts` | sign in `attempt()` for `awsSigV4`; `presignUrl()`; region resolution |
| `src/lib/connectors/xml.ts` + test (new) | the reader, tested on real S3 responses (ListBucketResult, DeleteResult, InitiateMultipartUploadResult, CompleteMultipartUploadResult, CopyObjectResult) and DOCTYPE refusal |
| `scripts/verify-connectors.ts` | an `awsSigV4` case against the stub upstream: the stub recomputes the signature with the shared secret; a retried request is re-signed; a bad secret is classified `forbidden` |
| `src/lib/runners/*.test.ts` | a signed request survives the relay byte for byte. The relay already forwards header pairs and body bytes unchanged, so no code change is expected |
| `docs/connectors/architecture.md`, `implementation.md`, `connectors/AGENTS.md` | the strategy, `presignUrl()`, the XML reader, fields that aren't keys |
| `docs/schemas/` | regenerated with `npm run schemas` |

Existing connectors are unaffected: every change is additive.

## Verification

1. `npx tsx --test src/lib/connectors/sigv4.test.ts src/lib/connectors/xml.test.ts`: the AWS vectors produce AWS's published signatures byte for byte.
2. `npm run verify:connectors`, `npm run typecheck`, `npm test` and `npm run lint`.
3. `npx tsx scripts/generate-project-registry.ts` accepts a connector declaring `awsSigV4` and rejects malformed ones (one key, no `service`, no region).
4. Live, through the R2 connector:
   - **Locally** (connectors in-process): **Verify connection**, then put, head, get, list and delete against a real bucket, and one presigned GET opened with plain `curl`.
   - **Isolated** (`MIXOS_ISOLATION` on, the Docker image's default): repeat the put and get to prove the relay keeps signatures intact.

## Decided

- **XML (2026-12-01): the small built-in reader** (P4), not `fast-xml-parser`, so there's no new third-party dependency in every runner bundle.
