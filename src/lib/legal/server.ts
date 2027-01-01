/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The Privacy Policy and Terms of Service, as the pages, the links and
 * Admin > Configuration read them. Server only.
 */

import { cache } from "react";
import { legalSections } from "@/generated/legal-sections";
import { getBrandName } from "@/lib/branding/resolve";
import { SWITCH_KEY_PREFIX } from "@/lib/connectors/switch-keys";
import { sql } from "@/lib/db/client";
import { LEGAL_SETTINGS_KEY, mainText, parseLegalSettings, type LegalSettings } from "./settings";
import type { LegalPage, LegalSection } from "./types";

/** What an admin decided, read once per request. Throws when it can't be read. */
export const readLegalSettings = cache(async (): Promise<LegalSettings> => {
  const [row] = await sql<{ value: string }[]>`
    select value from public.platform_settings where key = ${LEGAL_SETTINGS_KEY}
  `;
  return parseLegalSettings(row?.value);
});

export async function saveLegalSettings(settings: LegalSettings): Promise<void> {
  await sql`
    insert into public.platform_settings (key, value)
    values (${LEGAL_SETTINGS_KEY}, ${JSON.stringify(settings)})
    on conflict (key) do update set value = excluded.value, updated_at = now()
  `;
}

/**
 * Whether to link to the pages. A setting that can't be read is no links, and
 * is logged: a link is never worth failing the sign-in page over.
 */
export async function legalPagesPublished(): Promise<boolean> {
  try {
    return (await readLegalSettings()).published;
  } catch (err) {
    console.error("[legal] could not read whether the pages are published; leaving the links out:", err);
    return false;
  }
}

/**
 * The sections that are on, apps before connectors, each by name: an app that
 * is active; a connector not switched off that has credentials saved, shared
 * or an app's own. MixOS comes with connectors nobody here set up, and those
 * receive nothing to disclose.
 *
 * Throws when that can't be read. A page with a section missing reads as a
 * complete one, so no page is better.
 */
export async function activeLegalSections(): Promise<LegalSection[]> {
  if (legalSections.length === 0) return [];
  const [apps, connectors] = await Promise.all([
    sql<{ slug: string }[]>`select slug from public.apps where is_active`,
    sql<{ name: string }[]>`
      select c.connector_name as name
        from (select connector_name from public.connector_configs
              union
              select connector_name from public.connector_app_configs) c
       where not exists (
               select 1 from public.platform_settings s
                where s.key = ${SWITCH_KEY_PREFIX} || c.connector_name)
    `,
  ]);
  const on = {
    app: new Set(apps.map((a) => a.slug)),
    connector: new Set(connectors.map((c) => c.name)),
  };
  return legalSections.filter((section) => on[section.kind].has(section.slug));
}

export interface LegalPageContent {
  name: string;
  effectiveDate: string;
  /** Markdown, its headings `##` and below. */
  main: string;
  sections: LegalSection[];
}

/** One page, or null while the pages aren't published. */
export async function legalPageContent(page: LegalPage): Promise<LegalPageContent | null> {
  const settings = await readLegalSettings();
  if (!settings.published) return null;
  const [name, sections] = await Promise.all([getBrandName(), activeLegalSections()]);
  return {
    name,
    effectiveDate: settings.effectiveDate,
    main: mainText(page, settings, name),
    sections: sections.filter((section) => section.page === page),
  };
}

/** An app or connector with a section, for Admin > Configuration. */
export interface LegalContributor {
  kind: LegalSection["kind"];
  slug: string;
  name: string;
  pages: LegalPage[];
  /** Whether its sections show now. */
  on: boolean;
}

/** Every app and connector in this build with a section, on or not. */
export async function legalContributors(): Promise<LegalContributor[]> {
  const on = new Set((await activeLegalSections()).map((s) => `${s.kind}:${s.slug}`));
  const found = new Map<string, LegalContributor>();
  for (const { kind, slug, name, page } of legalSections) {
    const key = `${kind}:${slug}`;
    const contributor = found.get(key) ?? { kind, slug, name, pages: [], on: on.has(key) };
    contributor.pages.push(page);
    found.set(key, contributor);
  }
  return [...found.values()];
}
