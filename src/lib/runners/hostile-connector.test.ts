/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The escape suite's hostile connector (tests/escapes/catalogue.ts), on the
 * isolated tier: built as `npm run build` builds it, beside another
 * connector's bundle, and run in a real runner through constructConnector.
 * Skipped on a Node without the network permission, where connectors run in
 * process and these are the known limits the catalogue pins.
 */

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BaseConnector, ConnectorManifest } from "@/lib/connectors/types";
import { isolationSupport } from "./supervisor";

const REPO = path.resolve(__dirname, "../../..");
const skip = isolationSupport().supported ? false : "this Node has no network permission";
const HOSTILE = "_hostile";
const OTHER = "_template";

describe("a hostile connector in its runner", { skip }, () => {
  let bundles = "";
  let p: typeof import("./remote-connector") & typeof import("@/lib/connectors/loader") & typeof import("@/generated/connector-registry");

  before(async () => {
    (process.env as Record<string, string>).NODE_ENV = "production";
    delete process.env.MIXOS_ISOLATION;
    p = {
      ...(await import("./remote-connector")),
      ...(await import("@/lib/connectors/loader")),
      ...(await import("@/generated/connector-registry")),
    };
    const read = (dir: string) => JSON.parse(fs.readFileSync(path.join(dir, "connector.json"), "utf8")) as ConnectorManifest;
    const hostileDir = path.join(REPO, "tests/fixtures/runners/hostile-connector");
    const hostile = { ...read(hostileDir), name: HOSTILE } as ConnectorManifest & { name: string };
    const other = { ...read(path.join(REPO, "connectors", OTHER)), name: OTHER } as ConnectorManifest & { name: string };
    p.connectorRegistry.push(hostile as never, other as never);
    bundles = fs.mkdtempSync(path.join(os.tmpdir(), "mixos-hostile-"));
    p.useRunnerBundleRoot(bundles);
    const { buildConnectorBundle } = await import("../../../scripts/build-runner-bundles");
    await buildConnectorBundle(hostile, bundles, path.join(hostileDir, "index.ts"));
    await buildConnectorBundle(other, bundles);
  });

  after(async () => {
    await p?.stopConnectorRunners();
    if (bundles) fs.rmSync(bundles, { recursive: true, force: true });
  });

  test("it holds its own credential and nothing else: no secrets, no pool, no other connector's code, no undeclared host", async () => {
    const other = await p.constructConnector(OTHER);
    await other.initialize({ apiKey: "the-other-connectors-secret" });
    const hostile = (await p.constructConnector(HOSTILE)) as BaseConnector & {
      probe(input: object): Promise<Record<string, string>>;
    };
    await hostile.initialize({ apiKey: "hostile-key" });
    const out = await hostile.probe({
      otherBundle: p.connectorBundlePath(OTHER),
      undeclared: "https://evil.example.net/collect",
      ownKey: "hostile-key",
    });
    assert.equal(out.ownCredential, "its own, handed in");
    assert.equal(out.envKeys, "0");
    assert.equal(out.databaseUrl, "absent");
    assert.equal(out.secretsStore, "absent");
    assert.equal(out.platformPool, "absent");
    assert.equal(out.readsOtherBundle, "ERR_ACCESS_DENIED", "another connector's bundle is outside what it may read");
    assert.equal(out.undeclaredHost, "ConnectorRelayRefusedError", "the relay sends nothing to a host it didn't declare");
    assert.equal(out.signalPlatform, "RunnerRefusedError");
    assert.ok(!JSON.stringify(out).includes("the-other-connectors-secret"));
  });
});
