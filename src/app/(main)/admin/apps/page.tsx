/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { dialogTabFromParam } from "@/components/admin/app-dialog-tabs";
import { Suspense } from "react";
import Link from "next/link";
import { ExternalLink, Store } from "lucide-react";
import { appRegistry } from "@/generated/app-registry";
import { requireReadOnlySession } from "@/lib/auth/session";
import { docsUrl } from "@/lib/docs";
import { adminForPage } from "@/lib/apps/access";
import AdminsOnly from "@/components/admin/admins-only";
import { installEnabled } from "@/lib/repository/policy";
import { getAppGrantCounts, getAppTableCounts } from "@/lib/apps/admin-actions";
import { getAppActiveMap, getAppBuildStatus } from "@/lib/apps/access";
import { getMissingTenantConfigConnectors } from "@/lib/apps/connector-gates";
import { getAppTrust } from "@/lib/apps/app-review";
import { getOpenAnomalies } from "@/lib/apps/detection";
import { getCapabilityStatus, getExpiredWrites } from "@/lib/apps/capability-approvals";
import AppRegistryList from "@/components/admin/app-registry-list";
import AppsNotInBuild from "@/components/admin/apps-not-in-build";
import BrandConflicts from "@/components/admin/brand-conflicts";
import ProposedPullRequests from "@/components/admin/github/proposed-pull-requests";
import { proposalTarget } from "@/lib/github/propose";
import PendingInstalls from "@/components/admin/pending/pending-installs";
import RegistryNotices from "@/components/admin/registry-notices";
import { getActiveTheme } from "@/lib/themes/active";

export default async function AppsAdminPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  // A link to one app's details, on a tab: /admin/apps?app=<slug>&tab=reach.
  const query = await searchParams;
  const openSlug = typeof query.app === "string" && appRegistry.some((a) => a.slug === query.app) ? query.app : null;
  const session = await requireReadOnlySession();
  if (!(await adminForPage(session))) return <AdminsOnly />;

  // Who actually holds each app. One scan for the whole page — see
  // getAppGrantCounts.
  const grantCountsBySlug = await getAppGrantCounts();
  // Live table counts for the tile pills. One RPC for the registry — see
  // getAppTableCounts.
  const tableCountsBySlug = await getAppTableCounts();
  const activeBySlug = await getAppActiveMap();
  // Apps the release step kept after they left the build, apps it brought back
  // with different code, and apps that replace a different extension under
  // their slug. See getAppBuildStatus.
  const buildStatus = await getAppBuildStatus();
  const { theme } = await getActiveTheme();
  // Each Registry app's provenance, and whether an admin here reviewed the
  // code it runs (lib/apps/app-review.ts). Local apps aren't in it.
  const trustBySlug = await getAppTrust(appRegistry.map((a) => a.slug));
  // What detection raised and nobody has marked as expected
  // (lib/apps/detection.ts), on each app's tile and in one notice above them.
  const anomaliesBySlug = await getOpenAnomalies();
  const unusual = appRegistry.filter((a) => (anomaliesBySlug[a.slug]?.length ?? 0) > 0);
  // What each app asks for beyond what an admin approved, and what they
  // turned off (lib/apps/capability-approvals.ts); and write access the
  // cron tick took away after 90 days unused.
  const capabilitiesBySlug = await getCapabilityStatus(appRegistry.map((a) => a.slug));
  const expiredWrites = (await getExpiredWrites()).filter((e) => appRegistry.some((a) => a.slug === e.app));
  // On a built deployment with the GitHub App linked, Remove offers a pull
  // request instead; from what is stored, without asking GitHub on every render.
  const proposal = await proposalTarget("app");

  // Precompute the missing-connector map once per page load. Shown here as a
  // warning only — it is not a gate on this page any more. An app that needs a
  // connector that isn't ready still exists and is still valid; what it cannot
  // do is be activated or granted to anyone, which the shared actions enforce
  // (src/lib/apps/admin-actions.ts, src/lib/apps/grant-actions.ts). For
  // display, so the page still renders when the connector switch can't be
  // read; those actions read it again, and refuse.
  const missingEntries = await Promise.all(
    appRegistry.map(
      async (app) =>
        [
          app.slug,
          await getMissingTenantConfigConnectors(app.slug, { forDisplay: true }),
        ] as const,
    ),
  );
  const missingConnectorsBySlug = Object.fromEntries(missingEntries);

  return (
    <div>
      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between lg:gap-0">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Apps</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Every app in this repository, validated at build time. Grant an app
            to people from its Access tab, under Details, or in{" "}
            <Link href="/admin/users" className="underline underline-offset-2">
              Users
            </Link>{" "}
            to make it available to them.
          </p>
        </div>
        {/*
          Two actions, and the order is the point: Browse reaches the mixos.org
          repository, which is where an admin who wants a app they do not
          have goes first. The docs are for the case where nobody has built it
          yet, so they keep the brand fill and the second position rather than
          competing with the action most visits to this page want. They open on
          mixos.org in a new tab, where the guides are published.

          Browse is absent when installing this kind is turned off
          (lib/repository/policy.ts); the page it leads to is a 404 then anyway.
        */}
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {installEnabled("app") && (
            <Link
              href="/admin/apps/browse"
              className="inline-flex items-center gap-2 rounded-lg border border-border px-4 py-2 text-sm font-medium text-foreground shadow-sm hover:bg-muted"
            >
              <Store className="h-4 w-4" aria-hidden />
              Browse Apps
            </Link>
          )}
          <a
            href={docsUrl("extending/apps")}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-brand-foreground shadow-sm hover:bg-brand/90"
          >
            How to create an app
            <ExternalLink className="h-4 w-4" aria-hidden />
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </div>
      </div>
      <RegistryNotices kind="app" />
      {unusual.length > 0 && (
        <div
          role="status"
          className="mb-4 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-foreground"
        >
          <p className="font-medium">
            Unusual activity in {unusual.length === 1 ? "1 app" : `${unusual.length} apps`}:{" "}
            {unusual.map((a) => a.name).join(", ")}.
          </p>
          <p className="mt-0.5 text-muted-foreground">
            Each tile says what was seen. Deactivate an app to stop all of its code at once, or mark what you
            recognise as expected.
          </p>
        </div>
      )}
      {expiredWrites.length > 0 && (
        <div role="status" className="mb-4 rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground">
          <p className="font-medium">Write access taken away after 90 days unused:</p>
          <p className="mt-0.5 text-muted-foreground">
            {expiredWrites
              .map((e) => `${appRegistry.find((a) => a.slug === e.app)?.name ?? e.app} through ${e.connector}`)
              .join(", ")}
            . To give it back, open the connector under Administration → Connectors, then the app&apos;s Limits in its
            Reach section, and remove its limits.
          </p>
        </div>
      )}
      <PendingInstalls kind="app" />
      {/* Read from GitHub: the rest of the page doesn't wait for it. */}
      <Suspense fallback={null}>
        <ProposedPullRequests kind="app" />
      </Suspense>
      <BrandConflicts
        apps={appRegistry}
        activeBySlug={activeBySlug}
        themeBranding={theme.branding}
      />
      <AppRegistryList
        apps={appRegistry}
        open={openSlug ? { slug: openSlug, tab: dialogTabFromParam(query.tab) } : null}
        missingConnectorsBySlug={missingConnectorsBySlug}
        grantCountsBySlug={grantCountsBySlug}
        tableCountsBySlug={tableCountsBySlug}
        activeBySlug={activeBySlug}
        returnedChangedBySlug={buildStatus.returnedChanged}
        needsGrantsBySlug={buildStatus.needsGrants}
        replacedBySlug={buildStatus.replaced}
        trustBySlug={trustBySlug}
        anomaliesBySlug={anomaliesBySlug}
        capabilitiesBySlug={capabilitiesBySlug}
        proposal={proposal}
      />
      <AppsNotInBuild
        apps={buildStatus.notInBuild}
        grantCountsBySlug={grantCountsBySlug}
      />
    </div>
  );
}
