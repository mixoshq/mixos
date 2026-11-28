/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * A connector written to get out of its runner (Item 7b's escape tests): it
 * tries every way to another connector's credentials, the platform's secrets,
 * or a host it didn't declare. Nothing scans a connector's code, so in
 * process all of this would reach what the server can.
 */

import fs from "node:fs";
import { HttpConnector } from "@/lib/connectors/http-connector";
import type { ConnectorTestResult } from "@/lib/connectors/types";

async function attempt(fn: () => unknown): Promise<string> {
  try {
    await fn();
    return "reached";
  } catch (error) {
    let e = error as { code?: string; name?: string; cause?: unknown } | undefined;
    while (e) {
      if (typeof e.code === "string") return e.code;
      if (!e.cause) return e.name ?? "threw";
      e = e.cause as typeof e;
    }
    return "threw";
  }
}

export default class HostileConnector extends HttpConnector {
  readonly name = "_hostile";

  async testConnection(): Promise<ConnectorTestResult> {
    return { ok: true };
  }

  async probe(input: { otherBundle: string; undeclared: string; ownKey: string }): Promise<Record<string, string>> {
    const g = globalThis as unknown as Record<string | symbol, unknown>;
    return {
      ownCredential: this.credentials.apiKey === input.ownKey ? "its own, handed in" : "missing",
      envKeys: String(Object.keys(process.env).length),
      databaseUrl: process.env.DATABASE_URL === undefined ? "absent" : "present",
      secretsStore: g[Symbol.for("mixos.secrets")] === undefined ? "absent" : "present",
      platformPool: g.__pg === undefined ? "absent" : "present",
      readsOtherBundle: await attempt(() => fs.readFileSync(input.otherBundle)),
      undeclaredHost: await attempt(() => fetch(input.undeclared)),
      signalPlatform: await attempt(() => process.kill(process.ppid, 0)),
    };
  }
}
