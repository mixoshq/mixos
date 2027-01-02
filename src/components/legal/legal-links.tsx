/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import Link from "next/link";
import { cn } from "@/lib/utils";
import { HOME_PATH } from "@/lib/home/types";
import { LEGAL_PAGES, LEGAL_PAGE_TITLES } from "@/lib/legal/types";

/**
 * Links to the Privacy Policy and the Terms of Service, for the foot of a
 * signed-out screen. The caller renders it only while the pages are published
 * (`legalPagesPublished()`), and gives it the colour of the ground it is on.
 * `home` adds the home page, while that is published too (`homePagePublished()`).
 */
export default function LegalLinks({ className, home = false }: { className?: string; home?: boolean }) {
  return (
    <nav aria-label="Legal" className={cn("flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs", className)}>
      {home && (
        <Link href={HOME_PATH} className="rounded-sm underline-offset-2 hover:underline">
          About
        </Link>
      )}
      {LEGAL_PAGES.map((page) => (
        <Link key={page} href={`/${page}`} className="rounded-sm underline-offset-2 hover:underline">
          {LEGAL_PAGE_TITLES[page]}
        </Link>
      ))}
    </nav>
  );
}
