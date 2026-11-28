/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** A sync in its runner: two pages, then drained. */

import { defineSync } from "@/lib/apps/sync";

export default defineSync<{ id: string }>({
  fetchPage: async (_ctx, { from, cursor }) => ({
    items: cursor ? [{ id: "page-two" }] : [{ id: `page-one-${from instanceof Date}` }],
    nextCursor: cursor ? null : "next",
  }),
  upsert: async (ctx, items) => {
    await ctx.db!.table("t").insert(items.map((i) => ({ body: i.id })));
  },
  onDrained: async (ctx) => {
    await ctx.db!.table("t").insert({ body: "drained" });
  },
});
