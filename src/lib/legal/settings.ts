/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { z } from "zod";
import { STARTER_TEXT } from "./starter";
import type { LegalPage } from "./types";

/**
 * What an admin decides about the Privacy Policy and Terms of Service: whether
 * they are published, who they speak for, and the wording. One JSON value in
 * `platform_settings`, key `legal` (./server.ts reads and saves it).
 *
 * This module is the rules, with no database.
 *
 * NOTHING IS PUBLIC UNTIL AN ADMIN PUBLISHES. The starter text makes promises
 * in an organization's name, and installing or upgrading MixOS must not make
 * them on its behalf. Until then both addresses answer 404 and no page links
 * to them.
 *
 * ONLY AN ADMIN'S OWN WORDING IS STORED. A page left as the starter text is
 * null here, so an improved starter reaches every install that kept it.
 */

export const LEGAL_SETTINGS_KEY = "legal";

/** The longest main text, in characters. */
export const LEGAL_TEXT_MAX_LENGTH = 60_000;

export interface LegalSettings {
  published: boolean;
  /** Who runs this install, as the pages name them. */
  organization: string;
  /** Where a visitor writes about either page. Public. */
  email: string;
  /** `YYYY-MM-DD`, or "" before the first save. */
  effectiveDate: string;
  /** An admin's own text, or null for the starter. Markdown. */
  privacy: string | null;
  terms: string | null;
}

export const DEFAULT_LEGAL_SETTINGS: LegalSettings = Object.freeze({
  published: false,
  organization: "",
  email: "",
  effectiveDate: "",
  privacy: null,
  terms: null,
});

const text = z.string().max(LEGAL_TEXT_MAX_LENGTH).nullable();

const SettingsSchema = z.object({
  published: z.boolean(),
  organization: z.string().max(200),
  email: z.string().max(254),
  effectiveDate: z.union([z.literal(""), z.iso.date()]),
  privacy: text,
  terms: text,
});

/**
 * The stored value, or the default (not published) when there is none.
 * A value that doesn't parse throws: read as "not published", it would take
 * down pages a service may be checking, with nothing to say why.
 */
export function parseLegalSettings(raw: string | null | undefined): LegalSettings {
  if (!raw) return DEFAULT_LEGAL_SETTINGS;
  return SettingsSchema.parse(JSON.parse(raw));
}

/** What an admin submits to publish, or to change what's published. */
export type LegalSettingsInput = Omit<LegalSettings, "published">;

const InputSchema = SettingsSchema.omit({ published: true });

/** The starter text and a blank one both store as null: the starter. */
function ownText(page: LegalPage, value: string | null): string | null {
  const own = value?.replace(/\r\n?/g, "\n").trim() ?? "";
  return own === "" || own === STARTER_TEXT[page].trim() ? null : own;
}

/** Check what an admin submitted. Publishing needs all three details. */
export function validateLegalSettings(
  input: unknown,
): { ok: true; settings: LegalSettings } | { ok: false; error: string } {
  const parsed = InputSchema.safeParse(input);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    if (field === "privacy" || field === "terms") {
      return { ok: false, error: `That text is too long. Keep it under ${LEGAL_TEXT_MAX_LENGTH.toLocaleString("en")} characters.` };
    }
    return { ok: false, error: field === "effectiveDate" ? "Choose the date the pages take effect." : "Those details aren't valid." };
  }
  const organization = parsed.data.organization.replace(/\s+/g, " ").trim();
  const email = parsed.data.email.trim();
  if (!organization) return { ok: false, error: "Enter the name of your organization, or your own." };
  if (!z.email().safeParse(email).success) return { ok: false, error: "Enter an email address people can write to." };
  if (!parsed.data.effectiveDate) return { ok: false, error: "Choose the date the pages take effect." };
  return {
    ok: true,
    settings: {
      published: true,
      organization,
      email,
      effectiveDate: parsed.data.effectiveDate,
      privacy: ownText("privacy", parsed.data.privacy),
      terms: ownText("terms", parsed.data.terms),
    },
  };
}

/** What `{…}` in either page's main text stands for. */
export interface LegalPlaceholders {
  organization: string;
  email: string;
  /** What this install is called: the brand name. */
  name: string;
}

/** One page's main text, the admin's or the starter, with its placeholders filled in. */
export function mainText(page: LegalPage, settings: LegalSettings, name: string): string {
  const values: LegalPlaceholders = { organization: settings.organization, email: settings.email, name };
  return (settings[page] ?? STARTER_TEXT[page]).replace(
    /\{(organization|email|name)\}/g,
    (_, key: keyof LegalPlaceholders) => values[key],
  );
}
