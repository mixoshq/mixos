/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The Privacy Policy and Terms of Service: two public pages, `/privacy` and
 * `/terms`, for an install's visitors and for the services that review its
 * OAuth apps.
 *
 * An admin owns the main text (./settings.ts, Admin > Configuration). Each app
 * and connector may add a section of its own to either page, from
 * `legal/privacy.md` and `legal/terms.md` in its folder: only its author knows
 * what it reads, keeps and sends. The registry generator checks those files
 * (scripts/legal-sections.ts) and writes them to
 * `src/generated/legal-sections.ts`; ./server.ts shows the ones that are on.
 *
 * No server-only imports: the generator reads this from scripts/, and client
 * components take the types.
 */

export const LEGAL_PAGES = ["privacy", "terms"] as const;

export type LegalPage = (typeof LEGAL_PAGES)[number];

export const LEGAL_PAGE_TITLES: Record<LegalPage, string> = {
  privacy: "Privacy Policy",
  terms: "Terms of Service",
};

/** The folder inside an app's or a connector's that holds its sections. */
export const LEGAL_DIR = "legal";

/** A page's file in LEGAL_DIR. */
export const legalFile = (page: LegalPage): string => `${LEGAL_DIR}/${page}.md`;

/** The largest section the generator reads. */
export const LEGAL_SECTION_MAX_BYTES = 32 * 1024;

/** One extension's section of one page, as the generator writes it. */
export interface LegalSection {
  page: LegalPage;
  kind: "app" | "connector";
  /** The app's folder, or the connector's name. */
  slug: string;
  /** The section's heading: the manifest's name, never the file's word for it. */
  name: string;
  /** Markdown, its shallowest heading `###`. */
  text: string;
}
