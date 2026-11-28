/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** A path param, coerced by the route's own schema in its runner. */

import { z } from "zod";
import { AppError, defineRoute } from "@/lib/apps/route";

export const GET = defineRoute({
  auth: ["public"],
  input: z.object({ id: z.number() }),
  output: z.object({ item: z.object({ id: z.number(), body: z.string() }), idType: z.string() }),
  handler: async (ctx, { id }) => {
    const { data } = await ctx.db!.table("t").select("id, body").eq("id", id).maybeSingle();
    if (!data) throw AppError.notFound("No such item");
    return { item: data, idType: typeof id };
  },
});
