/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import Link from "next/link";
import { notFound } from "next/navigation";
import { Markdown } from "@/components/ui/markdown";
import { homePagePublished } from "@/lib/home/server";
import { HOME_PATH } from "@/lib/home/types";
import { legalPageContent } from "@/lib/legal/server";
import { LEGAL_PAGE_TITLES, type LegalPage } from "@/lib/legal/types";

/** `2027-01-01` as "January 1, 2027", the same day wherever the server runs. */
function longDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * The Privacy Policy or the Terms of Service: the admin's text, then a section
 * from each app and connector that is on and has one. Public, and the same to
 * everyone: it never looks at a session. A 404 until an admin publishes.
 *
 * Each section stands under its extension's own name, in a heading the page
 * writes, so a reader can tell whose words they are.
 */
export default async function LegalPageView({ page }: { page: LegalPage }) {
  const [content, home] = await Promise.all([legalPageContent(page), homePagePublished()]);
  if (!content) notFound();
  const other: LegalPage = page === "privacy" ? "terms" : "privacy";
  return (
    <div className="mx-auto max-w-3xl px-6 py-12">
      <Link href={home ? HOME_PATH : "/"} className="text-sm font-medium text-muted-foreground hover:text-foreground hover:underline">
        {content.name}
      </Link>
      <main className="mt-6">
        <h1 className="text-3xl font-bold tracking-tight text-foreground">{LEGAL_PAGE_TITLES[page]}</h1>
        <p className="mt-2 text-sm text-muted-foreground">Effective {longDate(content.effectiveDate)}</p>
        <Markdown className="mt-8">{content.main}</Markdown>
        {content.sections.map((section) => (
          <section key={`${section.kind}:${section.slug}`} className="mt-10 border-t border-border pt-8">
            <h2 className="text-lg font-semibold text-foreground">{section.name}</h2>
            <Markdown className="mt-3">{section.text}</Markdown>
          </section>
        ))}
      </main>
      <footer className="mt-12 border-t border-border pt-6 text-sm text-muted-foreground">
        <Link href={`/${other}`} className="hover:text-foreground hover:underline">
          {LEGAL_PAGE_TITLES[other]}
        </Link>
      </footer>
    </div>
  );
}
