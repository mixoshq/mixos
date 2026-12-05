/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { connectorRegistry } from "@/generated/connector-registry";
import { recordAdminAction, type AdminActor } from "@/lib/apps/admin-audit";
import { identityDetails } from "@/lib/repository/identity";
import { clearConnectorConfig } from "./config";
import { getConnectorDependents } from "./dependents";
import { getReplacedConnectors, isConnectorDisabled, setConnectorDisabled } from "./switch";

/**
 * Admin > Connectors' Disable and Enable: flip the switch (./switch.ts) and
 * record who did it. Reset, offered only while it is off, is at the bottom.
 *
 * Not a server action. The caller has already been through `requireAdmin()`
 * and passes that admin in as `actor`; exported from a "use server" file, this
 * would let any caller name the actor.
 *
 * The audit row names the apps that declare the connector, as Disable's
 * confirmation did, so the log says what was affected at the time without
 * depending on which apps a later build carries.
 *
 * A connector the release step marked as replacing a different one is enabled
 * only with its name typed, `typedName`: the credentials it would be handed
 * were saved for the connector before it. Enabling it clears the mark, and its
 * row records the identity it replaced.
 */
export async function setConnectorEnabled(
  connectorName: string,
  enabled: boolean,
  actor: AdminActor,
  typedName?: string,
): Promise<void> {
  if (!connectorRegistry.some((c) => c.name === connectorName)) {
    throw new Error("Connector not found in registry");
  }

  const replacement = enabled
    ? (await getReplacedConnectors([connectorName])).get(connectorName)
    : undefined;
  if (replacement && typedName?.trim() !== connectorName) {
    throw new Error(
      `${connectorName} replaces a different connector with the same name. Type its name to enable it.`,
    );
  }

  await setConnectorDisabled(connectorName, !enabled);

  const dependents = getConnectorDependents(connectorName);
  await recordAdminAction(actor, {
    action: enabled ? "connector.enable" : "connector.disable",
    targetType: "connector",
    targetId: connectorName,
    details: {
      requiredBy: dependents.required,
      optionalFor: dependents.optional,
      ...(replacement ? { replaced: identityDetails(replacement.previous) } : {}),
    },
  });
}

/**
 * Admin > Connectors' Reset, on a disabled connector's tile: forget its shared
 * setup (`clearConnectorConfig`), so enabling it again starts the Configure
 * wizard from the first step.
 *
 * Refused while the connector is enabled. A connector apps can call is set up
 * again through Configure, which replaces a credential without ever leaving
 * the deployment holding none; Reset exists for one nothing calls. The switch
 * is read here, on the server, not taken from the page that offered the button.
 *
 * Audited as `connector.reset`, with whether there was a setup to forget.
 */
export async function resetConnector(
  connectorName: string,
  actor: AdminActor,
): Promise<void> {
  if (!connectorRegistry.some((c) => c.name === connectorName)) {
    throw new Error("Connector not found in registry");
  }
  if (!(await isConnectorDisabled(connectorName))) {
    throw new Error(`${connectorName} is enabled. Disable it before resetting it.`);
  }

  const cleared = await clearConnectorConfig(connectorName);

  await recordAdminAction(actor, {
    action: "connector.reset",
    targetType: "connector",
    targetId: connectorName,
    details: { cleared },
  });
}
