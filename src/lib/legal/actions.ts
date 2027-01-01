/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

"use server";

/**
 * Admin > Configuration > Legal pages. Each action re-derives the admin from
 * the session (a server action is a POST anyone can send), and is audited: the
 * log says who published what an organization promises, and when.
 */

import { revalidatePath } from "next/cache";
import type { ConfigurationResult } from "@/lib/admin/configuration-actions";
import { requireAdmin } from "@/lib/apps/access";
import { recordAdminAction } from "@/lib/apps/admin-audit";
import { requireReadOnlySession } from "@/lib/auth/session";
import { safeErrorMessage } from "@/lib/safe-error";
import { readLegalSettings, saveLegalSettings } from "./server";
import { validateLegalSettings, type LegalSettings, type LegalSettingsInput } from "./settings";

async function store(
  action: string,
  next: (current: LegalSettings) => { ok: true; settings: LegalSettings } | { ok: false; error: string },
): Promise<ConfigurationResult> {
  try {
    const actor = await requireAdmin(await requireReadOnlySession());
    const result = next(await readLegalSettings());
    if (!result.ok) return result;
    const { settings } = result;
    await saveLegalSettings(settings);
    await recordAdminAction(
      { id: actor.id, email: actor.email },
      {
        action,
        targetType: "platform",
        targetId: "legal",
        // Which pages carry the admin's own words, not the words: they're public.
        details: {
          organization: settings.organization,
          effectiveDate: settings.effectiveDate,
          ownText: (["privacy", "terms"] as const).filter((page) => settings[page] !== null),
        },
      },
    );
    // Every page links to them, from the menu or the sign-in screens.
    revalidatePath("/", "layout");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: safeErrorMessage(err, "Couldn't save the change. Try again.") };
  }
}

/** Publish both pages, or change what's published. */
export async function saveLegalPages(input: LegalSettingsInput): Promise<ConfigurationResult> {
  return store("legal.publish", () => validateLegalSettings(input));
}

/** Take both pages down. What an admin wrote is kept for the next time. */
export async function takeDownLegalPages(): Promise<ConfigurationResult> {
  return store("legal.take_down", (current) => ({ ok: true, settings: { ...current, published: false } }));
}
