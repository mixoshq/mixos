/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** A service in its runner: data. */

import type { AppContext } from "@/lib/hooks/types";

export default async function count(ctx: AppContext, params: { like?: string }): Promise<{ n: number }> {
  const { count: n } = await ctx.db!.table("t").select("id", { count: "exact", head: true }).like("body", params?.like ?? "%");
  return { n: n ?? 0 };
}
