/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import Notice from "@/components/ui/notice";
import { useToast } from "@/components/ui/toast";
import type { ConfigurationResult } from "@/lib/admin/configuration-actions";
import { saveLegalPages, takeDownLegalPages } from "@/lib/legal/actions";
import type { LegalContributor } from "@/lib/legal/server";
import { LEGAL_TEXT_MAX_LENGTH, type LegalSettings } from "@/lib/legal/settings";
import { STARTER_TEXT } from "@/lib/legal/starter";
import { LEGAL_PAGES, LEGAL_PAGE_TITLES, type LegalPage } from "@/lib/legal/types";

export interface LegalView {
  settings: LegalSettings;
  contributors: LegalContributor[];
  /** Today, for a first effective date: the server's, so the two renders agree. */
  today: string;
}

/**
 * Admin > Configuration > Legal pages: the Privacy Policy and Terms of
 * Service. Publishing is an admin's act, with the texts in front of them
 * (src/lib/legal/settings.ts says why); after that the same button saves.
 */
export default function LegalSettingsSection({ view }: { view: LegalView }) {
  const { settings } = view;
  const router = useRouter();
  const { show } = useToast();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [organization, setOrganization] = useState(settings.organization);
  const [email, setEmail] = useState(settings.email);
  const [effectiveDate, setEffectiveDate] = useState(settings.effectiveDate || view.today);
  const [text, setText] = useState<Record<LegalPage, string>>({
    privacy: settings.privacy ?? STARTER_TEXT.privacy,
    terms: settings.terms ?? STARTER_TEXT.terms,
  });

  function run(act: () => Promise<ConfigurationResult>, done: string) {
    setError(null);
    start(async () => {
      const result = await act();
      if (result.ok) {
        show("success", done);
        router.refresh();
      } else {
        setError(result.error);
      }
    });
  }

  const publish = () =>
    run(
      () => saveLegalPages({ organization, email, effectiveDate, ...text }),
      settings.published ? "Legal pages saved." : "Both pages are public now.",
    );

  return (
    <div className="space-y-6 md:max-w-3xl">
      <h2 className="text-lg font-semibold text-foreground">Legal pages</h2>
      <Card>
        <CardHeader
          title="Privacy Policy and Terms of Service"
          description="Two public pages, linked from the sign-in page and the account menu. Services such as Google ask for their addresses before they approve an app."
        />
        <CardBody className="space-y-5">
          {settings.published ? (
            <Notice tone="success" title="Published">
              Anyone can read{" "}
              {LEGAL_PAGES.map((page, i) => (
                <span key={page}>
                  {i > 0 && " and "}
                  <Link href={`/${page}`} target="_blank" className="underline underline-offset-2">
                    /{page}
                  </Link>
                </span>
              ))}
              .
            </Notice>
          ) : (
            <Notice tone="info" title="Not published yet">
              Nobody can see these pages until you publish them. The text below is a starting point, not legal advice:
              read it, and change what isn&apos;t true for you.
            </Notice>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Organization" required hint="Who runs this site: a company, or your own name.">
              {(f) => <Input {...f} value={organization} maxLength={200} onChange={(e) => setOrganization(e.target.value)} />}
            </Field>
            <Field label="Contact email" required hint="Shown on both pages.">
              {(f) => <Input {...f} type="email" value={email} maxLength={254} onChange={(e) => setEmail(e.target.value)} />}
            </Field>
            <Field label="Effective date" required hint="Change it when you change what the pages say.">
              {(f) => <Input {...f} type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />}
            </Field>
          </div>

          {LEGAL_PAGES.map((page) => (
            <div key={page} className="space-y-2">
              <Field
                label={LEGAL_PAGE_TITLES[page]}
                hint="Markdown. {organization}, {email} and {name} are filled in for you."
              >
                {(f) => (
                  <Textarea
                    {...f}
                    rows={12}
                    maxLength={LEGAL_TEXT_MAX_LENGTH}
                    value={text[page]}
                    onChange={(e) => setText((all) => ({ ...all, [page]: e.target.value }))}
                  />
                )}
              </Field>
              {text[page].trim() !== STARTER_TEXT[page].trim() && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => setText((all) => ({ ...all, [page]: STARTER_TEXT[page] }))}
                >
                  Go back to the starter text
                </Button>
              )}
            </div>
          ))}

          <Contributors contributors={view.contributors} />

          {error && <Notice tone="danger">{error}</Notice>}
          <div className="flex justify-end gap-2">
            {settings.published && (
              <Button
                size="sm"
                variant="ghost"
                disabled={pending}
                onClick={() => run(takeDownLegalPages, "Both pages are down. Your text is kept.")}
              >
                Take down
              </Button>
            )}
            <Button size="sm" variant="primary" busy={pending} busyLabel="Saving…" onClick={publish}>
              {settings.published ? "Save" : "Publish"}
            </Button>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}

/** What apps and connectors add, which an admin can't edit here but should know is public. */
function Contributors({ contributors }: { contributors: LegalContributor[] }) {
  return (
    <div>
      <p className="text-sm font-medium text-foreground">Added by your apps and connectors</p>
      <p className="mt-0.5 text-xs text-muted-foreground">
        Each one writes its own section, shown under your text while it&apos;s on. So visitors can tell which of these
        you use.
      </p>
      {contributors.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">None of yours adds a section.</p>
      ) : (
        <ul className="mt-2 divide-y divide-border rounded-md border border-border">
          {contributors.map((c) => (
            <li key={`${c.kind}:${c.slug}`} className="flex flex-wrap items-center justify-between gap-x-4 px-3 py-2 text-sm">
              <span className="text-foreground">{c.name}</span>
              <span className="text-xs text-muted-foreground">
                {c.on ? c.pages.map((page) => LEGAL_PAGE_TITLES[page]).join(" and ") : "Off, so not shown"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
