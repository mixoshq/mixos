/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The tabs of an app's details dialog (./app-details-dialog.tsx), apart from
 * it so the server's apps page can read one from the URL:
 * `/admin/apps?app=<slug>&tab=reach` opens that app's dialog on Reach. Plain,
 * so both the page and the dialog import it.
 */

export type DialogTab = "overview" | "access" | "settings" | "wiring" | "connectors" | "mcp" | "database" | "remixes";

/** A tab as a URL names it: its label, lowercased, or its key. */
const BY_NAME: Record<string, DialogTab> = {
  overview: "overview",
  access: "access",
  settings: "settings",
  hooks: "wiring",
  wiring: "wiring",
  reach: "connectors",
  connectors: "connectors",
  mcp: "mcp",
  database: "database",
  remixes: "remixes",
};

/** The tab a URL's `tab` names, or Overview. */
export function dialogTabFromParam(param: string | string[] | undefined): DialogTab {
  const name = (Array.isArray(param) ? param[0] : param)?.toLowerCase();
  return (name && Object.hasOwn(BY_NAME, name) ? BY_NAME[name] : undefined) ?? "overview";
}
