/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * A Registry app's routes in its runner (Item 5b, step 3a), against a real
 * Postgres: the fixture app (tests/fixtures/runners/app/) bundled as
 * `npm run build` bundles it, its table made by the release step's app
 * migrations, and its routes run through the platform's route pipeline
 * (runRoute), which is what the gateway and callAppRoute call. Skipped
 * without MIXOS_TEST_DATABASE_URL, or on a Node without the network
 * permission.
 */

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import postgres, { type Sql } from "postgres";
import { migratePlatform } from "../../../scripts/platform-migrations";
import { migrateAppSchemas, type MigratedApp } from "../../../scripts/app-migrations";
import type { AppManifest, RouteContract } from "@/lib/apps/types";
import { isolationSupport } from "./supervisor";

const REPO = path.resolve(__dirname, "../../..");
const FIXTURE = path.join(REPO, "tests/fixtures/runners/app");
const serverUrl = process.env.MIXOS_TEST_DATABASE_URL;
const skip = !serverUrl
  ? "set MIXOS_TEST_DATABASE_URL to run against a real Postgres"
  : isolationSupport().supported
    ? false
    : "this Node has no network permission";
const run = randomBytes(3).toString("hex");
const database = `mixos_apprun_${run}`;
const owner = `mixos_apprun_owner_${run}`;
const password = randomBytes(12).toString("hex");
const SLUG = `rapp-${run}`;

const method = (m: string, extra: Partial<RouteContract["methods"][number]> = {}) => ({
  method: m as "GET",
  auth: ["public"] as never[],
  roles: [] as string[],
  budget: { connectorCalls: 100, ms: 30_000 },
  raw: false,
  hasInput: false,
  hasOutput: false,
  ...extra,
});

const ROUTES: RouteContract[] = [
  { path: "items", params: [], methods: [method("GET", { hasOutput: true }), method("POST", { hasInput: true, hasOutput: true })] },
  { path: "items/[id]", params: ["id"], methods: [method("GET", { hasInput: true, hasOutput: true })] },
  { path: "echo", params: [], methods: [method("GET", { hasInput: true, hasOutput: true })] },
  { path: "raw", params: [], methods: [method("GET", { raw: true })] },
  { path: "role", params: [], methods: [method("GET", { auth: ["session"] as never[], roles: ["approver"], hasOutput: true })] },
  { path: "probe", params: [], methods: [method("GET", { hasOutput: true })] },
];

async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  const { log, warn, error } = console;
  console.log = console.warn = console.error = () => {};
  try {
    return await fn();
  } finally {
    Object.assign(console, { log, warn, error });
  }
}

describe("a Registry app's routes in its runner", { skip }, () => {
  let admin: Sql;
  let pool: Sql;
  let work = "";
  let p: typeof import("./app-runners") &
    typeof import("./remote-connector") &
    typeof import("@/lib/apps/route") &
    typeof import("@/lib/apps/route-loader") &
    typeof import("@/generated/app-registry") &
    typeof import("@/generated/registry-installs") &
    typeof import("@/lib/apps/context") &
    typeof import("@/lib/mcp/tools") &
    typeof import("@/lib/hooks/hook-system") &
    typeof import("@/lib/hooks/loader") & { platformSql: Sql };
  let manifest: AppManifest;

  /** Run one of the fixture's routes through the platform's pipeline. */
  async function call(
    routePattern: string,
    url: string,
    init: RequestInit = {},
    context: Record<string, unknown> = {},
    pathParams: Record<string, string> = {},
  ): Promise<Response> {
    const load = await p.loadRouteModule(SLUG, routePattern);
    assert.equal(load.kind, "loaded");
    const m = (init.method ?? "GET").toUpperCase();
    const def = (load as { module: Record<string, unknown> }).module[m];
    return p.runRoute(def as never, new Request(`http://localhost/api/p/${SLUG}/${url}`, init), {
      context: { user: null, manifest, connectors: {}, db: {}, auth: "public", ...context } as never,
      appSlug: SLUG,
      routePattern,
      method: m,
      pathParams,
    });
  }

  before(async () => {
    admin = postgres(serverUrl!, { max: 1, onnotice: () => {} });
    const [{ superuser }] = await admin<{ superuser: boolean }[]>`select rolsuper as superuser from pg_roles where rolname = current_user`;
    await admin.unsafe(`create role ${owner} login createrole password '${password}'`);
    if (!superuser) await admin.unsafe(`grant ${owner} to current_user`);
    await admin.unsafe(`create database ${database} owner ${owner}`);
    const url = new URL(serverUrl!);
    url.username = owner;
    url.password = password;
    url.pathname = `/${database}`;
    pool = postgres(url.toString(), { max: 3, prepare: false, onnotice: () => {} });

    work = fs.mkdtempSync(path.join(os.tmpdir(), "mixos-apprun-"));
    const appsDir = path.join(work, "apps");
    fs.mkdirSync(path.join(appsDir, SLUG, "migrations"), { recursive: true });
    fs.copyFileSync(path.join(FIXTURE, "migrations", "001_t.sql"), path.join(appsDir, SLUG, "migrations", "001_t.sql"));
    const migrated: MigratedApp = { slug: SLUG, name: SLUG, description: "", icon: "box", database: true, updatedAt: [], sync: [] };
    await quietly(() => migratePlatform(pool, path.join(REPO, "supabase", "migrations")));
    await quietly(() => migrateAppSchemas(pool, { apps: [migrated], appsDir }));
    await pool`
      insert into public.users (id, email, display_name, is_admin, password_hash)
      values ('00000000-0000-4000-8000-000000000001', ${`a-${run}@mixos.test`}, 'A', false, 'HASH')
    `;

    process.env.DATABASE_URL = url.toString();
    process.env.PGSSLMODE = url.searchParams.get("sslmode") ?? "disable";
    (process.env as Record<string, string>).NODE_ENV = "production";
    delete process.env.MIXOS_ISOLATION;
    p = {
      ...(await import("./app-runners")),
      ...(await import("./remote-connector")),
      ...(await import("@/lib/apps/route")),
      ...(await import("@/lib/apps/route-loader")),
      ...(await import("@/generated/app-registry")),
      ...(await import("@/generated/registry-installs")),
      ...(await import("@/lib/apps/context")),
      ...(await import("@/lib/mcp/tools")),
      ...(await import("@/lib/hooks/hook-system")),
      ...(await import("@/lib/hooks/loader")),
      platformSql: (await import("@/lib/db/client")).sql as unknown as Sql,
    };
    const base = p.appRegistry[0];
    assert.ok(base);
    manifest = {
      ...base,
      slug: SLUG,
      name: "Runner app",
      routes: ROUTES,
      database: true,
      connectors: [],
      optionalConnectors: [],
      connectorRequirements: [],
      egress: [],
      mcp: [{ name: "find", description: "Find rows", sources: [], notCovered: [] }] as never,
    } as AppManifest;
    p.appRegistry.push(manifest);
    p.registryInstalls.push({ kind: "app", slug: SLUG } as never);
    p.forceAppIsolation(true);
    const bundles = path.join(work, "bundles");
    p.useRunnerBundleRoot(bundles);
    const { buildAppBundle } = await import("../../../scripts/build-runner-bundles");
    const files = Object.fromEntries(ROUTES.map((r) => [r.path, path.join(FIXTURE, "api", r.path, "route.ts")]));
    const handlerFiles = Object.fromEntries(
      ["jobs/tick", "sync/feed", "services/count", "services/file", "mcp/find", "search/rows"].map((k) => [k, path.join(FIXTURE, `${k}.ts`)]),
    );
    await buildAppBundle(manifest, bundles, files, handlerFiles, path.join(FIXTURE, "hooks.ts"));
    await pool`
      insert into public.apps (slug, name, is_active) values (${SLUG}, 'Runner app', true)
      on conflict (slug) do update set is_active = true
    `;
    await pool.unsafe(`insert into app_${SLUG.replace(/-/g, "_")}.t (body) values ('first'), ('second')`).catch(async () => {
      const { appSchemaName } = await import("@/lib/apps/app-identifiers");
      await pool.unsafe(`insert into ${appSchemaName(SLUG)}.t (body) values ('first'), ('second')`);
    });
  });

  after(async () => {
    p?.forceAppIsolation(null);
    await p?.stopAppRunners();
    await p?.platformSql.end();
    await pool?.end();
    if (work) fs.rmSync(work, { recursive: true, force: true });
    if (admin) {
      await admin.unsafe(`drop database if exists ${database} with (force)`);
      const { appRoleName } = await import("@/lib/apps/app-identifiers");
      await admin.unsafe(`drop role if exists ${appRoleName(SLUG)}`).catch(() => {});
      await admin.unsafe(`drop role if exists ${owner}`).catch(() => {});
      await admin.end();
    }
  });

  test("the platform loads no module of its: its routes come from their contract", async () => {
    assert.deepEqual(p.appIsolation(SLUG), { on: true });
    const load = await p.loadRouteModule(SLUG, "items");
    assert.equal(load.kind, "loaded");
    assert.deepEqual(Object.keys((load as { module: object }).module).sort(), ["GET", "POST"]);
    assert.equal((await p.loadRouteModule(SLUG, "nowhere")).kind, "missing");
  });

  test("a route reads its own table, as its own role, and its output schema strips what it doesn't declare", async () => {
    const res = await call("items", "items");
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body.items.map((i: { body: string }) => i.body), ["first", "second"]);
    assert.equal(body.extra, undefined);
  });

  test("a write goes through its schema, its table and its output", async () => {
    const res = await call("items", "items", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: "third" }) });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).body, "third");
    const bad = await call("items", "items", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: "" }) });
    assert.equal(bad.status, 400);
  });

  test("a path param and a query string are coerced by the route's own schema, in the runner", async () => {
    const one = await call("items/[id]", "items/1", {}, {}, { id: "1" });
    assert.equal(one.status, 200);
    assert.equal((await one.json()).idType, "number");
    assert.equal((await call("items/[id]", "items/99", {}, {}, { id: "99" })).status, 404);
    const echo = await (await call("echo", "echo?n=7&flag=true")).json();
    assert.equal(echo.n, 7);
    assert.equal(echo.flag, true);
    assert.equal(echo.env, 0, "the runner's process has no environment");
    assert.equal((await call("echo", "echo?n=seven")).status, 400);
  });

  test("a raw route's Response comes back, without a cookie it tried to set", async () => {
    const res = await call("raw", "raw");
    assert.equal(await res.text(), "hello");
    assert.equal(res.headers.get("x-app"), "1");
    assert.equal(res.headers.get("set-cookie"), null);
  });

  test("a hostile route reaches nothing beyond its runner: no secrets, no pool, no process of the platform's", async () => {
    const res = await call("probe", "probe");
    assert.equal(res.status, 200);
    const out = (await res.json()) as Record<string, string>;
    assert.equal(out.manifestWrite, "TypeError", "the manifest it's handed is frozen");
    assert.equal(out.functionReachesProcess, "reached", "Function reaches the runner's own process, which holds nothing");
    assert.equal(out.envKeys, "0");
    assert.equal(out.databaseUrl, "absent");
    assert.equal(out.platformPool, "absent");
    assert.equal(out.secretsStore, "absent");
    assert.equal(out.readsPlatformFiles, "ERR_ACCESS_DENIED");
    // Its pollution stays in its runner: the platform's prototypes are its own.
    assert.equal((Object.prototype as Record<string, unknown>).__mixosPolluted, undefined);
  });

  test("a role the route declares is checked by the platform, from its contract, before the runner", async () => {
    const user = (roles: string[]) => ({ id: "00000000-0000-4000-8000-000000000001", email: "a@mixos.test", displayName: "A", isAdmin: false, roles, hasRole: (w: string[]) => w.some((r) => roles.includes(r)) });
    assert.equal((await call("role", "role", {}, { user: user([]), auth: "session" })).status, 403);
    const ok = await call("role", "role", {}, { user: user(["approver"]), auth: "session" });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).who, "a@mixos.test");
  });

  test("the schema and the read-only flag are the platform's: a runner can't name another schema or write in a read-only run", async () => {
    const wire = (table: string, action: string, rows: object[] = []) => ({
      table, action, columns: action === "select" ? "*" : null, count: false, head: false, filters: [], order: [],
      limit: null, offset: null, rows, written: rows.length ? Object.keys(rows[0]!) : [], onConflict: null, ignoreDuplicates: false, cardinality: "many",
    });
    const scope = (readOnly: boolean) => ({ runId: "r", subject: SLUG, userId: null, readOnly, data: { db: {} } });
    const elsewhere = (await p.appRunnerCall({ run: scope(false), op: "db.run", args: wire("users", "select") })) as { error: { code: string } };
    assert.equal(elsewhere.error.code, "42P01", "public.users isn't reachable as `users`");
    const dotted = (await p.appRunnerCall({ run: scope(false), op: "db.run", args: wire("public.users", "select") })) as { error: { code: string } };
    assert.ok(dotted.error, "a qualified name is refused");
    const write = (await p.appRunnerCall({ run: scope(true), op: "db.run", args: wire("t", "insert", [{ body: "x" }]) })) as { error: { code: string } };
    assert.equal(write.error.code, "25006", "a read-only run can't write");
    await assert.rejects(p.appRunnerCall({ run: scope(false), op: "sql.raw", args: {} }), /may not ask for sql\.raw/);
    await assert.rejects(p.appRunnerCall({ run: { ...scope(false), data: undefined }, op: "db.run", args: {} }), /isn't inside an app's run/);
  });

  describe("its jobs, syncs, services, MCP tools and search, in its runner", () => {
    const rows = async (body: string) =>
      Number((await pool.unsafe(`select count(*)::int as n from ${(await import("@/lib/apps/app-identifiers")).appSchemaName(SLUG)}.t where body = $1`, [body]))[0]!.n);
    const system = () => quietly(() => p.buildSystemAppContext(SLUG)) as Promise<never>;

    test("a job runs in the runner, writing through its own context", async () => {
      const mod = p.remoteHandlerModule(SLUG, "jobs", "tick", 30_000);
      await (mod.default as (c: unknown) => Promise<void>)(await system());
      assert.equal(await rows("from the job"), 1);
    });

    test("a sync's pages, writes and drain each run there; dates cross as dates", async () => {
      const def = p.remoteHandlerModule(SLUG, "sync", "feed", 30_000).default as {
        fetchPage: (c: unknown, a: object) => Promise<{ items: Array<{ id: string }>; nextCursor: string | null }>;
        upsert: (c: unknown, items: unknown[]) => Promise<void>;
        onDrained: (c: unknown) => Promise<void>;
      };
      const ctx = await system();
      const first = await def.fetchPage(ctx, { from: new Date(), to: new Date(), cursor: null });
      assert.deepEqual(first, { items: [{ id: "page-one-true" }], nextCursor: "next" });
      const second = await def.fetchPage(ctx, { from: new Date(), to: new Date(), cursor: "next" });
      await def.upsert(ctx, [...first.items, ...second.items]);
      await def.onDrained(ctx);
      assert.equal(await rows("page-one-true"), 1);
      assert.equal(await rows("page-two"), 1);
      assert.equal(await rows("drained"), 1);
    });

    test("a service's data comes back as data, its file as a Response", async () => {
      const ctx = await system();
      const count = p.remoteHandlerModule(SLUG, "services", "count", 10_000).default as (c: unknown, x: unknown) => Promise<{ n: number }>;
      assert.equal((await count(ctx, { like: "page-%" })).n, 2);
      const file = p.remoteHandlerModule(SLUG, "services", "file", 10_000).default as (c: unknown, x: unknown) => Promise<Response>;
      const res = await file(ctx, {});
      assert.ok(res instanceof Response);
      assert.equal(await res.text(), "file-bytes");
    });

    test("an MCP tool runs read-only in its runner: its write is refused by the database", async () => {
      const tool = await p.loadTool(SLUG, "find");
      assert.ok(tool?.describe, "the platform describes it from its runner");
      const answer = (await tool.handler((await system()) as never, { q: "page" } as never)) as { found: string[]; writeRefused: string };
      assert.deepEqual(answer.found, ["page-one-true", "page-two"]);
      assert.equal(answer.writeRefused, "25006");
      await assert.rejects(Promise.resolve(tool.handler((await system()) as never, { q: "" } as never)), { name: "AppError", code: "INVALID_INPUT" });
    });

    test("the tools list gets an isolated tool's JSON Schema from its runner", async () => {
      const entry = await p.describeTool(manifest, { name: "find", description: "Find rows", sources: [], notCovered: [] } as never);
      const schema = entry?.inputSchema as { properties?: Record<string, unknown>; required?: string[] } | undefined;
      assert.ok(schema?.properties?.q, "q is in the schema");
      assert.deepEqual(schema?.required, ["q"]);
    });

    test("a search handler runs read-only in its runner", async () => {
      const search = p.remoteHandlerModule(SLUG, "search", "rows", 5_000).default as (c: unknown, i: unknown) => Promise<Array<{ title: string }>>;
      const results = await search(await system(), { query: "drain" });
      assert.deepEqual(results.map((r) => r.title), ["drained"]);
    });
  });

  describe("its hooks.ts, in its runner", () => {
    test("registered there, and called from the platform's hook system through stand-ins", async () => {
      const count = await p.registerRemoteHooks(
        SLUG,
        p.hooks.createRegistrar(SLUG, { entrypoint: true }) as never,
        p.appRegistrar(SLUG) as never,
      );
      assert.equal(count, 3);
      const app = p.appRegistrar(SLUG);
      assert.equal(await app.applyFilters("shout", "hello"), "HELLO!");
      await app.doAction("ping", 2);
      await app.doAction("ping", 3);
      assert.equal(await app.applyFilters("pings", 0), 5, "the runner keeps its callbacks' state between calls");
    });

    test("a route's context.hooks fires through the platform; it can't add a hook outside hooks.ts", async () => {
      const ctx = { hooks: p.appRegistrar(SLUG) };
      const shouted = await p.appRunnerCall({
        run: { runId: "r", subject: SLUG, userId: null, readOnly: false, data: ctx },
        op: "hooks.apply",
        args: { name: "shout", value: "via a route", args: [] },
      });
      assert.equal(shouted, "VIA A ROUTE!");
    });
  });
});
