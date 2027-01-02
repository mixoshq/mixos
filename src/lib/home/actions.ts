/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

"use server";

/**
 * Admin > Configuration > Home page. Each action re-derives the admin from the
 * session (a server action is a POST anyone can send), and is audited.
 */

import { revalidatePath } from "next/cache";
import type { ConfigurationResult } from "@/lib/admin/configuration-actions";
import { requireAdmin } from "@/lib/apps/access";
import { recordAdminAction } from "@/lib/apps/admin-audit";
import { requireReadOnlySession } from "@/lib/auth/session";
import { safeErrorMessage } from "@/lib/safe-error";
import { readHomeSettings, saveHomeSettings } from "./server";
import { validateHomeSettings, type HomeSettings, type HomeSettingsInput } from "./settings";

async function store(
  action: string,
  next: (current: HomeSettings) => { ok: true; settings: HomeSettings } | { ok: false; error: string },
): Promise<ConfigurationResult> {
  try {
    const actor = await requireAdmin(await requireReadOnlySession());
    const result = next(await readHomeSettings());
    if (!result.ok) return result;
    await saveHomeSettings(result.settings);
    await recordAdminAction(
      { id: actor.id, email: actor.email },
      { action, targetType: "platform", targetId: "home", details: { headline: result.settings.headline } },
    );
    // The sign-in and legal pages link to it.
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: safeErrorMessage(err, "Couldn't save the change. Try again.") };
  }
}

/** Publish the page, or change what's published. */
export async function saveHomePage(input: HomeSettingsInput): Promise<ConfigurationResult> {
  return store("home.publish", () => validateHomeSettings(input));
}

/** Take the page down. What an admin wrote is kept for the next time. */
export async function takeDownHomePage(): Promise<ConfigurationResult> {
  return store("home.take_down", (current) => ({ ok: true, settings: { ...current, published: false } }));
}
