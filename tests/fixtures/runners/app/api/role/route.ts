/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** A route that needs a role: the platform checks it, from the contract, before the runner. */

import { z } from "zod";
import { defineRoute } from "@/lib/apps/route";

export const GET = defineRoute({
  auth: ["session"],
  roles: ["approver"],
  output: z.object({ ok: z.boolean(), who: z.string().nullable() }),
  handler: (ctx) => ({ ok: true, who: ctx.user?.email ?? null }),
});
