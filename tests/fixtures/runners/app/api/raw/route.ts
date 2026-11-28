/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** A raw route's Response, from its runner. */

import { defineRoute } from "@/lib/apps/route";

export const GET = defineRoute({
  auth: ["public"],
  raw: true,
  handler: () => new Response("hello", { headers: { "x-app": "1", "set-cookie": "taken=1" } }),
});
