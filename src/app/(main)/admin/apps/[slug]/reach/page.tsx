/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { redirect } from "next/navigation";

/**
 * Where an app's Reach page was. Everything it showed is in the Reach tab of
 * the app's details on Admin > Apps, so a link or a bookmark to it opens that
 * tab. The apps page checks that the person is an admin.
 */
export default async function AppReachRedirect({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  redirect(`/admin/apps?app=${encodeURIComponent(slug)}&tab=reach`);
}
