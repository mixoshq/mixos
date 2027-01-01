/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import Link from "next/link";
import { cn } from "@/lib/utils";
import { LEGAL_PAGES, LEGAL_PAGE_TITLES } from "@/lib/legal/types";

/**
 * Links to the Privacy Policy and the Terms of Service, for the foot of a
 * signed-out screen. The caller renders it only while the pages are published
 * (`legalPagesPublished()`), and gives it the colour of the ground it is on.
 */
export default function LegalLinks({ className }: { className?: string }) {
  return (
    <nav aria-label="Legal" className={cn("flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs", className)}>
      {LEGAL_PAGES.map((page) => (
        <Link key={page} href={`/${page}`} className="rounded-sm underline-offset-2 hover:underline">
          {LEGAL_PAGE_TITLES[page]}
        </Link>
      ))}
    </nav>
  );
}
