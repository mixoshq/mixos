/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Reading an app's or a connector's sections of the Privacy Policy and Terms
 * of Service: `legal/privacy.md` and `legal/terms.md` in its folder
 * (src/lib/legal/types.ts).
 *
 * The registry generator reads them for every extension it checks, a Registry
 * install's `--check` included, so a file that breaks a rule is refused before
 * the extension lands. The pages are public and speak for the organization
 * that runs the install, so each rule keeps a section to its own place:
 *
 *  - No heading above `###`. The page writes the section's heading, from the
 *    manifest's name, and a file with one of its own could pass for the main
 *    text or for another extension's section.
 *  - No raw HTML: it is dropped when the page is drawn, and a policy must not
 *    quietly lose part of what its author wrote.
 *  - No image: it is a request to someone else's server, from a page that says
 *    who gets a visitor's data.
 *  - No control or bidi characters, which can make text read as something else.
 *
 * A missing file is no section, not an error.
 *
 * Library only, with no import a script can't load.
 */

import fs from "node:fs";
import path from "node:path";
import { FatalManifestError } from "./manifest-errors";
import {
  LEGAL_DIR,
  LEGAL_PAGES,
  LEGAL_SECTION_MAX_BYTES,
  legalFile,
  type LegalSection,
} from "../src/lib/legal/types";

/** Control characters but tab and line breaks, and the bidi controls. */
const CONTROL = /(?![\t\n])[\p{Cc}\u200E\u200F\u202A-\u202E\u2066-\u2069]/u;
const HIGH_HEADING = /^ {0,3}#{1,2}(?:[ \t]|$)/;
/** A line of `=` or `-` under a line of text makes that text a heading. */
const UNDERLINE = /^ {0,3}(?:=+|-+)[ \t]*$/;
const IMAGE = /!\[/;
/** A tag or a comment, and not an autolink such as `<https://…>`. */
const HTML = /<\/?[a-z][a-z0-9-]*(?:\s[^>]*)?\/?>|<!--/i;

/** What is wrong with a section's text, each with its line, or nothing. */
export function legalTextProblems(text: string): string[] {
  const problems: string[] = [];
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    const at = `line ${i + 1}`;
    if (CONTROL.test(line)) problems.push(`${at} has a control or bidi character in it`);
    if (HIGH_HEADING.test(line) || (UNDERLINE.test(line) && i > 0 && lines[i - 1].trim() !== "")) {
      problems.push(`${at} is a heading above "###"; the page writes the section's own heading`);
    }
    if (IMAGE.test(line)) problems.push(`${at} has an image; a section is text`);
    if (HTML.test(line)) problems.push(`${at} has an HTML tag; write Markdown`);
  });
  return problems;
}

/**
 * The sections in `dir`, an extension's folder. Throws FatalManifestError for
 * a file that breaks a rule, naming it under `where`: `apps/<slug>`, say, or
 * "" when the caller names the extension itself.
 */
export function readLegalSections(
  dir: string,
  where: string,
  of: Pick<LegalSection, "kind" | "slug" | "name">,
): LegalSection[] {
  const named = (file: string) => (where ? `${where}/${file}` : file);
  const isLink = (file: string) => {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    return stat?.isSymbolicLink() ?? false;
  };
  // A link out of the extension is not its text.
  if (isLink(path.join(dir, LEGAL_DIR))) {
    throw new FatalManifestError(`${named(LEGAL_DIR)} is a symbolic link. It is a folder of Markdown files.`);
  }
  return LEGAL_PAGES.flatMap((page) => {
    const text = readPublicMarkdown(path.join(dir, legalFile(page)), named(legalFile(page)), LEGAL_SECTION_MAX_BYTES);
    return text === null ? [] : [{ page, ...of, text }];
  });
}

/**
 * One Markdown file an extension puts on a public page, held to the rules
 * above, or null when there is none. Throws FatalManifestError for a file that
 * breaks one, naming it as `name`. Also read by scripts/home-sections.ts.
 */
export function readPublicMarkdown(file: string, name: string, maxBytes: number): string | null {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile()) throw new FatalManifestError(`${name} is not a file. It is a Markdown file.`);
  if (stat.size > maxBytes) {
    throw new FatalManifestError(`${name} is ${Math.ceil(stat.size / 1024)} KB, above the ${maxBytes / 1024} KB limit.`);
  }
  const text = fs.readFileSync(file, "utf-8").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (text === "") throw new FatalManifestError(`${name} is empty. Write the section, or delete the file.`);
  const problems = legalTextProblems(text);
  if (problems.length > 0) {
    throw new FatalManifestError(`${name} failed validation:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  }
  return text;
}
