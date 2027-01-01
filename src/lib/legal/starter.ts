/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import type { LegalPage } from "./types";

/**
 * The text each page starts with, until an admin writes their own
 * (./settings.ts). Plain statements of what MixOS itself does, which hold for
 * any install, and nothing an organization would have to live up to beyond
 * that: what an app or a connector does is its own section's to say. Keep each
 * claim true of the platform's code, and check `docs/security-architecture.md`
 * before adding one.
 *
 * `{organization}`, `{email}` and `{name}` are filled in when a page is shown.
 */
export const STARTER_TEXT: Record<LegalPage, string> = {
  privacy: `This policy explains what {name} collects, why, and what you can ask for. {name} is run by {organization}.

## What we collect

- **Your account.** Your name, your email address and how you sign in. A password is stored only as a one-way hash.
- **What you put in.** The information you enter or upload in the apps you use.
- **Accounts you connect.** If you connect an outside account, such as an email account, we store the permission it gives us, encrypted, and use it only for the apps that need it. You can disconnect it at any time under My Account.
- **Activity.** Records of sign-ins, of which apps and features are used, and of errors, to keep {name} working and secure.

## How we use it

We use this information to run {name}, to do what you ask of its apps, and to keep it secure. We don't sell it, and we don't use it for advertising.

## Who we share it with

We share information with the services that host {name}, and with the outside services its apps use to do what you ask. The sections below say what each one does. We also share it when the law requires us to.

## Cookies

{name} uses cookies to keep you signed in and to remember your settings. It doesn't use advertising cookies.

## How long we keep it

We keep your information while you have an account, and delete it when you ask us to, unless the law requires us to keep it.

## Your choices

You can ask for a copy of your information, or for it to be corrected or deleted, by writing to [{email}](mailto:{email}).

## Changes

When this policy changes, we update this page and its date.
`,
  terms: `These terms cover your use of {name}, which is run by {organization}. By using {name}, you agree to them.

## Your account

You're responsible for what happens under your account. Keep your sign-in details to yourself, and tell us if you think someone else has used them.

## Using {name}

Use {name} only for lawful purposes. Don't try to reach information you weren't given access to, disrupt the service, or use it to harm anyone.

## Your content

What you put into {name} stays yours. You let us store and process it so that {name} can do what you ask.

## Outside services

Some apps work with services run by others. Their own terms apply to what you do with them, and we aren't responsible for those services.

## AI-generated content

Some apps use AI to write or suggest things. It can be wrong. Check anything important before you rely on it.

## Availability

{name} is provided as it is. We try to keep it running and correct, but we don't promise that it always will be. As far as the law allows, we aren't liable for losses that come from using it.

## Ending your use

You can stop using {name} at any time, and ask us to delete your account. We can suspend an account that breaks these terms.

## Changes

When these terms change, we update this page and its date. Using {name} after that means you accept the new terms.

## Contact

Write to [{email}](mailto:{email}).
`,
};
