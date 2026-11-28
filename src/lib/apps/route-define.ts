/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * `defineRoute` and its types, apart from the pipeline in ./route.ts, which
 * re-exports them: so a Registry app's runner (src/lib/runners/app-host.ts)
 * can define and read a route without the server's modules (next/server, the
 * database, telemetry).
 */

import type { z } from "zod";
import type { AppContext, PublicAppContext } from "@/lib/hooks/types";
import { ALL_ROUTE_AUTHS, ANONYMOUS_AUTHS, type RouteAuth } from "@/lib/apps/types";

// ============================================================
// Declaration types
// ============================================================

/**
 * Re-exported from `types.ts`, which is the pure-type module the build scripts
 * import. `RouteAuth` has to be readable by the registry generator, and the
 * generator must not pull in this module's `next/server` dependency.
 */
export type { RouteAuth };
export { ALL_ROUTE_AUTHS, ANONYMOUS_AUTHS };

/**
 * Re-exported so an app author has ONE import for the whole route contract.
 * `defineRoute` and `AppError` are used together in essentially every handler;
 * making them two imports from two modules is the kind of friction that gets
 * worked around with a hand-rolled `NextResponse.json({error}, {status: 404})`.
 */
export { AppError, isAppError } from "@/lib/apps/errors";
export type { AppErrorCode } from "@/lib/apps/errors";

/**
 * Per-route ceilings.
 *
 * `ms` bounds how long the caller waits. When it runs out the caller gets a 504
 * and `ctx.signal` aborts, but the handler itself is not interrupted — see the
 * warning on `withTimeout`. Work stops only where the handler passed the signal
 * on. `connectorCalls` is the one that bounds actual spend: every method call
 * on `ctx.connectors.*` is counted, and the route fails once it passes the cap
 * rather than fanning out unboundedly.
 */
export interface RouteBudget {
  /** Maximum method calls across all of `ctx.connectors`. */
  connectorCalls?: number;
  /** Maximum wall-clock milliseconds before the caller gets a 504. */
  ms?: number;
}

/**
 * A route that fans out more than this is almost always an N+1 that was meant
 * to be a batch read — the failure mode `docs/apps/api-routes.md` devotes a
 * whole section to. Generous enough that a legitimately wide route clears it,
 * low enough that a per-record loop over a full book does not. Raise it
 * explicitly in the route's own `budget` when the fan-out is intended.
 */
const DEFAULT_CONNECTOR_CALLS = 100;

/**
 * Every route gets a wall-clock ceiling whether it asks for one or not. A
 * handler that hangs on an upstream with no timeout of its own would otherwise
 * hold the connection until the platform's own function timeout kills it, with
 * nothing in the response to say what happened.
 */
const DEFAULT_BUDGET_MS = 30_000;

/**
 * ~5 MB serialized, matching the App Services broker. A route backs a UI, and
 * some UI payloads are genuinely large; what this stops is an unbounded one.
 */
export const MAX_PAYLOAD_CHARS = 5_000_000;

/**
 * The context handed to a handler that resolved to an identity-carrying tier.
 * `auth` says which one, so a route serving both a member and a stranger can
 * branch on the fact rather than inferring it from `user !== null`.
 */
export type AuthedContext = AppContext & { auth: "session" | "signed-in" };

/** The context for a tier that carries no identity. `user` is `null`. */
export type AnonContext = PublicAppContext & {
  auth: "password" | "key" | "public";
};

export type ResolvedContext = AuthedContext | AnonContext;

/** What the pipeline adds to a handler's context, whichever tier won. */
export interface RouteRuntime {
  /**
   * Aborted when the caller goes away or the route's `budget.ms` runs out.
   *
   * Running out of budget sends the caller a 504 but cannot interrupt the
   * handler. Pass this to the connector methods and `ctx.http.fetch` calls
   * that should stop with the route, and check `signal.aborted` between the
   * steps of a loop. A server page's `callAppRoute` has no caller to go away,
   * so there only the budget aborts it.
   */
  signal: AbortSignal;
  /**
   * A failed connector call as the Response the pipeline would send for it:
   * the connector's envelope, with its status and headers. For a `raw: true`
   * route, which owns its Response; any other route lets the ConnectorError
   * propagate and gets the same answer.
   *
   * Whether the admin-only fields (the hint, the Registry link, the upstream
   * request id) go in is the caller's, not the app's: a signed-in admin gets
   * them, and a password, key or public caller never does.
   */
  connectorErrorResponse(err: unknown): Response;
}

/**
 * Whether the caller is a platform admin, which decides if a connector
 * failure's admin-only fields reach them. Only a session or signed-in caller
 * has a user to ask; a password, key or public caller never is one. Read before
 * the handler runs, so nothing it does to `ctx.user` changes the answer.
 */
export function callerIsAdmin(context: ResolvedContext): boolean {
  return context.user?.isAdmin === true;
}

/**
 * The context a handler receives, derived from its declared auth set. Declaring
 * any anonymous auth widens `ctx.user` to `AppContextUser | null`, so the
 * compiler — not a code reviewer — is what makes the handler cover the
 * signed-out branch.
 */
export type ContextFor<A extends readonly RouteAuth[]> = ([
  Extract<A[number], "password" | "key" | "public">,
] extends [never]
  ? AuthedContext
  : ResolvedContext) &
  RouteRuntime;

interface BaseRouteSpec<A extends readonly RouteAuth[]> {
  /** Accepted auths. Defaults to `["session"]`. */
  auth?: A;
  /**
   * Role keys, any of which satisfies the route. Enforced by the gateway before
   * the handler runs, and cross-checked at build time against the app's declared
   * `roles`. Use `ctx.user.hasRole()` inside the handler for finer branching —
   * which fields to include — not for the gate itself.
   */
  roles?: string[];
  budget?: RouteBudget;
  /** One line, for the admin surface and the generated client's doc comment. */
  summary?: string;
}

/**
 * The parsed input a handler receives: the schema's OUTPUT, with defaults
 * applied and transforms run. `Record<string, never>` when no schema is
 * declared, because an undeclared input is unavailable rather than unvalidated.
 */
export type ParsedInput<S> = S extends z.ZodType
  ? z.output<S>
  : Record<string, never>;

/**
 * The input a CALLER sends: the schema's INPUT, where a field with a default is
 * optional. Distinct from `ParsedInput` on purpose — a route declaring
 * `limit: z.number().default(10)` must not force every caller to pass a limit
 * just because its handler is guaranteed one.
 */
export type WireInput<S> = S extends z.ZodType
  ? z.input<S>
  : Record<string, never>;

export interface JsonRouteSpec<
  S,
  TOut,
  A extends readonly RouteAuth[] = ["session"],
> extends BaseRouteSpec<A> {
  raw?: false;
  input?: S;
  /**
   * Validated on every response, in every environment. The parse is also what
   * strips keys the schema does not declare, so it is never skipped.
   */
  output: z.ZodType<TOut>;
  handler: (ctx: ContextFor<A>, input: ParsedInput<S>) => TOut | Promise<TOut>;
}

export interface RawRouteSpec<S, A extends readonly RouteAuth[] = ["session"]>
  extends BaseRouteSpec<A> {
  /**
   * This route owns its own Response — a file stream, a redirect, a non-JSON
   * body. Output validation and the payload cap are both skipped, and the
   * timeout only covers producing the Response, not consuming its body.
   */
  raw: true;
  input?: S;
  handler: (
    ctx: ContextFor<A>,
    input: ParsedInput<S>,
    request: Request,
  ) => Response | Promise<Response>;
}

/** Runtime brand. `Symbol.for` so it survives two copies of this module. */
export const ROUTE_DEFINITION = Symbol.for("mixos.route.definition");

/**
 * The hoisted, inspectable form of a route. The generator reads the plain
 * fields; the gateway and `context.call()` both dispatch through `runRoute`.
 */
export interface RouteDefinition<S = unknown, TOut = unknown> {
  readonly brand: typeof ROUTE_DEFINITION;
  readonly auth: RouteAuth[];
  readonly roles: string[];
  readonly budget: Required<RouteBudget>;
  readonly summary?: string;
  readonly raw: boolean;
  readonly input?: z.ZodType;
  readonly output?: z.ZodType;
  readonly handler: (
    ctx: never,
    input: never,
    request: Request,
  ) => unknown | Promise<unknown>;
  /**
   * Phantom. Never assigned, erased at runtime, and present only so that
   * `typeof GET` carries the shapes the route declared.
   *
   * This is what makes the generated client typed. `defineRoute` knows `TIn`
   * and `TOut` from the Zod schemas, but a non-generic `RouteDefinition` would
   * throw both away at the export boundary, leaving the client with nothing to
   * infer from and `client.call()` typed by whatever its caller asserts.
   */
  readonly __types?: { schema: S; output: TOut };
}

/** What a CALLER passes — the schema's input side, so defaults stay optional. */
export type RouteInputOf<D> =
  D extends RouteDefinition<infer S, unknown> ? WireInput<S> : never;

/** The data a route resolves to. */
export type RouteOutputOf<D> =
  D extends { __types?: { output: infer TOut } } ? TOut : never;

function normalizeCap(declared: number | undefined, fallback: number): number {
  if (declared === undefined) return fallback;
  if (!Number.isFinite(declared) || declared < 0) {
    throw new Error(
      `defineRoute: budget values must be finite and non-negative; got ${declared}.`,
    );
  }
  return declared;
}

export function defineRoute<
  TOut,
  A extends readonly RouteAuth[] = ["session"],
  S extends z.ZodType | undefined = undefined,
>(spec: JsonRouteSpec<S, TOut, A>): RouteDefinition<S, TOut>;
export function defineRoute<
  A extends readonly RouteAuth[] = ["session"],
  S extends z.ZodType | undefined = undefined,
>(spec: RawRouteSpec<S, A>): RouteDefinition<S, Response>;
export function defineRoute(
  spec:
    | JsonRouteSpec<z.ZodType | undefined, unknown, readonly RouteAuth[]>
    | RawRouteSpec<z.ZodType | undefined, readonly RouteAuth[]>,
): RouteDefinition {
  const raw = spec.raw === true;
  const output = raw
    ? undefined
    : (spec as JsonRouteSpec<z.ZodType | undefined, unknown, readonly RouteAuth[]>)
        .output;

  // TypeScript already refuses anything but a schema; this is for a route that
  // reached here without it, so the mistake surfaces when the route is defined
  // (which the generator does at build time) rather than on its first request.
  if (output !== undefined && typeof (output as { safeParse?: unknown }).safeParse !== "function") {
    throw new Error(
      "defineRoute: `output` must be a Zod schema; it validates every response.",
    );
  }

  return {
    brand: ROUTE_DEFINITION,
    auth: [...(spec.auth ?? ["session"])],
    roles: [...(spec.roles ?? [])],
    budget: {
      // `0` is a legitimate declaration meaning "this route calls no
      // connectors", so it must survive `??` and reach the counter — which
      // rejects the first call. A negative value is a typo, not a stricter
      // cap, and would silently read as unlimited.
      connectorCalls: normalizeCap(spec.budget?.connectorCalls, DEFAULT_CONNECTOR_CALLS),
      ms: normalizeCap(spec.budget?.ms, DEFAULT_BUDGET_MS),
    },
    ...(spec.summary ? { summary: spec.summary } : {}),
    raw,
    ...(spec.input ? { input: spec.input as z.ZodType } : {}),
    ...(output ? { output: output as z.ZodType } : {}),
    handler: spec.handler as RouteDefinition["handler"],
  };
}

export function isRouteDefinition(value: unknown): value is RouteDefinition {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { brand?: unknown }).brand === ROUTE_DEFINITION
  );
}

