/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { createElement, type ComponentType } from "react";
import { clientPages, pageLoaders } from "@/generated/app-page-loaders";
import { BrowserOnlyAppPage } from "@/components/apps/browser-only-page";
import { appIsolation } from "@/lib/runners/app-runners";

function pageKey(slug: string, pathSegments: string[]): string {
  const pagePath = pathSegments.length > 0 ? pathSegments.join("/") + "/" : "";
  return `${slug}/pages/${pagePath}Main`;
}

/** Whether the app has a page at this path, without loading it. */
export function hasAppPage(slug: string, pathSegments: string[]): boolean {
  return pageLoaders[pageKey(slug, pathSegments)] !== undefined;
}

export async function loadAppPage(
  slug: string,
  pathSegments: string[]
): Promise<ComponentType | null> {
  const key = pageKey(slug, pathSegments);

  const loader = pageLoaders[key];
  if (!loader) return null;

  // A Registry app whose code runs in its runner: its page module is never
  // imported here. A client page loads in the browser only; a server page
  // can't run on this host at all, and says so (Item 5b, decision 1).
  if (appIsolation(slug).on) {
    if (clientPages.has(key)) {
      const IsolatedPage = () => createElement(BrowserOnlyAppPage, { pageKey: key });
      return IsolatedPage;
    }
    const RefusedPage = () =>
      createElement(
        "p",
        { className: "p-6 text-sm text-muted-foreground" },
        "This page can't open on this host: a page from a Registry app must be a client page (\"use client\") where apps run isolated. Ask its publisher for an update.",
      );
    return RefusedPage;
  }

  try {
    const mod = await loader();
    return mod.default;
  } catch (err) {
    console.error(`[loadAppPage] Failed to load ${key}:`, err);
    return null;
  }
}
