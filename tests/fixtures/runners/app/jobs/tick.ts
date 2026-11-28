/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** A job in its runner: one row, through context.db. */

import type { SystemAppContext } from "@/lib/hooks/types";

export default async function tick(ctx: SystemAppContext): Promise<void> {
  await ctx.db!.table("t").insert({ body: "from the job" });
}
