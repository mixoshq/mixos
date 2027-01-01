/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * How many pinned apps fit in the menu bar, and whether the rest go under
 * More. With no room even for More, as on a phone, neither shows: the Apps
 * menu beside them lists every app.
 *
 * `available` is Infinity until the bar has been measured. Zero means what it
 * says: no room.
 */
export function fitPinnedApps(
  widths: number[],
  available: number,
  moreWidth: number,
  gap: number,
): { count: number; more: boolean } {
  const all = { count: widths.length, more: false };
  if (widths.length === 0 || !Number.isFinite(available)) return all;
  const total = widths.reduce((sum, w) => sum + w, 0) + (widths.length - 1) * gap;
  if (total <= available) return all;
  if (moreWidth > available) return { count: 0, more: false };

  const room = available - moreWidth - gap;
  let used = 0;
  let count = 0;
  for (const width of widths) {
    const next = used + (count > 0 ? gap : 0) + width;
    if (next > room) break;
    used = next;
    count++;
  }
  return { count, more: true };
}
