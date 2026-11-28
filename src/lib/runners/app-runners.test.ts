/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Which apps run in runners, and how a run's calls are decided (./app-runners.ts). */

import { test } from "node:test";
import assert from "node:assert/strict";
import { registryInstalls } from "@/generated/registry-installs";
import { APP_ISOLATION_READY, appIsolation, appRunnerCall, contextInput, forceAppIsolation } from "./app-runners";
import { isolationSupport } from "./supervisor";

const scope = (data: unknown, readOnly = false) => ({ runId: "r1", subject: "notes", userId: null, readOnly, data });

test("a local app always runs in the server process: it is code you wrote", () => {
  assert.deepEqual(appIsolation("not-installed-from-a-registry"), {
    on: false,
    reason: "a local app runs in the server process: it is code you wrote",
  });
});

test("a Registry app runs in its runner only where the tier is on, and not before step 3c", () => {
  registryInstalls.push({ kind: "app", slug: "notes" } as never);
  const env = process.env as Record<string, string | undefined>;
  const before = env.NODE_ENV;
  try {
    env.NODE_ENV = "development";
    assert.equal(appIsolation("notes").on, false);
    env.NODE_ENV = "production";
    assert.equal(APP_ISOLATION_READY, false);
    if (isolationSupport().supported) {
      assert.deepEqual(appIsolation("notes"), { on: false, reason: "Registry apps run in runners once their every kind of code does" });
      forceAppIsolation(true);
      assert.deepEqual(appIsolation("notes"), { on: true });
    }
  } finally {
    forceAppIsolation(null);
    env.NODE_ENV = before;
    registryInstalls.pop();
  }
});

test("a connector call goes through the run's own facade, and only to a method it has", async () => {
  const calls: unknown[][] = [];
  const facade = { configured: true, listDeals: (...a: unknown[]) => (calls.push(a), [{ id: 1 }]) };
  const data = { connectors: { crm: facade } };
  assert.deepEqual(await appRunnerCall({ run: scope(data), op: "connector.call", args: { connector: "crm", method: "listDeals", args: [5] } }), [{ id: 1 }]);
  assert.deepEqual(calls, [[5]]);
  await assert.rejects(appRunnerCall({ run: scope(data), op: "connector.call", args: { connector: "crm", method: "request", args: [] } }), /isn't a method/);
  await assert.rejects(appRunnerCall({ run: scope(data), op: "connector.call", args: { connector: "mail", method: "send", args: [] } }), /has no connector mail/);
});

test("a request goes through the run's own egress client, and a member the context lacks is refused", async () => {
  const seen: string[] = [];
  const data = { http: { fetch: async (url: string) => (seen.push(url), new Response("ok", { status: 201, headers: { "x-a": "1" } })) } };
  const answer = (await appRunnerCall({ run: scope(data), op: "http.fetch", args: { url: "https://api.example.com/x", method: "GET", headers: [] } })) as {
    status: number;
    body: Uint8Array;
  };
  assert.equal(answer.status, 201);
  assert.equal(new TextDecoder().decode(answer.body), "ok");
  assert.deepEqual(seen, ["https://api.example.com/x"]);
  await assert.rejects(appRunnerCall({ run: scope({}), op: "http.fetch", args: { url: "https://x" } }), /declares no egress/);
  await assert.rejects(appRunnerCall({ run: scope({}), op: "notify.send", args: {} }), /doesn't send notifications/);
  await assert.rejects(appRunnerCall({ run: scope({}), op: "db.run", args: {} }), /has no database/);
});

test("a service's Response crosses whole; its data as itself", async () => {
  const data = {
    services: {
      request: async (_p: string, service: string) => (service === "file" ? new Response("bytes") : { n: 1 }),
    },
  };
  const file = (await appRunnerCall({ run: scope(data), op: "services.request", args: { provider: "docs", service: "file" } })) as { kind: string };
  assert.equal(file.kind, "response");
  assert.deepEqual(await appRunnerCall({ run: scope(data), op: "services.request", args: { provider: "docs", service: "count" } }), { kind: "data", value: { n: 1 } });
});

test("what the runner's stand-in context is built from: values and which members exist, never the members themselves", () => {
  const input = contextInput({
    user: { id: "u", email: "a@x", displayName: null, isAdmin: false, roles: ["approver"] },
    auth: "session",
    env: { KEY: "v" },
    connectors: {},
    db: {},
    http: { fetch: async () => new Response() },
  });
  assert.deepEqual(input.user?.roles, ["approver"]);
  assert.deepEqual(input.members, { db: true, http: true, notifications: false, services: false, telemetry: false });
  assert.deepEqual(input.env, { KEY: "v" });
  assert.equal(JSON.stringify(input).includes("fetch"), false);
});
