/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The home page, as the page itself, the links to it and Admin >
 * Configuration read it. Server only.
 */

import { cache } from "react";
import { homeSections } from "@/generated/home-sections";
import { getBrandName } from "@/lib/branding/resolve";
import { sql } from "@/lib/db/client";
import { fillName, HOME_SETTINGS_KEY, parseHomeSettings, type HomeSettings } from "./settings";
import type { HomeSection } from "./types";

/** What an admin decided, read once per request. Throws when it can't be read. */
export const readHomeSettings = cache(async (): Promise<HomeSettings> => {
  const [row] = await sql<{ value: string }[]>`
    select value from public.platform_settings where key = ${HOME_SETTINGS_KEY}
  `;
  return parseHomeSettings(row?.value);
});

export async function saveHomeSettings(settings: HomeSettings): Promise<void> {
  await sql`
    insert into public.platform_settings (key, value)
    values (${HOME_SETTINGS_KEY}, ${JSON.stringify(settings)})
    on conflict (key) do update set value = excluded.value, updated_at = now()
  `;
}

/**
 * Whether to link to the page. A setting that can't be read is no link, and is
 * logged: a link is never worth failing the sign-in page over.
 */
export async function homePagePublished(): Promise<boolean> {
  try {
    return (await readHomeSettings()).published;
  } catch (err) {
    console.error("[home] could not read whether the home page is published; leaving the link out:", err);
    return false;
  }
}

/** The apps in this build that are active. */
async function activeApps(): Promise<Set<string>> {
  if (homeSections.length === 0) return new Set();
  const rows = await sql<{ slug: string }[]>`select slug from public.apps where is_active`;
  return new Set(rows.map((row) => row.slug));
}

export interface HomePageContent {
  name: string;
  headline: string;
  intro: string;
  /** The active apps that describe themselves, by name. */
  sections: HomeSection[];
}

/** The page, or null while it isn't published. */
export async function homePageContent(): Promise<HomePageContent | null> {
  const settings = await readHomeSettings();
  if (!settings.published) return null;
  const [name, active] = await Promise.all([getBrandName(), activeApps()]);
  return {
    name,
    headline: fillName(settings.headline, name),
    intro: fillName(settings.intro, name),
    sections: homeSections.filter((section) => active.has(section.slug)),
  };
}

/** An app that describes itself, for Admin > Configuration. */
export interface HomeContributor {
  slug: string;
  name: string;
  /** Whether it shows now: the app is active. */
  on: boolean;
}

/** Every app in this build that describes itself, active or not. */
export async function homeContributors(): Promise<HomeContributor[]> {
  const active = await activeApps();
  return homeSections.map(({ slug, name }) => ({ slug, name, on: active.has(slug) }));
}
