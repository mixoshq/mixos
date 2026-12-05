/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { getAppOrigin } from "@/lib/env/origin";

/**
 * Where a provider sends someone back after they sign in with a sign-in
 * connector: Auth.js's callback for it. Shown on the connector's
 * `showRedirectUri` setup step, to register with the provider. Built from the
 * configured origin, never a request header; throws when none is configured.
 */
export function signInRedirectUriFor(connectorName: string): string {
  return `${getAppOrigin()}/api/auth/callback/${encodeURIComponent(connectorName)}`;
}
