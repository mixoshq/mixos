/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** A Registry app's route in its runner: its own table, through context.db (src/lib/runners/app-runners.integration.test.ts). */

import { z } from "zod";
import { AppError, defineRoute } from "@/lib/apps/route";

const Row = z.object({ id: z.number(), body: z.string() });

export const GET = defineRoute({
  auth: ["public"],
  output: z.object({ items: z.array(Row) }),
  handler: async (ctx) => {
    const { data, error } = await ctx.db!.table("t").select("id, body").order("id");
    if (error) throw new AppError("UNAVAILABLE", error.message);
    return { items: data, extra: "the output schema strips this" };
  },
});

export const POST = defineRoute({
  auth: ["public"],
  input: z.object({ body: z.string().min(1) }),
  output: Row,
  handler: async (ctx, input) => {
    const { data, error } = await ctx.db!.table("t").insert({ body: input.body }).select("id, body").single();
    if (error) throw new AppError("CONFLICT", error.message);
    return data;
  },
});
