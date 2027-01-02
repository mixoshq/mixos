/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import HomePageView from "@/components/home/home-page";
import { getMenuBarLogo } from "@/lib/branding/resolve";
import { homePageContent } from "@/lib/home/server";
import { legalPagesPublished } from "@/lib/legal/server";

/** What it says depends on settings and on which apps are on, so never at build time. */
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const content = await homePageContent();
  if (!content) return {};
  return { title: { absolute: content.name }, description: content.intro };
}

/** Public, and the same to everyone: it never looks at a session. A 404 until an admin publishes. */
export default async function HomePage() {
  const content = await homePageContent();
  if (!content) notFound();
  const [logo, legalLinks] = await Promise.all([getMenuBarLogo(), legalPagesPublished()]);
  return <HomePageView content={content} logo={logo} legalLinks={legalLinks} />;
}
