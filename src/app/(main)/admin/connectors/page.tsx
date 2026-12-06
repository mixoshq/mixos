/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { Suspense } from "react";
import Link from "next/link";
import { ExternalLink, Store } from "lucide-react";
import { revalidatePath } from "next/cache";
import { requireReadOnlySession } from "@/lib/auth/session";
import { docsUrl } from "@/lib/docs";
import { adminForPage, readAppActiveMap, requireAdmin } from "@/lib/apps/access";
import AdminsOnly from "@/components/admin/admins-only";
import { appRegistry } from "@/generated/app-registry";
import { installEnabled } from "@/lib/repository/policy";
import { connectorRegistry } from "@/generated/connector-registry";
import {
  getConnectorVerification,
  getDecryptedConfig,
  recordConnectorVerified,
  recordConnectorVerifyFailed,
  saveConnectorConfig,
} from "@/lib/connectors/config";
import { registryConfigState, savedFieldKeys } from "@/lib/connectors/status";
import { getUserTokens } from "@/lib/connectors/user-config";
import { getConnectorLog, grantedScopes } from "@/lib/connectors/access";
import { readConnectorLog, readConnectorLogFacets } from "@/lib/connectors/log-actions";
import { getScopeStatus } from "@/lib/connectors/scope-status";
import { getConnectorDependents } from "@/lib/connectors/dependents";
import { getLastMethodCalls, getObservedConnectorCalls } from "@/lib/connectors/observed";
import { connectorReach, type AppNarrowing, type OwnCredentialStatus } from "@/lib/connectors/reach";
import { listConnectorNarrowings, setAppNarrowing } from "@/lib/connectors/app-access";
import { listAppCredentials } from "@/lib/connectors/app-config";
import {
  configureAppCredentials,
  removeAppCredentials,
  testAppCredentials,
} from "@/lib/connectors/app-config-admin";
import { getConnectorsNotInBuild } from "@/lib/connectors/not-in-build";
import { getDisabledConnectors, getReplacedConnectors } from "@/lib/connectors/switch";
import { resetConnector, setConnectorEnabled } from "@/lib/connectors/switch-admin";
import { getWritableConnectors } from "@/lib/connectors/writable";
import { TOKEN_KEYS, redirectUriFor } from "@/lib/connectors/oauth";
import { signInRedirectUriFor } from "@/lib/auth/redirect";
import { runConnectorTest } from "@/lib/connectors/test-connection";
import type { ConnectorTestOutcome } from "@/lib/connectors/test-connection";
import ConnectorRegistryList from "@/components/admin/connector-registry-list";
import ConnectorsNotInBuild from "@/components/admin/connectors-not-in-build";
import PendingInstalls from "@/components/admin/pending/pending-installs";
import ProposedPullRequests from "@/components/admin/github/proposed-pull-requests";
import { proposalTarget } from "@/lib/github/propose";
import RegistryNotices from "@/components/admin/registry-notices";
import { connectorIsolation } from "@/lib/runners/remote-connector";
import { connectorTelemetryProblem, connectorTelemetryRetention } from "@/lib/apps/telemetry-retention";
import { recordAdminAction, redactedKeys } from "@/lib/apps/admin-audit";

/**
 * Outcome of an OAuth round trip, reported as a coarse status by the callback
 * route. Deliberately never the provider's own error text.
 */
const OAUTH_MESSAGES: Record<string, { tone: "ok" | "warn"; text: string }> = {
  connected: { tone: "ok", text: "Connected successfully." },
  denied: { tone: "warn", text: "Authorization was declined at the provider." },
  expired: {
    tone: "warn",
    text: "That authorization link expired before it was used. Start again.",
  },
  state: {
    tone: "warn",
    text: "The authorization response did not match the request. Start again.",
  },
  "exchange-failed": {
    tone: "warn",
    text: "The provider rejected the authorization. Check the client ID and secret, then reconnect.",
  },
  "missing-client": {
    tone: "warn",
    text: "Save the client ID and secret first, then connect.",
  },
  unsupported: { tone: "warn", text: "This connector does not use OAuth." },
  disabled: {
    tone: "warn",
    text: "This connector is disabled. Enable it, then connect.",
  },
};

/**
 * The signed-in admin's own grant for a user-scoped connector, or null. A grant
 * that cannot be read is reported as absent: this page is a status view, and
 * one unreadable row must not take it down.
 */
async function ownGrant(
  userId: string,
  connectorName: string,
): Promise<Record<string, string> | null> {
  try {
    return await getUserTokens(userId, connectorName);
  } catch (err) {
    console.error(`[connectors] ${connectorName}: own grant unreadable:`, err);
    return null;
  }
}

export default async function ConnectorsAdminPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireReadOnlySession();
  const adminUser = await adminForPage(session);
  if (!adminUser) return <AdminsOnly />;
  // On a built deployment with the GitHub App linked, Remove offers a pull
  // request instead; from what is stored, without asking GitHub on every render.
  const proposal = await proposalTarget("connector");

  const params = await searchParams;
  const oauthStatus = typeof params.oauth === "string" ? params.oauth : null;
  const notice = oauthStatus ? OAUTH_MESSAGES[oauthStatus] : undefined;
  // Where connectors run on this host (Item 7b), and why when it isn't isolated.
  const isolation = connectorIsolation();
  // How long connector calls are kept, when its setting isn't what was meant.
  const retentionProblem = connectorTelemetryProblem();
  // Set by the OAuth round trip's return URL, so the admin lands back inside
  // the dialog they left rather than in front of a closed grid.
  const openConnector =
    typeof params.connector === "string" &&
    connectorRegistry.some((c) => c.name === params.connector)
      ? params.connector
      : null;
  // With it, after an app's own Connect: that app's row, opened. Only an app
  // in this build; the dialog finds the row or shows none.
  const openApp =
    openConnector && typeof params.app === "string" && appRegistry.some((a) => a.slug === params.app)
      ? params.app
      : null;

  // Which connectors an admin has turned off, and when: one read for the grid.
  const disabled = await getDisabledConnectors(
    connectorRegistry.map((c) => c.name),
  );
  // Which of them the release step turned off because a different connector
  // took the name. Enabling one needs its name typed.
  const replaced = await getReplacedConnectors(
    connectorRegistry.map((c) => c.name),
  );
  // Which connectors may change data: every one (lib/connectors/writable.ts).
  const writable = await getWritableConnectors(
    connectorRegistry.map((c) => c.name),
  );
  // Which apps an admin has switched on, for each connector's Reach: one read.
  // Null when it can't be read, and then every app counts as running, so the
  // page never shows less reach than there is.
  const active = await readAppActiveMap();
  // What apps called through each connector in the last 30 days. Not awaited:
  // the page streams it to the Reach section, which shows its rows without
  // the calls until it arrives. It resolves null, never rejects, when the
  // table can't be read.
  const observed = getObservedConnectorCalls(connectorRegistry.map((c) => c.name));
  // Each declared method's latest call, for the Methods tab's Last used
  // badges. Streamed the same way, and null the same way.
  const lastCalls = getLastMethodCalls(
    connectorRegistry.map((c) => ({ name: c.name, methods: c.telemetry.map((m) => m.method) })),
  );
  // Connectors this database keeps credentials or connections for that this
  // build doesn't carry, each with Delete data.
  const notInBuild = await getConnectorsNotInBuild(
    connectorRegistry.map((c) => c.name),
  );

  const statuses = await Promise.all(
    connectorRegistry.map(async (c) => {
      // Read once, derive everything from it. registryConfigState() applies the
      // rule HttpConnector.configured uses, so this page and the runtime agree.
      // "A row exists" is not that rule: a three-legged connector whose admin
      // saved a client ID and never pressed Connect would read as Configured
      // while the runtime refused every call.
      const credentials = await getDecryptedConfig(c.name);
      const state = registryConfigState(c, credentials);
      // Which fields hold a value, by key, so the form says "Already saved"
      // only on those. Never the values.
      const savedCredentialKeys = savedFieldKeys(c.credentialFields, credentials);
      // The grant this page reports on. A user-scoped connector's tenant row
      // never holds one — each person's is their own — so the grant an admin
      // can connect, test with and inspect here is their own.
      const grant = c.userScoped
        ? await ownGrant(adminUser.id, c.name)
        : credentials;
      // Whether Test Connection has ever actually succeeded. A separate fact
      // from `state`, which only knows what is stored: a connector can hold a
      // complete, valid-looking credential set that the upstream rejects.
      const verification = await getConnectorVerification(c.name);
      // Three separate facts, kept separate: what the provider granted, and
      // what has actually run. Neither is the other's evidence.
      const access = {
        ...grantedScopes(grant),
        log: await getConnectorLog(c.name),
      };
      // Cached, never fetched during render: a page load must not depend on a
      // third party's docs site being up. The admin refreshes it explicitly.
      const scopeStatus = await getScopeStatus(
        c.name,
        c.userScoped ? adminUser.id : null,
      );
      // Static, from the manifests — no query, and it counts apps that are
      // shipped rather than only those an admin has switched on.
      const dependents = getConnectorDependents(c.name);
      const disabledAt = disabled.get(c.name) ?? null;
      const replacement = replaced.get(c.name) ?? null;
      const changesAllowed = writable.has(c.name);
      // An admin's limits on each app here (lib/connectors/app-access.ts).
      const narrowings = await listConnectorNarrowings(c.name);
      const reach = connectorReach({
        connector: c,
        apps: appRegistry,
        active,
        disabled: disabledAt !== null,
        changesAllowed,
        narrowings,
      });
      // Apps an admin gave their own credentials (lib/connectors/app-config.ts):
      // how far each is set up, never the values. Only a tenant connector
      // that authenticates can have them.
      let ownCredentials: OwnCredentialStatus[] = [];
      if (!c.userScoped && (c.auth?.strategy ?? "none") !== "none") {
        try {
          ownCredentials = (await listAppCredentials(c.name)).map((o) => ({
            appSlug: o.appSlug,
            state: o.credentials === null ? "unreadable" : registryConfigState(c, o.credentials),
            savedKeys: savedFieldKeys(c.credentialFields, o.credentials),
            configuredAt: o.configuredAt,
            configuredBy: o.configuredBy,
            verifiedAt: o.verifiedAt,
            verifiedDetail: o.verifiedDetail,
          }));
        } catch (err) {
          console.error(`[connectors] ${c.name}: could not read apps' own credentials:`, err);
        }
      }

      if (c.auth?.strategy !== "oauth2_authorization_code") {
        let signInRedirectUri: string | null = null;
        if (c.signIn) {
          try {
            signInRedirectUri = signInRedirectUriFor(c.name);
          } catch {
            // No configured origin: the dialog says to set NEXTAUTH_URL.
          }
        }
        return {
          signInRedirectUri,
          ...c,
          state,
          savedCredentialKeys,
          verification,
          access,
          scopeStatus,
          dependents,
          reach,
          ownCredentials,
          disabledAt,
          replacement,
          changesAllowed,
          oauth: null,
        };
      }

      // Only booleans, an expiry timestamp and the declared scopes leave the
      // server — never a token, and never the client secret.
      const expiresRaw = Number(grant?.[TOKEN_KEYS.expiresAt] ?? 0);
      let redirectUri: string | null = null;
      try {
        redirectUri = redirectUriFor(c.name);
      } catch {
        // No configured origin (common in local dev). The admin sees guidance
        // instead of a crashed page.
        redirectUri = null;
      }

      return {
        ...c,
        state,
        savedCredentialKeys,
        verification,
        access,
        scopeStatus,
        dependents,
        reach,
        ownCredentials,
        disabledAt,
        replacement,
        changesAllowed,
        oauth: {
          connected: Boolean(
            grant?.[TOKEN_KEYS.refresh] || grant?.[TOKEN_KEYS.access],
          ),
          expiresAt:
            Number.isFinite(expiresRaw) && expiresRaw > 0 ? expiresRaw : null,
          redirectUri,
          scopes: c.auth.scopes ?? [],
        },
      };
    }),
  );

  /**
   * Save credentials and report whether the connector now HAS a usable set.
   *
   * The boolean is what lets the form give way to the summary only when the
   * save left a usable set. Returning void meant the dialog had to guess:
   * close the form regardless (and hide a save that stored nothing) or
   * re-derive from props that have not been revalidated yet. Neither is
   * knowable on the client; the server just did the write, so it answers.
   */
  async function configureConnector(formData: FormData): Promise<boolean> {
    "use server";
    const connectorName = formData.get("connectorName") as string;
    const connector = connectorRegistry.find((c) => c.name === connectorName);
    if (!connector) return false;

    const credentials: Record<string, string> = {};
    for (const field of connector.credentialFields) {
      const value = formData.get(field.key) as string;
      if (value) credentials[field.key] = value;
    }

    const session = await requireReadOnlySession();
    await requireAdmin(session);
    await saveConnectorConfig(connectorName, credentials, adminUser.id);
    // Which credential KEYS were supplied, never their values.
    await recordAdminAction(
      { id: adminUser.id, email: adminUser.email },
      {
        action: "connector.configure",
        targetType: "connector",
        targetId: connectorName,
        details: { fields: redactedKeys(credentials) },
      },
    );
    revalidatePath("/admin/connectors");

    // Read back what is actually stored rather than trusting the submission:
    // blank fields are skipped above, so an empty form is a legal no-op that
    // must not read as success.
    const stored = await getDecryptedConfig(connectorName);
    return registryConfigState(connector, stored) !== "unconfigured";
  }

  async function testConnector(
    connectorName: string,
  ): Promise<ConnectorTestOutcome> {
    "use server";
    // Re-checked inside the action: a server action is a public endpoint, and
    // the page-level check above does not protect it.
    const session = await requireReadOnlySession();
    const tester = await requireAdmin(session);
    // A user-scoped connector is tested with the tester's own grant.
    const outcome = await runConnectorTest(connectorName, {
      userId: tester.id,
    });
    await recordAdminAction(
      { id: tester.id, email: tester.email },
      {
        action: "connector.test",
        targetType: "connector",
        targetId: connectorName,
        details: { ok: outcome.ok },
      },
    );
    // Both outcomes are kept, for the Verified row: a pass clears an earlier
    // failure, and a failure keeps the last pass, since "it worked on
    // Tuesday" stays true. A connector this build doesn't carry has no row
    // to keep either on.
    if (connectorRegistry.some((c) => c.name === connectorName)) {
      if (outcome.ok) {
        await recordConnectorVerified(connectorName, outcome.detail);
      } else {
        await recordConnectorVerifyFailed(connectorName, outcome);
      }
      revalidatePath("/admin/connectors");
    }
    return outcome;
  }

  /**
   * Give one app its own credentials for a tenant connector, test them, or
   * take them away (lib/connectors/app-config-admin.ts, which audits each).
   * Re-checked here: a server action is a public endpoint.
   */
  async function configureAppConnector(formData: FormData): Promise<boolean> {
    "use server";
    const session = await requireReadOnlySession();
    const admin = await requireAdmin(session);
    const typed: Record<string, string> = {};
    for (const [key, value] of formData.entries()) if (typeof value === "string") typed[key] = value;
    const ok = await configureAppCredentials(
      { id: admin.id, email: admin.email },
      String(formData.get("connectorName") ?? ""),
      String(formData.get("appSlug") ?? ""),
      typed,
    );
    revalidatePath("/admin/connectors");
    revalidatePath("/admin/apps");
    return ok;
  }

  async function testAppConnector(connectorName: string, appSlug: string): Promise<ConnectorTestOutcome> {
    "use server";
    const session = await requireReadOnlySession();
    const tester = await requireAdmin(session);
    const outcome = await testAppCredentials({ id: tester.id, email: tester.email }, connectorName, appSlug);
    if (outcome.ok) revalidatePath("/admin/connectors");
    return outcome;
  }

  /**
   * Narrow one app's reach on a connector, or clear it
   * (lib/connectors/app-access.ts, which audits it as `connector.app.access`).
   */
  async function setAppLimits(connectorName: string, appSlug: string, narrowing: AppNarrowing): Promise<void> {
    "use server";
    const session = await requireReadOnlySession();
    const admin = await requireAdmin(session);
    await setAppNarrowing({ id: admin.id, email: admin.email }, connectorName, appSlug, narrowing);
    revalidatePath("/admin/connectors");
  }

  async function removeAppConnector(connectorName: string, appSlug: string): Promise<void> {
    "use server";
    const session = await requireReadOnlySession();
    const admin = await requireAdmin(session);
    await removeAppCredentials({ id: admin.id, email: admin.email }, connectorName, appSlug);
    revalidatePath("/admin/connectors");
    revalidatePath("/admin/apps");
  }

  /**
   * Disable or Enable. Takes effect on the next request everywhere: the app
   * context, webhooks, OAuth and Test Connection read the switch per request.
   * Credentials are not touched either way. Enabling a connector that replaces
   * a different one needs its name typed, `typedName`.
   */
  async function switchConnector(
    connectorName: string,
    enabled: boolean,
    typedName?: string,
  ): Promise<void> {
    "use server";
    const session = await requireReadOnlySession();
    const admin = await requireAdmin(session);
    await setConnectorEnabled(
      connectorName,
      enabled,
      { id: admin.id, email: admin.email },
      typedName,
    );
    // My Connections lists user-scoped connectors and says when one is off.
    revalidatePath("/admin/connectors");
    revalidatePath("/account/connections");
  }

  /**
   * Reset a disabled connector: forget its saved credentials, the
   * deployment's grant and its verification (lib/connectors/switch-admin.ts,
   * which refuses one that is enabled and audits it).
   */
  async function resetConnectorSetup(connectorName: string): Promise<void> {
    "use server";
    const session = await requireReadOnlySession();
    const admin = await requireAdmin(session);
    await resetConnector(connectorName, { id: admin.id, email: admin.email });
    revalidatePath("/admin/connectors");
  }

  return (
    <div>
      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between lg:gap-0">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Connectors</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Configure the shared credentials apps use to reach outside services
            — each connector is set up once here and used by every app that
            declares it.
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            {isolation.on
              ? "Each connector runs in a process of its own, holding only its own credentials and reaching only the hosts it declares."
              : `Connectors run in the server process: ${isolation.reason}.`}
          </p>
        </div>
        {/*
          Two actions, and the order is the point: Browse reaches the mixos.org
          repository, which is where an admin who wants a connector they do not
          have goes first. The docs are for the case where nobody has built it
          yet, so they keep the brand fill and the second position rather than
          competing with the action most visits to this page want. They open on
          mixos.org in a new tab, where the guides are published.

          Browse is absent when installing this kind is turned off
          (lib/repository/policy.ts); the page it leads to is a 404 then anyway.
        */}
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {installEnabled("connector") && (
            <Link
              href="/admin/connectors/browse"
              className="inline-flex items-center gap-2 rounded-lg border border-border px-4 py-2 text-sm font-medium text-foreground shadow-sm hover:bg-muted"
            >
              <Store className="h-4 w-4" aria-hidden />
              Browse Connectors
            </Link>
          )}
          <a
            href={docsUrl("extending/connectors")}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-brand-foreground shadow-sm hover:bg-brand/90"
          >
            How to create a connector
            <ExternalLink className="h-4 w-4" aria-hidden />
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </div>
      </div>
      <RegistryNotices kind="connector" />
      {retentionProblem && (
        <div role="status" className="mb-4 rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground">
          {retentionProblem}
        </div>
      )}
      {notice && (
        <div
          className={`mb-4 rounded-lg border px-4 py-3 text-sm ${
            notice.tone === "ok"
              ? "border-success/40 bg-success/10 text-foreground"
              : "border-warning/40 bg-warning/10 text-foreground"
          }`}
        >
          {notice.text}
        </div>
      )}
      <PendingInstalls kind="connector" />
      {/* Read from GitHub: the rest of the page doesn't wait for it. */}
      <Suspense fallback={null}>
        <ProposedPullRequests kind="connector" />
      </Suspense>
      <ConnectorRegistryList
        connectors={statuses}
        proposal={proposal}
        initialOpen={openConnector}
        configureAction={configureConnector}
        testAction={testConnector}
        switchAction={switchConnector}
        resetAction={resetConnectorSetup}
        observed={observed}
        lastCalls={lastCalls}
        callRetentionDays={connectorTelemetryRetention().days}
        appCredentialActions={{
          configure: configureAppConnector,
          test: testAppConnector,
          remove: removeAppConnector,
        }}
        initialApp={openApp}
        setAppLimits={setAppLimits}
        logActions={{ read: readConnectorLog, facets: readConnectorLogFacets }}
      />
      <ConnectorsNotInBuild connectors={notInBuild} />
    </div>
  );
}
