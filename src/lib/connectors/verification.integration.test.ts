/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * What the Verified row on a connector's Configuration tab reads, against a
 * real Postgres:
 *
 *   - a pass is kept with its detail; a failure is kept with its reason and
 *     keeps the last pass; a pass clears the failure;
 *   - saving credentials that differ from the stored ones clears both, and
 *     saving the same values again clears neither;
 *   - a new grant from Connect clears both, and a token refresh neither;
 *   - a connector with no row yet gets one from its first check, failed or not;
 *   - a stored failure that isn't the shape this writes still reads as one.
 *
 * Skipped unless MIXOS_TEST_DATABASE_URL names a server this may create and
 * drop a database on:
 *
 *   docker run -d --name verify -e POSTGRES_PASSWORD=pw -p 127.0.0.1:55432:5432 postgres:17
 *   MIXOS_TEST_DATABASE_URL=postgres://postgres:pw@127.0.0.1:55432/postgres \
 *     npx tsx --test src/lib/connectors/verification.integration.test.ts
 */

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import path from "node:path";
import postgres, { type Sql } from "postgres";
import { migratePlatform } from "../../../scripts/platform-migrations";

const REPO = path.resolve(__dirname, "../../..");
const serverUrl = process.env.MIXOS_TEST_DATABASE_URL;
const skip = serverUrl ? false : "set MIXOS_TEST_DATABASE_URL to run against a real Postgres";

const run = randomBytes(3).toString("hex");
const database = `mixos_verify_${run}`;

async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  const { log, warn, error } = console;
  console.log = console.warn = console.error = () => {};
  try {
    return await fn();
  } finally {
    Object.assign(console, { log, warn, error });
  }
}

const FAILURE = {
  category: "auth_failed",
  message: "The provider rejected the credentials.",
  adminHint: "Check the key hasn't been revoked.",
  upstreamRequestId: "req-123",
};

describe("a connector's stored verification", { skip }, () => {
  let admin: Sql;
  let sql: Sql;
  let p: typeof import("./config") & { platformSql: typeof import("@/lib/db/client").sql };
  let adminId: string;
  let n = 0;
  /** A connector name of its own for each test: no row is shared. */
  const fresh = () => `verify-${run}-${++n}`;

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
    p = { ...(await import("./config")), platformSql: (await import("@/lib/db/client")).sql };
    const [user] = await sql`
      insert into public.users (email, display_name, is_admin) values (${`admin-${run}@mixos.test`}, 'Ana', true)
      returning id
    `;
    adminId = user.id;
  });

  after(async () => {
    await p?.platformSql.end();
    await sql?.end();
    if (admin) {
      await admin.unsafe(`drop database if exists ${database} with (force)`);
      await admin.end();
    }
  });

  test("a pass is kept, a failure keeps the last pass, and a pass clears the failure", async () => {
    const name = fresh();
    await p.saveConnectorConfig(name, { apiKey: "k1" }, adminId);
    assert.equal((await p.getConnectorVerification(name)).verifiedAt, null);

    await p.recordConnectorVerified(name, "Found 3 deals.");
    const passed = await p.getConnectorVerification(name);
    assert.equal(typeof passed.verifiedAt, "number");
    assert.equal(passed.detail, "Found 3 deals.");
    assert.equal(passed.failure, null);
    assert.equal(passed.configuredBy, "Ana");

    await p.recordConnectorVerifyFailed(name, FAILURE);
    const failed = await p.getConnectorVerification(name);
    assert.equal(failed.verifiedAt, passed.verifiedAt, "the last pass stays");
    assert.equal(failed.detail, "Found 3 deals.");
    assert.equal(typeof failed.failure?.at, "number");
    assert.deepEqual(
      { ...failed.failure, at: 0 },
      { at: 0, message: FAILURE.message, adminHint: FAILURE.adminHint, upstreamRequestId: FAILURE.upstreamRequestId },
    );

    await p.recordConnectorVerified(name, null);
    const again = await p.getConnectorVerification(name);
    assert.equal(again.failure, null, "a pass clears the failure");
    assert.equal(again.detail, null);
  });

  test("saving different credentials forgets both; saving the same ones forgets neither", async () => {
    const name = fresh();
    await p.saveConnectorConfig(name, { apiKey: "k1", baseUrl: "https://a.test" }, adminId);
    await p.recordConnectorVerified(name, "ok");
    await p.recordConnectorVerifyFailed(name, FAILURE);

    // The same value again, and a blank that keeps the other.
    await p.saveConnectorConfig(name, { apiKey: "k1" }, adminId);
    const same = await p.getConnectorVerification(name);
    assert.notEqual(same.verifiedAt, null);
    assert.notEqual(same.failure, null);

    await p.saveConnectorConfig(name, { apiKey: "k2" }, adminId);
    const changed = await p.getConnectorVerification(name);
    assert.equal(changed.verifiedAt, null);
    assert.equal(changed.detail, null);
    assert.equal(changed.failure, null);
    assert.deepEqual(await p.getDecryptedConfig(name), { apiKey: "k2", baseUrl: "https://a.test" });
  });

  test("a new grant from Connect forgets both, and a token refresh neither", async () => {
    const name = fresh();
    await p.saveConnectorConfig(name, { clientId: "id", clientSecret: "secret" }, adminId);
    await p.saveConnectorTokens(name, { accessToken: "a1", refreshToken: "r1", expiresAt: Date.now() + 3_600_000 });
    await p.recordConnectorVerified(name, "Signed in as Acme");

    // What a refresh writes: the same grant, renewed, by the platform.
    await p.mutateConnectorCredentials(name, () => ({ oauth_access_token: "a2" }));
    assert.notEqual((await p.getConnectorVerification(name)).verifiedAt, null);

    await p.saveConnectorTokens(name, { accessToken: "a3", refreshToken: "r3", expiresAt: Date.now() + 3_600_000 });
    assert.equal((await p.getConnectorVerification(name)).verifiedAt, null);
  });

  test("a connector with no row gets one from its first check, failed or passed", async () => {
    const failing = fresh();
    await p.recordConnectorVerifyFailed(failing, FAILURE);
    const failed = await p.getConnectorVerification(failing);
    assert.equal(failed.failure?.message, FAILURE.message);
    assert.deepEqual(await p.getDecryptedConfig(failing), {}, "an empty credential set, not a missing row");

    const passing = fresh();
    await p.recordConnectorVerified(passing, "Answered.");
    assert.equal((await p.getConnectorVerification(passing)).detail, "Answered.");
  });

  test("a stored failure that isn't the shape this writes still reads as a failure", async () => {
    const name = fresh();
    await p.saveConnectorConfig(name, { apiKey: "k" }, adminId);
    await sql`
      update public.connector_configs
         set last_verify_failed_at = now(), last_verify_failure = '"just a string"'::jsonb
       where connector_name = ${name}
    `;
    const read = await p.getConnectorVerification(name);
    assert.equal(read.failure?.message, "The connection failed, and no reason was recorded.");
    assert.equal(read.failure?.adminHint, null);
    assert.equal(read.failure?.upstreamRequestId, null);
  });
});
