/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { TOKEN_KEYS } from "./oauth";
import type { ConnectorAuthPolicy } from "./types";

/**
 * How ready a connector's stored credentials actually are.
 *
 * WHY THIS IS ITS OWN MODULE. `HttpConnector.configured` and the admin page
 * answer the same question, and two answers disagree in the case that matters
 * most: an admin who saves a client ID and secret for a three-legged connector
 * and never presses Connect has a `connector_configs` row, so "a row exists"
 * would say **Configured** while the runtime correctly reports
 * `configured: false` and refuses every call. Invariant 12 says `configured`
 * must reflect reality; one exported function is what makes that checkable
 * instead of a thing two files each promise separately.
 *
 * `needs-authorization` exists for exactly that case, and only three-legged
 * OAuth can produce it — every other strategy is ready as soon as its declared
 * keys are non-empty.
 */
export type ConnectorConfigState =
  | "ready"
  | "needs-authorization"
  | "unconfigured";

export function connectorConfigState(
  auth: ConnectorAuthPolicy | undefined,
  credentials: Record<string, string> | null | undefined,
  /**
   * The manifest's `credentialFields`, from a caller that has the manifest.
   * Needed to tell a connector that asks for no credentials at all from one
   * whose credentials have not been entered yet.
   */
  fields?: readonly { key: string }[],
): ConnectorConfigState {
  const creds = credentials ?? {};
  const has = (...keys: string[]) =>
    keys.length > 0 && keys.every((k) => (creds[k] ?? "").length > 0);

  if (auth?.strategy === "oauth2_authorization_code") {
    const [idKey, secretKey] = auth.credentialKeys ?? ["clientId", "clientSecret"];
    if (!has(idKey, secretKey)) return "unconfigured";
    // The client credentials identify the app; only a grant lets it call.
    return has(TOKEN_KEYS.refresh) || has(TOKEN_KEYS.access)
      ? "ready"
      : "needs-authorization";
  }

  const keys = auth?.credentialKeys;
  if (keys && keys.length > 0) {
    return has(...keys) ? "ready" : "unconfigured";
  }

  // Nothing to configure: no strategy, and no field for an admin to fill in —
  // a public API. Ready as soon as it is installed. Falling through to the
  // rule below reported it unconfigured forever, because there was nothing an
  // admin could save to change that.
  if ((auth?.strategy ?? "none") === "none" && fields?.length === 0) {
    return "ready";
  }

  // No declaration to go on: any credential at all counts as configured.
  return Object.values(creds).some((v) => (v ?? "").length > 0)
    ? "ready"
    : "unconfigured";
}

/**
 * How far the DEPLOYMENT's half of a connector's setup has got. This is the
 * Connector Registry's question, where `connectorConfigState` answers "can
 * this instance make a call?".
 *
 * For a tenant connector the two are the same question. For a user-scoped one
 * they are not: the tenant row holds the application's client id and secret
 * and never a grant, because each person's grant lives in
 * user_connector_oauth. Asked for a grant, that row said "needs authorization"
 * however complete the setup was. Once the client credentials are saved, the
 * deployment's part is done and people connect their own accounts.
 */
export function registryConfigState(
  manifest: {
    auth?: ConnectorAuthPolicy;
    credentialFields?: readonly { key: string }[];
    userScoped?: boolean;
    signIn?: unknown;
  },
  credentials: Record<string, string> | null | undefined,
): ConnectorConfigState {
  const { auth } = manifest;
  // A sign-in connector is ready once Auth.js has the client id and secret it
  // needs. Each person's sign-in is their own grant, and it isn't kept.
  if (manifest.signIn) return signInConfigState(credentials);
  if (manifest.userScoped && auth?.strategy === "oauth2_authorization_code") {
    const creds = credentials ?? {};
    const [idKey, secretKey] = auth.credentialKeys ?? ["clientId", "clientSecret"];
    return (creds[idKey] ?? "").length > 0 && (creds[secretKey] ?? "").length > 0
      ? "ready"
      : "unconfigured";
  }
  return connectorConfigState(auth, credentials, manifest.credentialFields);
}

/**
 * Whether a sign-in connector has what Auth.js needs: its `clientId` and
 * `clientSecret` (scripts/manifest-schemas.ts requires both fields).
 */
export function signInConfigState(
  credentials: Record<string, string> | null | undefined,
): ConnectorConfigState {
  const creds = credentials ?? {};
  return (creds.clientId ?? "").length > 0 && (creds.clientSecret ?? "").length > 0
    ? "ready"
    : "unconfigured";
}
