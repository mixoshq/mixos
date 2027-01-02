/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Reading an app's description of itself for the public home page: `home.md`
 * in its folder (src/lib/home/types.ts). The registry generator reads it for
 * every app it checks, a Registry install's `--check` included.
 *
 * Held to the rules of a legal section (./legal-sections.ts), for the same
 * reasons: the page is public and speaks for whoever runs the install, so a
 * file has no heading above `###`, no raw HTML, no image and no hidden
 * characters. A missing file is no section, not an error.
 *
 * Library only, with no import a script can't load.
 */

import path from "node:path";
import { HOME_FILE, HOME_SECTION_MAX_BYTES, type HomeSection } from "../src/lib/home/types";
import { readPublicMarkdown } from "./legal-sections";

/** The section in `dir`, the folder of the app `of` describes, or null. */
export function readHomeSection(dir: string, of: Omit<HomeSection, "text">): HomeSection | null {
  const text = readPublicMarkdown(path.join(dir, HOME_FILE), `apps/${of.slug}/${HOME_FILE}`, HOME_SECTION_MAX_BYTES);
  return text === null ? null : { ...of, text };
}
