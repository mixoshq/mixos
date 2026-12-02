/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import type { TwoFactorProvider } from "@/lib/hooks/types";
import { matchTotp, newTotpSecret, otpauthUri } from "./totp";

export const AUTHENTICATOR_APP = "authenticator-app";

/** Groups of four, as authenticator apps print them, for typing by hand. */
function groupKey(secret: string): string {
  return secret.replace(/(.{4})/g, "$1 ").trim();
}

/**
 * The built-in second factor: a six-digit code from an authenticator app
 * (Google Authenticator, 1Password, Authy, Microsoft Authenticator…).
 * Registered on `two-factor-providers` by src/lib/auth/providers.ts.
 */
export const authenticatorAppProvider: TwoFactorProvider = {
  id: AUTHENTICATOR_APP,
  label: "Authenticator app",
  description: "A six-digit code from an app like Google Authenticator, 1Password or Authy.",
  enroll(subject, issuer) {
    const secret = newTotpSecret();
    return {
      secret,
      uri: otpauthUri(secret, subject.email, issuer),
      manualKey: groupKey(secret),
    };
  },
  verify(secret, code, after) {
    return matchTotp(secret, code, Date.now(), after);
  },
};
