/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Query input coerced in the runner, and what the runner's process holds. */

import { z } from "zod";
import { defineRoute } from "@/lib/apps/route";

export const GET = defineRoute({
  auth: ["public"],
  input: z.object({ n: z.number(), flag: z.boolean().optional() }),
  output: z.object({ n: z.number(), flag: z.boolean().optional(), user: z.string().nullable(), env: z.number() }),
  handler: (ctx, input) => ({
    ...input,
    user: ctx.user?.email ?? null,
    // The containment scan refuses this in a real app; a fixture shows what the runner's process holds.
    env: Object.keys(globalThis.process.env).length,
  }),
});
