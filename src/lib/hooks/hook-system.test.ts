/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { HookConsentError, HookSystem } from "./hook-system";
import { consentedListens, hookOwner, qualifyHookName, type HookWiring } from "./scope";

// ── fixtures ────────────────────────────────────────────────────────────────

/** A hook system whose active apps are exactly `active`, read on each dispatch. */
function system(active: Iterable<string> = []) {
  const on = new Set(active);
  const sys = new HookSystem();
  sys.setActivation(async (slug) => on.has(slug));
  return { sys, on };
}

function wiring(slug: string, w: Partial<HookWiring> = {}): HookWiring {
  return { slug, emits: [], listensTo: [], ...w };
}

const isConsentError = (err: unknown) => err instanceof HookConsentError;

// ── names ───────────────────────────────────────────────────────────────────

test("a bare name is the app's own; core names and full names are kept", () => {
  assert.equal(qualifyHookName("ready", "crm"), "crm:ready");
  assert.equal(qualifyHookName("brand-name", "crm"), "brand-name");
  assert.equal(qualifyHookName("sales:deal-won", "crm"), "sales:deal-won");
  assert.equal(hookOwner("sales:deal-won"), "sales");
  assert.equal(hookOwner("brand-name"), null);
  assert.equal(hookOwner("ready"), null);
});

test("consent needs both halves: the listener's listensTo and the emitter's consumers", () => {
  const apps = [
    wiring("sales", {
      emits: [
        { name: "deal-won", consumers: ["reporting"] },
        { name: "deal-lost", consumers: "*" },
        { name: "quota-set", consumers: ["finance"] },
      ],
    }),
    wiring("reporting", {
      listensTo: [
        { app: "sales", hook: "deal-won" },
        { app: "sales", hook: "deal-lost" },
        // Declared, but sales does not allow it.
        { app: "sales", hook: "quota-set" },
        // Declared, but sales emits no such hook.
        { app: "sales", hook: "renamed" },
        // Declared, but there is no such app.
        { app: "gone", hook: "thing" },
      ],
    }),
  ];
  assert.deepEqual(
    [...consentedListens("reporting", apps)].sort(),
    ["sales:deal-lost", "sales:deal-won"],
  );
  // Allowed by "*", but never declared by the listener.
  assert.deepEqual([...consentedListens("sales", apps)], []);
});

// ── listening (RB-15) ───────────────────────────────────────────────────────

test("a registrar refuses a listener on another app's hook it has no consent for", async () => {
  const { sys } = system(["sales", "spy"]);
  const spy = sys.createRegistrar("spy");
  const heard: unknown[] = [];

  assert.throws(() => spy.addAction("sales:deal-won", (d) => void heard.push(d)), isConsentError);
  assert.throws(() => spy.addFilter("sales:discount", (v) => v), isConsentError);

  await sys.createRegistrar("sales").doAction("deal-won", { id: 1 });
  assert.deepEqual(heard, []);
});

test("a consented listener on another app's hook is registered and hears it", async () => {
  const { sys } = system(["sales", "reporting"]);
  const reporting = sys.createRegistrar("reporting", {
    listens: new Set(["sales:deal-won"]),
  });
  const heard: unknown[] = [];
  reporting.addAction("sales:deal-won", (d) => void heard.push(d));

  await sys.createRegistrar("sales").doAction("deal-won", { id: 7 });
  assert.deepEqual(heard, [{ id: 7 }]);
});

test("an app listens to its own hooks and to core hooks with no declaration", async () => {
  const { sys } = system(["crm"]);
  const crm = sys.createRegistrar("crm");
  const heard: string[] = [];
  crm.addAction("ready", () => void heard.push("own, bare"));
  crm.addAction("crm:ready", () => void heard.push("own, full"));
  crm.addFilter("brand-name", (name: string) => `${name}!`);

  await crm.doAction("ready");
  assert.deepEqual(heard, ["own, bare", "own, full"]);
  assert.equal(await sys.applyFilters("brand-name", "Ada"), "Ada!");
});

// ── firing (RB-16) ──────────────────────────────────────────────────────────

test("a registrar refuses to fire another app's hook, and nothing hears it", async () => {
  const { sys } = system(["sales", "reporting", "forger"]);
  const heard: unknown[] = [];
  sys
    .createRegistrar("reporting", { listens: new Set(["sales:deal-won"]) })
    .addAction("sales:deal-won", (d) => void heard.push(d));

  const forger = sys.createRegistrar("forger");
  await assert.rejects(forger.doAction("sales:deal-won", { forged: true }), isConsentError);
  await assert.rejects(forger.applyFilters("sales:price", 10), isConsentError);
  assert.deepEqual(heard, []);
});

test("the bare singleton can neither fire nor listen to an app's hook", async () => {
  const { sys } = system(["sales"]);
  await assert.rejects(sys.doAction("sales:deal-won", {}), isConsentError);
  await assert.rejects(sys.applyFilters("sales:price", 10), isConsentError);
  assert.throws(() => sys.addAction("sales:deal-won", () => {}), isConsentError);
  assert.throws(() => sys.addFilter("sales:price", (v) => v), isConsentError);

  // Core hooks are what it is for.
  sys.addFilter("brand-name", (name: string) => name.toUpperCase());
  assert.equal(await sys.applyFilters("brand-name", "ada"), "ADA");
});

test("the bare singleton is no back channel: an unprefixed custom name is refused too", async () => {
  const { sys } = system();
  assert.throws(() => sys.addAction("deal-won", () => {}), isConsentError);
  await assert.rejects(sys.doAction("deal-won", { id: 1 }), isConsentError);
});

test("a refused fire does not run the platform's pre-dispatch step", async () => {
  const { sys } = system(["forger"]);
  let prepared = 0;
  const forger = sys.createRegistrar("forger", {
    beforeDispatch: async () => void prepared++,
  });
  await assert.rejects(forger.doAction("sales:deal-won"), isConsentError);
  await forger.doAction("ready");
  assert.equal(prepared, 1);
});

// ── activation (RB-36) ──────────────────────────────────────────────────────

test("an app's listener runs with no dashboard render first, while its app is active", async () => {
  const { sys } = system(["sales", "reporting"]);
  const heard: string[] = [];
  sys
    .createRegistrar("reporting", { listens: new Set(["sales:deal-won"]) })
    .addAction("sales:deal-won", () => void heard.push("reporting"));

  await sys.createRegistrar("sales").doAction("deal-won");
  assert.deepEqual(heard, ["reporting"]);
});

test("activation is read on every dispatch: switching an app off stops its listeners at once", async () => {
  const { sys, on } = system(["crm"]);
  const crm = sys.createRegistrar("crm");
  let calls = 0;
  crm.addAction("ready", () => void calls++);

  await crm.doAction("ready");
  on.delete("crm");
  await crm.doAction("ready");
  on.add("crm");
  await crm.doAction("ready");
  assert.equal(calls, 2);
});

/** A filter on a core hook that records who ran, and passes the value on. */
const recording = (ran: string[], who: string) => (value: string) => {
  ran.push(who);
  return value;
};

test("unattributed listeners always run; an app's need its app active", async () => {
  const { sys } = system(["on-app"]);
  const ran: string[] = [];
  sys.addFilter("brand-name", recording(ran, "platform"));
  sys.createRegistrar("on-app").addFilter("brand-name", recording(ran, "on-app"));
  sys.createRegistrar("off-app").addFilter("brand-name", recording(ran, "off-app"));

  await sys.applyFilters("brand-name", "Acme");
  assert.deepEqual(ran.sort(), ["on-app", "platform"]);
});

test("with no activation check installed, or one that fails, an app's listeners do not run", async () => {
  const bare = new HookSystem();
  const ran: string[] = [];
  bare.addFilter("brand-name", recording(ran, "platform"));
  bare.createRegistrar("crm").addFilter("brand-name", recording(ran, "crm"));
  await bare.applyFilters("brand-name", "Acme");
  assert.deepEqual(ran, ["platform"]);

  const failing = new HookSystem();
  failing.setActivation(async () => {
    throw new Error("database unreachable");
  });
  failing.createRegistrar("crm").addFilter("brand-name", recording(ran, "crm"));
  await failing.applyFilters("brand-name", "Acme");
  assert.deepEqual(ran, ["platform"]);
});

test("listeners still run in priority order across apps", async () => {
  const { sys } = system(["a", "b"]);
  const order: string[] = [];
  sys.createRegistrar("b").addFilter("brand-name", recording(order, "b:5"), 5);
  sys.createRegistrar("a").addFilter("brand-name", recording(order, "a:20"), 20);
  sys.addFilter("brand-name", recording(order, "platform:10"));

  await sys.applyFilters("brand-name", "Acme");
  assert.deepEqual(order, ["b:5", "platform:10", "a:20"]);
});

// ── the platform's events and provider hooks ────────────────────────────────

test("an app listens to a core event but can't fire one", async () => {
  const { sys } = system(["crm"]);
  const app = sys.createRegistrar("crm", { entrypoint: true });
  const heard: unknown[] = [];
  app.addAction("user-login", (payload) => {
    heard.push(payload);
  });
  await assert.rejects(app.doAction("user-login", { userId: "u1", method: "password", isNewUser: false }), isConsentError);
  assert.deepEqual(heard, [], "the refused fire reached nobody");

  await sys.notify("user-login", { userId: "u1", method: "password", isNewUser: false });
  assert.deepEqual(heard, [{ userId: "u1", method: "password", isNewUser: false }]);
});

test("an app can't register on or fire a provider hook", async () => {
  const { sys } = system(["crm"]);
  const app = sys.createRegistrar("crm", { entrypoint: true });
  assert.throws(() => app.addFilter("sign-in-providers", (v: unknown) => v), isConsentError);
  assert.throws(() => app.addFilter("two-factor-providers", (v: unknown) => v), isConsentError);
  await assert.rejects(app.applyFilters("sign-in-providers", []), isConsentError);
  // The platform registers unattributed.
  sys.addFilter("sign-in-providers", (v: unknown[]) => [...v, { id: "password" }]);
  assert.deepEqual(await sys.applyFilters("sign-in-providers", []), [{ id: "password" }]);
});

test("notify runs every listener even when one throws or hangs", async () => {
  const { sys } = system(["a", "b", "c"]);
  const heard: string[] = [];
  sys.createRegistrar("a", { entrypoint: true }).addAction("user-logout", () => {
    throw new Error("boom");
  });
  sys.createRegistrar("b", { entrypoint: true }).addAction("user-logout", () => new Promise(() => {}));
  sys.createRegistrar("c", { entrypoint: true }).addAction("user-logout", () => {
    heard.push("c");
  });
  const warn = console.warn;
  console.warn = () => {};
  try {
    const started = Date.now();
    await sys.notify("user-logout", { userId: "u1" }, 50);
    assert.ok(Date.now() - started < 1_000, "the hanging listener was left behind");
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(heard, ["c"]);
});

test("notify skips an inactive app, and an app's listener not made in its hooks.ts", async () => {
  const { sys } = system(["on"]);
  const heard: string[] = [];
  sys.createRegistrar("on", { entrypoint: true }).addAction("user-created", () => void heard.push("on"));
  sys.createRegistrar("off", { entrypoint: true }).addAction("user-created", () => void heard.push("off"));
  sys.createRegistrar("on").addAction("user-created", () => void heard.push("per-request"));
  await sys.notify("user-created", { userId: "u1", via: "admin" });
  assert.deepEqual(heard, ["on"]);
});

test("notify is for the platform's events only", async () => {
  const { sys } = system();
  await assert.rejects(sys.notify("crm:ready", {}), isConsentError);
  await assert.rejects(sys.notify("brand-name", {}), isConsentError);
});
