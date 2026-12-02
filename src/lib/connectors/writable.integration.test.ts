/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Writes, against a real database, with no install-wide read-only switch: an
 * app whose entry asks for "write" writes in a real app context, one that
 * only reads never does, and the activation gate holds neither.
 *
 * Skipped unless MIXOS_TEST_DATABASE_URL names a server this may create and
 * drop a database on. The database's name ends in this run's own suffix, and
 * it is dropped when the run finishes:
 *
 *   docker run -d --name writable -e POSTGRES_PASSWORD=pw -p 127.0.0.1:55432:5432 postgres:17
 *   MIXOS_TEST_DATABASE_URL=postgres://postgres:pw@127.0.0.1:55432/postgres \
 *     npx tsx --test src/lib/connectors/writable.integration.test.ts
 *
 * The connector is the API-key template under connectors/, registered for
 * this run only, and the apps declaring it exist only in this process's
 * registry. Upstream calls go to a stubbed fetch, so nothing leaves the machine.
 */

import { after, afterEach, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import postgres, { type Sql } from "postgres";
import { migratePlatform } from "../../../scripts/platform-migrations";
import type { AppManifest } from "@/lib/apps/types";
import type { BaseConnector, ConnectorManifest } from "./types";

const REPO = path.resolve(__dirname, "../../..");
const serverUrl = process.env.MIXOS_TEST_DATABASE_URL;
const skip = serverUrl ? false : "set MIXOS_TEST_DATABASE_URL to run against a real Postgres";

const run = randomBytes(3).toString("hex");
const database = `mixos_writable_${run}`;

/** API key; `listItems` reads and `createItem` changes data. */
const KEYED = "_template";
const WRITER = `writer-${run}`;
const READER = `reader-${run}`;

async function loadPlatform() {
  return {
    ...(await import("@/generated/connector-registry")),
    ...(await import("@/generated/connector-loaders")),
    ...(await import("@/generated/app-registry")),
    ...(await import("./writable")),
    ...(await import("./write-policy")),
    ...(await import("./config")),
    ...(await import("@/lib/apps/context")),
    ...(await import("@/lib/apps/connector-reach")),
    ...(await import("@/lib/apps/connector-gates")),
    platformSql: (await import("@/lib/db/client")).sql,
  };
}

/** Silence the logs a refusal writes on purpose, for the length of `fn`. */
async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  const { log, warn, error } = console;
  console.log = console.warn = console.error = () => {};
  try {
    return await fn();
  } finally {
    Object.assign(console, { log, warn, error });
  }
}

/** Its registry entry, named after its folder as the generator names it. */
const manifestOf = (name: string): ConnectorManifest => ({
  ...(JSON.parse(fs.readFileSync(path.join(REPO, "connectors", name, "connector.json"), "utf8")) as ConnectorManifest),
  name,
});

/** The connector's methods, as an app would cast them. */
type Keyed = BaseConnector & {
  listItems(): Promise<unknown[]>;
  createItem(data: Record<string, unknown>): Promise<unknown>;
  request(path: string, init?: RequestInit): Promise<unknown>;
};

const realFetch = globalThis.fetch;
/** Every upstream request made, as "METHOD url". */
let sent: string[] = [];

/** A list for a GET, the created item for a POST. */
function upstream() {
  sent = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? "GET";
    sent.push(`${method} ${url}`);
    return method === "POST"
      ? Response.json({ id: "2", name: "new" })
      : Response.json({ data: [{ id: "1", name: "old" }], meta: {} });
  }) as typeof fetch;
}

describe("Writes", { skip }, () => {
  let admin: Sql;
  let sql: Sql;
  let p: Awaited<ReturnType<typeof loadPlatform>>;

  const connectorsOf = async (slug: string) =>
    (await quietly(() => p.buildSystemAppContext(slug))).connectors[KEYED] as Keyed;

  before(async () => {
    admin = postgres(serverUrl!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`create database ${database}`);
    const u = new URL(serverUrl!);
    u.pathname = `/${database}`;
    sql = postgres(u.toString(), { max: 1, onnotice: () => {} });
    await quietly(() => migratePlatform(sql, path.join(REPO, "supabase", "migrations")));

    process.env.DATABASE_URL = u.toString();
    process.env.PGSSLMODE = u.searchParams.get("sslmode") ?? "disable";
    process.env.CONNECTOR_ENCRYPTION_KEY = randomBytes(32).toString("hex");
    process.env.NEXTAUTH_URL = "https://mixos.test";
    p = await loadPlatform();

    p.connectorRegistry.push(manifestOf(KEYED));
    // A template isn't registered, so the generator gives it no loader either:
    // filed here as its registry entry is, under the same key.
    p.connectorLoaders[`${KEYED}/index`] = () => import("@connectors/_template/index");
    const base = p.appRegistry[0];
    assert.ok(base, "the registry needs one app to copy a manifest shape from");
    const app = (slug: string, name: string, access: "read" | "write"): AppManifest =>
      ({
        ...base,
        slug,
        name,
        connectors: [KEYED],
        optionalConnectors: [],
        connectorRequirements: [{ name: KEYED, optional: false, access, version: "1.0.0" }],
        env: [],
        egress: [],
        database: false,
        notifications: false,
        consumes: [],
        telemetry: [],
      }) as AppManifest;
    p.appRegistry.push(app(WRITER, "Writer", "write"), app(READER, "Reader", "read"));

    const [user] = await sql`
      insert into public.users (email, display_name, is_admin)
      values (${`admin-${run}@mixos.test`}, 'Admin', true)
      returning id, email
    `;
    await p.saveConnectorConfig(KEYED, { apiKey: "key-1" }, user.id);
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  after(async () => {
    await p?.platformSql.end();
    await sql?.end();
    if (admin) {
      await admin.unsafe(`drop database if exists ${database} with (force)`);
      await admin.end();
    }
  });

  test("the app asking is what lets it write; an app that only reads never writes", async () => {
    upstream();
    const writer = await connectorsOf(WRITER);
    assert.deepEqual(await writer.listItems(), [{ id: "1", name: "old" }]);
    assert.deepEqual(await writer.createItem({ name: "new" }), { id: "2", name: "new" });
    assert.deepEqual(sent, ["GET https://api.example.com/items?limit=100", "POST https://api.example.com/items"]);

    // Not asked: the reader never writes, and neither reaches around.
    sent = [];
    const reader = await connectorsOf(READER);
    assert.throws(() => reader.createItem({ name: "new" }), p.ConnectorUseError);
    assert.throws(() => reader.request("/items", { method: "DELETE" }), p.ConnectorUseError);
    assert.throws(() => writer.request("/items", { method: "DELETE" }), p.ConnectorUseError);
    assert.deepEqual(sent, []);
  });

  test("the activation gate holds neither an app that writes nor one that reads", async () => {
    assert.deepEqual(await p.getMissingTenantConfigConnectors(WRITER), []);
    assert.deepEqual(await p.getMissingTenantConfigConnectors(READER), []);
  });
});
