/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The home page: one public page, `/home`, that says what an install is for.
 * It is for visitors with no account, and for the services that review its
 * OAuth apps: Google asks for a home page that is more than a sign-in form.
 *
 * An admin owns the headline and the introduction (./settings.ts, Admin >
 * Configuration). Each app may describe itself under them, in a `home.md` in
 * its folder. The registry generator checks those files
 * (scripts/home-sections.ts) and writes them to
 * `src/generated/home-sections.ts`; ./server.ts shows the ones that are on.
 *
 * No server-only imports: the generator reads this from scripts/, and client
 * components take the types.
 */

/** Where the page is. */
export const HOME_PATH = "/home";

/** An app's description of itself for the page, in its folder. */
export const HOME_FILE = "home.md";

/** The largest description the generator reads. */
export const HOME_SECTION_MAX_BYTES = 16 * 1024;

/** One app's part of the page, as the generator writes it. */
export interface HomeSection {
  /** The app's folder. */
  slug: string;
  /** The heading and the line under it: the manifest's, never the file's. */
  name: string;
  tagline: string | null;
  /** Markdown, its shallowest heading `###`. */
  text: string;
}
