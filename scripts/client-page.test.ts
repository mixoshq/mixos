/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Which app pages are client components (isClientModule, ./generate-project-registry.ts). */

import { test } from "node:test";
import assert from "node:assert/strict";
import { isClientModule } from "./generate-project-registry";

test("a page whose first statement is the directive is a client page, comments before it or not", () => {
  assert.equal(isClientModule(`"use client";\nexport default function Main() {}`), true);
  assert.equal(isClientModule(`'use client'\nexport default function Main() {}`), true);
  assert.equal(
    isClientModule(`/* This Source Code Form is subject to the terms of the Mozilla Public\n * License */\n\n// a note\n"use client";\nexport default 1;`),
    true,
  );
});

test("a directive after an import, or none at all, is a server page", () => {
  assert.equal(isClientModule(`import x from "y";\n"use client";\nexport default x;`), false);
  assert.equal(isClientModule(`export default async function Main() { return null; }`), false);
  assert.equal(isClientModule(`// "use client" in a comment\nexport default 1;`), false);
});
