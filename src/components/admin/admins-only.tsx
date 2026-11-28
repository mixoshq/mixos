/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import Link from "next/link";
import { ShieldCheck } from "lucide-react";

/**
 * What an admin page shows anyone who isn't an admin (adminForPage in
 * src/lib/apps/access.ts): that it's for admins, and where their own apps
 * are. Nothing of the page's own content is read for them.
 */
export default function AdminsOnly() {
  return (
    <div className="mx-auto max-w-lg py-16 text-center">
      <ShieldCheck aria-hidden className="mx-auto h-8 w-8 text-muted-foreground" />
      <h1 className="mt-3 text-xl font-semibold text-foreground">Only admins can open this page</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Admins add apps and connectors to this instance and decide who gets each app. The apps you
        have are in your App Manager.
      </p>
      <Link
        href="/apps"
        className="mt-4 inline-block text-sm font-medium text-primary underline underline-offset-2 hover:no-underline"
      >
        Open App Manager
      </Link>
    </div>
  );
}
