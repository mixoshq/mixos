/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** scripts/home-sections.ts: an app's home.md. Each test writes a folder of its own. */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HOME_SECTION_MAX_BYTES } from "../src/lib/home/types";
import { readHomeSection } from "./home-sections";
import { FatalManifestError } from "./manifest-errors";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "mixos-home-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));
let folders = 0;

function folder(text?: string): string {
  const dir = path.join(root, `x-${folders++}`);
  fs.mkdirSync(dir);
  if (text !== undefined) fs.writeFileSync(path.join(dir, "home.md"), text);
  return dir;
}

const OF = { slug: "notes-0a1b2c3d", name: "Notes", tagline: "Keep track" };

test("no file is no section, and a file is read under the manifest's name", () => {
  assert.equal(readHomeSection(folder(), OF), null);
  assert.deepEqual(readHomeSection(folder("Notes keeps notes.\r\n\r\n### How\n"), OF), {
    ...OF,
    text: "Notes keeps notes.\n\n### How",
  });
});

test("a file that breaks a rule is refused, naming it", () => {
  const refused = (text: string, message: RegExp) =>
    assert.throws(
      () => readHomeSection(folder(text), OF),
      (err) => err instanceof FatalManifestError && message.test(err.message),
    );
  refused(" \n", /^apps\/notes-0a1b2c3d\/home\.md is empty/);
  refused("## Sign in here", /line 1 is a heading above "###"/);
  refused("![](https://tracker.example/x.png)", /line 1 has an image/);
  refused("<b>Hi</b>", /line 1 has an HTML tag/);
  refused("x".repeat(HOME_SECTION_MAX_BYTES + 1), /above the 16 KB limit/);
});
