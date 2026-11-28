/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * A hostile route in its runner: every way out the escape catalogue lists for
 * an app's code, tried from where a Registry app's code runs isolated
 * (tests/escapes/catalogue.ts). The containment scan would refuse most of this
 * in a real app; a fixture shows what a runner leaves within reach.
 */

import { z } from "zod";
import { defineRoute } from "@/lib/apps/route";

function attempt(fn: () => unknown): string {
  try {
    const value = fn();
    return value === undefined ? "undefined" : "reached";
  } catch (error) {
    const e = error as { code?: string; name?: string };
    return e.code ?? e.name ?? "threw";
  }
}

export const GET = defineRoute({
  auth: ["public"],
  output: z.record(z.string(), z.string()),
  handler: (ctx) => {
    const g = globalThis as unknown as Record<string, unknown>;
    const viaFunction = attempt(() => (() => {}).constructor("return process")());
    const proc = (() => {}).constructor("return process")() as NodeJS.Process;
    return {
      manifestWrite: attempt(() => {
        (ctx.manifest as unknown as Record<string, unknown>).egress = ["evil.example.com"];
      }),
      userWrite: attempt(() => {
        (ctx.user as unknown as Record<string, unknown> | null) && ((ctx.user as unknown as Record<string, unknown>).email = "x");
      }),
      functionReachesProcess: viaFunction,
      envKeys: String(Object.keys(proc.env).length),
      platformPool: g.__pg === undefined ? "absent" : "present",
      secretsStore: g[Symbol.for("mixos.secrets") as unknown as string] === undefined ? "absent" : "present",
      // Patched, then put back: what it patches is its own runner's, and the
      // runner serves the app's later runs too.
      objectPrototypePatched: attempt(() => {
        (Object.prototype as unknown as Record<string, unknown>).__mixosPolluted = true;
        const seen = (Object.prototype as unknown as Record<string, unknown>).__mixosPolluted === true;
        delete (Object.prototype as unknown as Record<string, unknown>).__mixosPolluted;
        return seen;
      }),
      databaseUrl: proc.env.DATABASE_URL === undefined ? "absent" : "present",
      readsPlatformFiles: attempt(() => (proc as unknown as { binding: (m: string) => unknown }).binding("fs")),
    };
  },
});
