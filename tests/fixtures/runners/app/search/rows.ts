/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** A search handler in its runner. */

import type { AppContext } from "@/lib/hooks/types";

export default async function rows(ctx: AppContext, input: { query: string }) {
  const { data } = await ctx.db!.table("t").select("id, body").like("body", `%${input.query}%`).order("id");
  return (data ?? []).map((r: { id: number; body: string }) => ({ id: String(r.id), title: r.body }));
}
