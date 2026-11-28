/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * A known limit, pinned (tests/escapes/catalogue.ts, connector-undeclared-host):
 * where connectors run in the server process (Vercel, a development server,
 * MIXOS_ISOLATION=off), nothing checks where a connector's own code sends a
 * request. Where they run isolated, the relay refuses it
 * (src/lib/runners/hostile-connector.test.ts). The day this test fails, the
 * limit has changed, and the threat model with it.
 */

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { HttpConnector } from "@/lib/connectors/http-connector";
import type { ConnectorTestResult } from "@/lib/connectors/types";

class Loose extends HttpConnector {
  readonly name = "_loose";
  async testConnection(): Promise<ConnectorTestResult> {
    return { ok: true };
  }
  async reach(url: string): Promise<number> {
    return (await fetch(url)).status;
  }
}

let server: http.Server;
let url = "";

before(async () => {
  server = http.createServer((_req, res) => res.end("reached"));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});

after(() => server?.close());

test("in process, a connector's own code reaches any host", async () => {
  assert.equal(await new Loose().reach(url), 200);
});
