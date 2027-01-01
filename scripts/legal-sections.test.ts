/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * scripts/legal-sections.ts: what an extension's legal/privacy.md and
 * legal/terms.md may hold. Each test writes a folder of its own.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LEGAL_SECTION_MAX_BYTES } from "../src/lib/legal/types";
import { legalTextProblems, readLegalSections } from "./legal-sections";
import { FatalManifestError } from "./manifest-errors";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "mixos-legal-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));
let folders = 0;

function folder(files: Record<string, string>): string {
  const dir = path.join(root, `x-${folders++}`);
  fs.mkdirSync(path.join(dir, "legal"), { recursive: true });
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, "legal", name), text);
  return dir;
}

const OF = { kind: "app", slug: "notes-0a1b2c3d", name: "Notes" } as const;
const read = (dir: string) => readLegalSections(dir, "apps/notes-0a1b2c3d", OF);

test("no folder is no section, and either file alone is fine", () => {
  assert.deepEqual(read(path.join(root, "nowhere")), []);
  assert.deepEqual(read(folder({ "terms.md": "Be kind.\n" })), [{ page: "terms", ...OF, text: "Be kind." }]);
});

test("both files are read, privacy first, trimmed and with one kind of line break", () => {
  const sections = read(folder({ "terms.md": "T", "privacy.md": "\uFEFF\r\nOne.\r\n\r\nTwo.\r\n" }));
  assert.deepEqual(sections.map((s) => [s.page, s.text]), [["privacy", "One.\n\nTwo."], ["terms", "T"]]);
});

test("plain Markdown passes: lists, links, autolinks, a rule, a table, small headings", () => {
  const text = [
    "### What it reads",
    "",
    "- **Subject** and sender of each email, if 1 < 2",
    "- See [Google's policy](https://policies.google.com/privacy) or <https://example.com/a>",
    "",
    "---",
    "",
    "| Kept | For |",
    "| --- | --- |",
    "| Notes | 30 days |",
    "",
    "#hashtag, and issue #2",
  ].join("\n");
  assert.deepEqual(legalTextProblems(text), []);
});

test("a heading that could pass for the page's own is refused, however it is written", () => {
  for (const text of ["# Privacy Policy", "## Contact", "  ## Contact", "Contact\n===", "Contact\n---", "##"]) {
    assert.match(legalTextProblems(text).join(), /is a heading above "###"/, text);
  }
});

test("images, HTML and hidden characters are refused, each with its line", () => {
  assert.match(legalTextProblems("Fine.\n![](https://tracker.example/x.png)").join(), /^line 2 has an image/);
  for (const text of ["<h1>Policy</h1>", "a<br>b", "<!-- draft -->", '<a href="x">y</a>', "</div>"]) {
    assert.match(legalTextProblems(text).join(), /has an HTML tag/, text);
  }
  assert.match(legalTextProblems("we \u202Etca\u202C").join(), /control or bidi/);
});

test("an empty file, one too large, a folder and a link are refused, naming the file", () => {
  const refused = (dir: string, message: RegExp) =>
    assert.throws(() => read(dir), (err) => err instanceof FatalManifestError && message.test(err.message));
  refused(folder({ "privacy.md": " \n" }), /^apps\/notes-0a1b2c3d\/legal\/privacy\.md is empty/);
  refused(folder({ "privacy.md": "x".repeat(LEGAL_SECTION_MAX_BYTES + 1) }), /above the 32 KB limit/);

  const nested = folder({});
  fs.mkdirSync(path.join(nested, "legal", "terms.md"));
  refused(nested, /legal\/terms\.md is not a file/);

  const secret = path.join(root, "secret.txt");
  fs.writeFileSync(secret, "not theirs");
  const linked = folder({});
  fs.symlinkSync(secret, path.join(linked, "legal", "privacy.md"));
  refused(linked, /legal\/privacy\.md is not a file/);

  const outer = path.join(root, "linked-folder");
  fs.mkdirSync(outer);
  fs.symlinkSync(path.join(folder({ "privacy.md": "x" }), "legal"), path.join(outer, "legal"));
  refused(outer, /apps\/notes-0a1b2c3d\/legal is a symbolic link/);
});
