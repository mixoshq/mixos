/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { z } from "zod";

/**
 * What an admin decides about the home page: whether it is published, its
 * headline and its introduction. One JSON value in `platform_settings`, key
 * `home` (./server.ts reads and saves it).
 *
 * This module is the rules, with no database.
 *
 * NOTHING IS PUBLIC UNTIL AN ADMIN PUBLISHES. The page tells anyone what an
 * install is for and which of its apps describe themselves, and most installs
 * are nobody else's business. Until then it answers 404 and nothing links to it.
 */

export const HOME_SETTINGS_KEY = "home";

export const HOME_HEADLINE_MAX_LENGTH = 120;
export const HOME_INTRO_MAX_LENGTH = 1_000;

export interface HomeSettings {
  published: boolean;
  /** `{name}` in either is what this install is called. */
  headline: string;
  intro: string;
}

export const DEFAULT_HOME_SETTINGS: HomeSettings = Object.freeze({
  published: false,
  headline: "Welcome to {name}",
  intro: "",
});

const SettingsSchema = z.object({
  published: z.boolean(),
  headline: z.string().max(HOME_HEADLINE_MAX_LENGTH),
  intro: z.string().max(HOME_INTRO_MAX_LENGTH),
});

/**
 * The stored value, or the default (not published) when there is none.
 * A value that doesn't parse throws: read as "not published", it would take
 * down a page a service may be checking, with nothing to say why.
 */
export function parseHomeSettings(raw: string | null | undefined): HomeSettings {
  if (!raw) return DEFAULT_HOME_SETTINGS;
  return SettingsSchema.parse(JSON.parse(raw));
}

/** What an admin submits to publish, or to change what's published. */
export type HomeSettingsInput = Omit<HomeSettings, "published">;

const InputSchema = SettingsSchema.omit({ published: true });

/** Check what an admin submitted. Publishing needs both. */
export function validateHomeSettings(
  input: unknown,
): { ok: true; settings: HomeSettings } | { ok: false; error: string } {
  const parsed = InputSchema.safeParse(input);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    if (field === "headline") return { ok: false, error: `Keep the headline under ${HOME_HEADLINE_MAX_LENGTH} characters.` };
    if (field === "intro") {
      return { ok: false, error: `Keep the introduction under ${HOME_INTRO_MAX_LENGTH.toLocaleString("en")} characters.` };
    }
    return { ok: false, error: "Those details aren't valid." };
  }
  const headline = parsed.data.headline.replace(/\s+/g, " ").trim();
  const intro = parsed.data.intro.replace(/\r\n?/g, "\n").trim();
  if (!headline) return { ok: false, error: "Enter a headline." };
  if (!intro) return { ok: false, error: "Enter an introduction: a sentence or two on what this is for." };
  return { ok: true, settings: { published: true, headline, intro } };
}

/** `text` with `{name}` filled in. */
export function fillName(text: string, name: string): string {
  return text.replace(/\{name\}/g, () => name);
}
