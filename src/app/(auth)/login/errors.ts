/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * What the sign-in page says when a provider sign-in came back refused:
 * `?error=<reason>&provider=<id>`, set by the sign-in callback
 * (src/lib/auth/config.ts), or one of Auth.js's own error names.
 *
 * The page never prints what's in the URL: `reason` picks one of these
 * sentences, and `provider` is shown only as the label of an option the page
 * itself offers. None of them says whether an account exists for an email.
 */
export function signInErrorMessage(reason: string | undefined, providerLabel: string | null): string | null {
  if (!reason) return null;
  const via = providerLabel ?? "that provider";
  switch (reason) {
    case "no-account":
      return `There's no account here for that ${via} sign-in. Sign in another way and link ${via} on your Account page, or ask an administrator for an account.`;
    case "email-not-verified":
      return `${via} didn't confirm an email address for that account. Verify your email with ${via}, then try again.`;
    case "not-allowed":
      return "Accounts can't be created for that email address here. Ask an administrator for one.";
    case "identity-in-use":
      return `That ${via} account is linked to a different account here, or yours is linked to another ${via} account.`;
    case "CredentialsSignin":
      return "Invalid email or password.";
    default:
      return providerLabel
        ? `Signing in with ${providerLabel} didn't work. Please try again.`
        : "Signing in didn't work. Please try again.";
  }
}

/** What the code step says for each refusal of a second factor. */
export function twoFactorErrorMessage(code: string): string {
  switch (code) {
    case "two_factor_invalid":
      return "That code didn't work. Check your authenticator app and try again.";
    case "two_factor_limited":
      return "Too many codes tried. Wait a minute, then try again.";
    case "two_factor_expired":
      return "That took too long. Sign in again.";
    default:
      return "Something went wrong. Please try again.";
  }
}
