/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** A service in its runner: a file, as a Response. */

export default async function file(): Promise<Response> {
  return new Response("file-bytes", { headers: { "content-type": "text/plain" } });
}
