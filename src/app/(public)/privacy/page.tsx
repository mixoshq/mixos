/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import type { Metadata } from "next";
import LegalPageView from "@/components/legal/legal-page";

/** What it says depends on settings and on which apps are on, so never at build time. */
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Privacy Policy", description: "Privacy Policy" };

export default function PrivacyPage() {
  return <LegalPageView page="privacy" />;
}
