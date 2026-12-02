/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { after } from "next/server";
import { hooks } from "./hook-system";
import { ensureHooksLoaded } from "./loader";
import type { CoreActionMap } from "./types";

/**
 * Fire one of the platform's events (`CoreActionMap`), after the response.
 *
 * Every place a sign-in, a sign-out, a new account, a link or a second factor
 * is decided calls this, so no path skips the listeners; and nothing an app
 * does can call it (its registrar refuses a core event, and the build refuses
 * the line). Listeners run in `after()`, each on its own (`HookSystem.notify`):
 * sign-in never waits on one, and one that throws can't undo it.
 *
 * Outside a request (a script, a test), where `after()` throws, the listeners
 * run right away instead, still each on its own.
 */
export function emitCoreEvent<K extends keyof CoreActionMap>(
  name: K,
  payload: CoreActionMap[K],
): void {
  const run = async () => {
    try {
      await ensureHooksLoaded();
      await hooks.notify(name, payload);
    } catch (err) {
      console.warn(`[hooks] "${name}" listeners didn't run:`, err);
    }
  };
  try {
    after(run);
  } catch {
    void run();
  }
}
