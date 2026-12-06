# Implementation

## Extend `HttpConnector`

Every connector extends `HttpConnector`. You write one method per provider
operation, for every operation on the resources the connector covers; the base
class handles authentication, timeouts, retries with backoff, `Retry-After`,
status classification, and the plain-English message a user eventually reads.

```ts
interface BaseConnector {
  readonly name: string;        // Must match connector.json name and the folder
  readonly configured: boolean; // Derived from auth.credentialKeys — rarely written by hand
  initialize(credentials: Record<string, string>): void | Promise<void>;
}
```

You must implement one extra member:

```ts
abstract testConnection(): Promise<ConnectorTestResult>;
```

## A complete connector

```ts
// connectors/my-service-3f9a2c1b/index.ts
import { z } from "zod";
import { HttpConnector } from "@/lib/connectors/http-connector";
import type { ConnectorTestResult } from "@/lib/connectors/types";

// looseObject: a field the schema doesn't name still reaches the app.
const Item = z.looseObject({ id: z.string(), name: z.string() });
type Item = z.infer<typeof Item>;

export default class MyServiceConnector extends HttpConnector {
  readonly name = "my-service-3f9a2c1b";

  async testConnection(): Promise<ConnectorTestResult> {
    const me = await this.request<{ name?: string }>("/me");
    return { ok: true, detail: me?.name ? `Authenticated as ${me.name}` : undefined };
  }

  /** `fields` narrows what the provider sends; the default is the whole record. */
  async getItem(id: string, opts: { fields?: string[] } = {}): Promise<Item | null> {
    return this.request(`/items/${encodeURIComponent(id)}`, undefined, {
      schema: Item,
      query: { fields: opts.fields?.join(",") },
    });
  }

  async listItems(): Promise<Item[]> {
    const out: Item[] = [];
    for await (const item of this.paginate<Item>("/items", { itemSchema: Item })) out.push(item);
    return out;
  }

  async createItem(data: Record<string, unknown>): Promise<Item | null> {
    return this.request("/items", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    }, { schema: Item });
  }
}
```

Note what is absent: no `fetch`, no `if (!res.ok) throw`, no `Authorization`
header, no retry loop. Adding any of them by hand means opting out of the
behaviour below.

Every public method also goes in the manifest's `telemetry` list, with the
provider operation it calls, or the build fails. For this class:

```json
"telemetry": [
  { "method": "getItem",    "operation": "GET /items/{id}", "description": "Read one item" },
  { "method": "listItems",  "operation": "GET /items",      "description": "Listed items" },
  { "method": "createItem", "operation": "POST /items",     "description": "Created an item", "mutates": true }
]
```

That list is all an app can call: the platform hands an app this connector
narrowed to it. `createItem` runs only for an app whose entry asks for
`"access": "write"`, on an install whose admin allowed changes. See
[Telemetry](telemetry.md) and
[Changing data](architecture.md#changing-data).

## `this.request()`

```ts
protected request<T>(path, init?: RequestInit, opts?: RequestOptions<T>): Promise<T | null>
```

| Option | Default | What it does |
| --- | --- | --- |
| `schema` | — | Validates the parsed body. Drift throws `unexpected_response`. |
| `responseType` | `"json"` | `"text"` returns a string; `"raw"` returns the `Response`. |
| `idempotent` | by HTTP verb | **Opt a write into retries.** See below. |
| `query` | — | Query parameters; `undefined` and `null` entries are dropped, and an array repeats its parameter (`ranges=A1&ranges=B2`). |
| `timeoutMs` / `deadlineMs` / `maxAttempts` | manifest, then defaults | Per-call overrides. |

Returns `null` for `204`, `205`, `304`, and for an empty body — those carry no
content, and calling `.json()` on them is the most common defect in hand-written
API clients.

### `this.requestBody()`

The same call, for an operation that always answers with a body: an empty one
fails as `unexpected_response` instead of returning `null`. A method mirroring
such an operation returns the provider's resource itself, so its callers have
no `null` to handle:

```ts
async getItem(id: string): Promise<Item> {
  return this.requestBody(`/items/${encodeURIComponent(id)}`, undefined, { schema: Item });
}
```

## Retries, and why your writes are not retried

Retried automatically: `rate_limited`, `timeout`, `network_error`,
`upstream_error`. Backoff is exponential with full jitter, and a `Retry-After`
is always honoured. A `Retry-After` longer than the remaining deadline **fails
fast** carrying `retryAfterMs` rather than sleeping — a serverless function must
not burn its wall clock waiting.

`GET`, `HEAD`, `OPTIONS`, `PUT`, and `DELETE` are retried. `POST` and `PATCH`
are **not**, because a silently duplicated write is worse than a visible
failure. If an operation is genuinely safe to repeat — it takes an idempotency
key, or repeating it is a no-op — opt in explicitly:

```ts
await this.request("/charges", { method: "POST", body }, { idempotent: true });
```

## Errors

Every failure below `request()` arrives as a `ConnectorError` carrying a
category. Do not catch it to add detail — it already has the right message for
both a user and an admin. Let it propagate: the app route's pipeline turns it
into the envelope a widget renders. See [Failure handling](failure-handling.md).

**Never** catch an error and re-throw with the upstream's response body. Those
bodies routinely carry account and tenant detail, which is why `request()`
deliberately never reads them.

## `testConnection()` is required

`configured` is a cheap synchronous check that the credential fields are
non-empty. It cannot tell you a key was pasted with a trailing space or points
at the wrong environment. `testConnection()` makes one real call and proves it,
and is what the **Verify** button on the Registry's Configuration tab runs.

Pick the cheapest authenticated endpoint the API has — `/me`, `/account`, a
one-item list. Let failures throw.

## Pagination

Declare the style in `connector.json`, then iterate:

```ts
for await (const item of this.paginate<Item>("/items", { itemSchema: Item })) { … }
```

Bounded by `maxPages` (default 50) so a cursor that never terminates cannot
spin forever.

`link-header` follows the response's `Link: <…>; rel="next"` until a page has
none, whatever its size. It only follows a link on the origin the walk started
on, since the next request carries this connector's credentials; a link to
anywhere else fails as `unexpected_response`.

## Presigned URLs (awsSigV4)

A connector declaring `auth.strategy: "awsSigV4"` can hand out a presigned URL:
one request, on its own API, that anyone holding the URL can make until it
expires, with no credentials.

```ts
async presignGetObject(key: string, expiresInSeconds = 3600): Promise<string> {
  return this.presignUrl(`/${this.bucket}/${encodeKey(key)}`, { method: "GET", expiresInSeconds });
}
```

- **When to use one:** for a file too large to pass through the platform (a
  runner's relay caps a response at 10 MB), or one a browser should fetch
  directly.
- **Expiry:** 1 second to 7 days.
- **Declaration:** it's a bearer capability, so declare the method in
  `telemetry` like any other. Declare it `mutates` if it presigns a write (PUT
  or DELETE).

## XML responses

APIs that answer in XML, as S3 does, are read with `parseXml()` from
`@/lib/connectors/xml`: request with `responseType: "text"`, then walk the tree
with `childElements()`, `firstChild()` and `childText()`.

- **Names:** lookups match the local name, so a namespace prefix doesn't
  matter.
- **Text:** returned exactly as written, because an object key may start or end
  with a space.
- **Refused:** any document type or entity declaration, so there's no XXE and no
  entity-expansion bomb.

## Best practices

- Keep `readonly name` identical to the folder name and the manifest's `registryId`.
- Cover every operation on each resource the connector touches, not just the
  ones the app in front of you calls. One method per operation, named as the
  provider names it. Let the app layer compose them.
- Return what the provider returns. Declare upstream shapes with
  `z.looseObject`, convert nothing lossily, and make a field list or a format an
  optional parameter that defaults to everything.
- Declare a `schema` on anything an app renders directly — it converts "the
  upstream quietly changed" into a clear error naming the field that moved.
- Within a major version, only add. See
  [Versions](architecture.md#versions).
- Never read `process.env`, never hardcode a secret, never cache between
  requests. The platform builds a fresh instance per request.
