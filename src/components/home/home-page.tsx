/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import Image from "next/image";
import Link from "next/link";
import LegalLinks from "@/components/legal/legal-links";
import { Markdown } from "@/components/ui/markdown";
import { fitLogo, type LogoBox } from "@/lib/branding/fit";
import type { BrandLogo } from "@/lib/branding/types";
import type { HomePageContent } from "@/lib/home/server";
import type { HomeSection } from "@/lib/home/types";

const LOGO_BOX: LogoBox = { height: 32, maxWidth: 160 };

const SIGN_IN =
  "inline-flex items-center justify-center rounded-md font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent";

/**
 * The home page: the install's name and mark, the admin's headline and
 * introduction, then each active app that describes itself.
 *
 * "Sign in" goes to `/`, which is the dashboard for someone already signed in
 * and the sign-in page for anyone else.
 */
export default function HomePageView({
  content,
  logo,
  legalLinks,
}: {
  content: HomePageContent;
  logo: BrandLogo | null;
  /** The Privacy Policy and Terms of Service are published. */
  legalLinks: boolean;
}) {
  const mark = logo ? fitLogo(logo, LOGO_BOX) : null;
  return (
    <div className="flex min-h-screen flex-col">
      <div className="bg-brand text-brand-foreground">
        <header className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-6 py-4">
          <p className="flex min-w-0 items-center gap-2.5">
            {mark && <Image src={mark.src} alt="" width={mark.width} height={mark.height} priority />}
            <span className="truncate font-heading text-lg font-bold">{content.name}</span>
          </p>
          <Link href="/" className={`${SIGN_IN} h-10 shrink-0 border border-white/30 px-4 text-sm hover:bg-white/10`}>
            Sign in
          </Link>
        </header>
        <div className="mx-auto max-w-5xl px-6 pb-16 pt-12 sm:pb-24 sm:pt-20">
          <h1 className="max-w-3xl text-balance font-heading text-4xl font-bold tracking-tight sm:text-5xl">
            {content.headline}
          </h1>
          <p className="mt-5 max-w-2xl whitespace-pre-line text-lg">{content.intro}</p>
          <Link href="/" className={`${SIGN_IN} mt-8 h-11 bg-brand-foreground px-6 text-base text-brand hover:bg-brand-foreground/90`}>
            Sign in
          </Link>
        </div>
      </div>

      <main className="mx-auto w-full max-w-5xl flex-1 px-6">
        {content.sections.map((section) => (
          <AppSection key={section.slug} section={section} />
        ))}
        {legalLinks && (
          <section className="border-t border-border py-12 first:border-t-0">
            <h2 className="text-xl font-semibold text-foreground">Your information</h2>
            <p className="mt-2 max-w-2xl text-muted-foreground">
              The{" "}
              <Link href="/privacy" className="underline underline-offset-2 hover:text-foreground">
                Privacy Policy
              </Link>{" "}
              says what {content.name} collects, what it&apos;s used for, who it&apos;s shared with and how to have it
              deleted.
            </p>
          </section>
        )}
      </main>

      {legalLinks && (
        <footer className="border-t border-border px-6 py-6">
          <LegalLinks className="text-muted-foreground" />
        </footer>
      )}
    </div>
  );
}

/** One app: what it is on the left, in the manifest's words, and its own text beside it. */
function AppSection({ section }: { section: HomeSection }) {
  return (
    <section className="grid gap-x-12 gap-y-6 border-t border-border py-12 first:border-t-0 md:grid-cols-[16rem_1fr]">
      <div>
        <h2 className="text-xl font-semibold text-foreground">{section.name}</h2>
        {section.tagline && <p className="mt-1 text-sm text-muted-foreground">{section.tagline}</p>}
      </div>
      {/* The page is read by strangers, so its text is a step larger than in an app, with wrapped bullets lined up. */}
      <Markdown className="[&_h3]:mt-8 [&_h3]:text-base [&_h3]:first:mt-0 [&_li]:text-base [&_p]:text-base [&_ul]:list-outside [&_ul]:space-y-2 [&_ul]:pl-5">
        {section.text}
      </Markdown>
    </section>
  );
}
