/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * "in 52 minutes" / "3 days ago": enough for an admin to judge freshness.
 *
 * It reads the clock, so a component renders it on the client only, through
 * `useClientValue` (./use-client-value.ts), or the server's pass and the
 * browser's disagree.
 */
export function formatRelative(epochMs: number): string {
  const deltaMin = Math.round((epochMs - Date.now()) / 60000);
  const abs = Math.abs(deltaMin);
  const unit =
    abs < 1
      ? "just now"
      : abs < 60
        ? `${abs} min`
        : abs < 1440
          ? `${Math.round(abs / 60)} hr`
          : `${Math.round(abs / 1440)} days`;
  if (unit === "just now") return unit;
  return deltaMin >= 0 ? `in ${unit}` : `${unit} ago`;
}
