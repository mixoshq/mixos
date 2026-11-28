/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** A Registry app's hooks.ts in its runner: registered there, called from the platform. */

import type { HookRegistrar } from "@/lib/hooks/types";

let pings = 0;

export default function register(hooks: HookRegistrar): void {
  hooks.addFilter("shout", (value: unknown) => `${String(value).toUpperCase()}!`);
  hooks.addAction("ping", (n: unknown) => {
    pings += Number(n);
  });
  hooks.addFilter("pings", () => pings, 20);
}
