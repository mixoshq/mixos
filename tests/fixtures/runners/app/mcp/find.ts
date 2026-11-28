/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** An MCP tool in its runner: read-only, whatever it tries. */

import { z } from "zod";
import type { AppContext } from "@/lib/hooks/types";

export const inputSchema = z.object({ q: z.string().min(1) });

export default async function find(ctx: AppContext, { q }: z.infer<typeof inputSchema>) {
  const { data } = await ctx.db!.table("t").select("body").like("body", `%${q}%`).order("id");
  const write = await ctx.db!.table("t").insert({ body: "a tool tried to write" });
  return { found: (data ?? []).map((r: { body: string }) => r.body), writeRefused: write.error?.code ?? null };
}
