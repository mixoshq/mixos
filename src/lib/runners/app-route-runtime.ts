/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * `@/lib/apps/route` as a Registry app's runner bundle sees it
 * (scripts/build-runner-bundles.ts): `defineRoute` and the route's types, and
 * AppError, without the pipeline in src/lib/apps/route.ts, which a runner
 * never runs.
 */

export * from "@/lib/apps/route-define";
export { AppError, isAppError } from "@/lib/apps/errors";
export type { AppErrorCode } from "@/lib/apps/errors";
