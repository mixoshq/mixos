/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

"use client";

/**
 * A Registry app's page where its code runs in a runner (Item 5b): loaded and
 * rendered in the browser only, after hydration, so none of its code runs in
 * the server process, as a server render of even a client page would. Its
 * data comes from its routes, which run in its runner.
 */

import { useEffect, useState, type ComponentType } from "react";
import { clientPageLoaders } from "@/generated/app-page-client-loaders";

export function BrowserOnlyAppPage({ pageKey }: { pageKey: string }) {
  const [Page, setPage] = useState<ComponentType | null>(null);
  const [failed, setFailed] = useState(false);
  const load = clientPageLoaders[pageKey];

  useEffect(() => {
    if (!load) return;
    let live = true;
    load()
      .then((mod) => {
        if (live) setPage(() => mod.default);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [load]);

  if (failed || !load) {
    return <p className="p-6 text-sm text-muted-foreground">This page couldn&apos;t be loaded.</p>;
  }
  if (!Page) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-sm text-muted-foreground" role="status">
        Loading…
      </div>
    );
  }
  return <Page />;
}
