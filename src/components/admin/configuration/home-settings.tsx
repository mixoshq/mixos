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
import { saveHomePage, takeDownHomePage } from "@/lib/home/actions";
import type { HomeContributor } from "@/lib/home/server";
import { HOME_HEADLINE_MAX_LENGTH, HOME_INTRO_MAX_LENGTH, type HomeSettings } from "@/lib/home/settings";
import { HOME_PATH } from "@/lib/home/types";

export interface HomeView {
  settings: HomeSettings;
  contributors: HomeContributor[];
  /** The page links to the legal pages only once they're published. */
  legalPublished: boolean;
}

/** Admin > Configuration > Home page: what a visitor with no account can read. */
export default function HomeSettingsSection({ view }: { view: HomeView }) {
  const { settings, contributors } = view;
  const router = useRouter();
  const { show } = useToast();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [headline, setHeadline] = useState(settings.headline);
  const [intro, setIntro] = useState(settings.intro);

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

  return (
    <div className="space-y-6 md:max-w-3xl">
      <h2 className="text-lg font-semibold text-foreground">Home page</h2>
      <Card>
        <CardHeader
          title="Public home page"
          description="One public page that says what this site is for. Services such as Google ask for one, besides the sign-in page, before they approve an app."
        />
        <CardBody className="space-y-5">
          {settings.published ? (
            <Notice tone="success" title="Published">
              Anyone can read{" "}
              <Link href={HOME_PATH} target="_blank" className="underline underline-offset-2">
                {HOME_PATH}
              </Link>
              .
            </Notice>
          ) : (
            <Notice tone="info" title="Not published yet">
              Nobody can see this page until you publish it.
            </Notice>
          )}
          {!view.legalPublished && (
            <Notice tone="warning" title="Your Privacy Policy isn't published">
              This page links to it once it is. Publish it under Legal pages, below: Google asks for both.
            </Notice>
          )}

          <Field label="Headline" required hint="{name} is filled in with this site's name.">
            {(f) => (
              <Input {...f} value={headline} maxLength={HOME_HEADLINE_MAX_LENGTH} onChange={(e) => setHeadline(e.target.value)} />
            )}
          </Field>
          <Field label="Introduction" required hint="A sentence or two: who this is for, and what it does for them.">
            {(f) => (
              <Textarea {...f} rows={4} value={intro} maxLength={HOME_INTRO_MAX_LENGTH} onChange={(e) => setIntro(e.target.value)} />
            )}
          </Field>

          <div>
            <p className="text-sm font-medium text-foreground">Added by your apps</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Each one describes itself under your introduction while it&apos;s active. So visitors can tell that you use
              it.
            </p>
            {contributors.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">None of yours describes itself.</p>
            ) : (
              <ul className="mt-2 divide-y divide-border rounded-md border border-border">
                {contributors.map((c) => (
                  <li key={c.slug} className="flex flex-wrap items-center justify-between gap-x-4 px-3 py-2 text-sm">
                    <span className="text-foreground">{c.name}</span>
                    <span className="text-xs text-muted-foreground">{c.on ? "Shown" : "Off, so not shown"}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {error && <Notice tone="danger">{error}</Notice>}
          <div className="flex justify-end gap-2">
            {settings.published && (
              <Button
                size="sm"
                variant="ghost"
                disabled={pending}
                onClick={() => run(takeDownHomePage, "The home page is down. Your text is kept.")}
              >
                Take down
              </Button>
            )}
            <Button
              size="sm"
              variant="primary"
              busy={pending}
              busyLabel="Saving…"
              onClick={() =>
                run(
                  () => saveHomePage({ headline, intro }),
                  settings.published ? "Home page saved." : "The home page is public now.",
                )
              }
            >
              {settings.published ? "Save" : "Publish"}
            </Button>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
