/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import assert from "node:assert/strict";
import { test } from "node:test";
import { fitPinnedApps } from "./menu-bar-fit";

const MORE = 60;
const GAP = 2;
const fit = (available: number, widths = [80, 80, 80]) => fitPinnedApps(widths, available, MORE, GAP);

test("every pinned app shows when they fit, to the pixel", () => {
  assert.deepEqual(fit(244), { count: 3, more: false });
  assert.deepEqual(fit(1000), { count: 3, more: false });
  assert.deepEqual(fit(0, []), { count: 0, more: false });
});

test("the ones that don't fit go under More, which has its own room", () => {
  assert.deepEqual(fit(243), { count: 2, more: true });
  assert.deepEqual(fit(142), { count: 1, more: true });
  assert.deepEqual(fit(141), { count: 0, more: true });
  assert.deepEqual(fit(MORE), { count: 0, more: true });
});

test("with no room for More, nothing is drawn over the icons beside it", () => {
  assert.deepEqual(fit(MORE - 1), { count: 0, more: false });
  assert.deepEqual(fit(0), { count: 0, more: false });
});

test("before the bar is measured, every app counts as fitting", () => {
  assert.deepEqual(fit(Number.POSITIVE_INFINITY), { count: 3, more: false });
});
