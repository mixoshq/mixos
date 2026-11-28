/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The app route contract.
 *
 * An app API route is not a function any more — it is a *declaration* that
 * happens to contain one:
 *
 *     export const GET = defineRoute({
 *       auth: ["session"],
 *       roles: ["viewer"],
 *       input: z.object({ limit: z.number().int().max(200).default(50) }),
 *       output: z.object({ items: z.array(Item) }),
 *       budget: { connectorCalls: 20, ms: 8_000 },
 *       handler: async (ctx, input) => ({ items: await load(ctx, input.limit) }),
 *     });
 *
 * WHY A DECLARATION. Everything above the handler has to be readable by
 * something other than the handler: the registry generator hoists it so the
 * build can reject a route that names a role its app never declared; the
 * gateway enforces the auth set and the roles before app code runs; the typed
 * client is generated from the schemas; the admin page shows a human what this
 * app exposes. A raw `export async function GET` can be none of those things,
 * which is why the generator refuses to build one.
 *
 * WHY THE HANDLER RETURNS DATA. It returns a plain object and the pipeline
 * serializes it. That is what deletes the recurring bug class in this
 * codebase's history — a raw `error.message` reaching the browser, a forgotten
 * status code, a handler that returns `undefined` and 200s. A route that
 * genuinely needs to own its Response (a file stream, a redirect) declares
 * `raw: true`, and that shows up in review as the exception it is. A failed
 * connector call needs no Response either: the handler lets the ConnectorError
 * propagate and the pipeline answers with that connector's envelope.
 *
 * WHAT AN OMITTED `input` MEANS. Not "unvalidated" — *unavailable*. A route
 * with no `input` schema receives `{}`, and anything the caller sent is
 * discarded before the handler sees it. An agent that forgets the schema gets a
 * handler that cannot read its own parameters, which fails in the first test
 * rather than quietly accepting whatever arrives.
 */

import { NextResponse } from "next/server";
import type { BaseConnector } from "@/lib/connectors/types";
import { isConnectorError } from "@/lib/connectors/errors";
import { connectorErrorResponse } from "@/lib/connectors/response";
import { AppError, toErrorResponse } from "@/lib/apps/errors";
import { withTimeout } from "@/lib/timeout";
import { recordRefusedConnectorCall, recordRouteCall } from "@/lib/apps/telemetry";
import {
  callerIsAdmin,
  MAX_PAYLOAD_CHARS,
  type ResolvedContext,
  type RouteDefinition,
} from "./route-define";
import { BODY_METHODS, coerceQueryInput, coerceStrings, queryOf } from "./route-input";

/**
 * What the pipeline tells a handler beyond the input: whether the input is a
 * `callAppRoute`'s, and the path's params. App handlers ignore it; a Registry
 * app's route in a runner needs it to read the input as this pipeline does
 * (src/lib/runners/app-runners.ts).
 */
export interface RouteCallMeta {
  override: boolean;
  pathParams: Record<string, string>;
}

// The declarations live in ./route-define.ts, so a Registry app's runner can
// use them without this module's server imports. Re-exported by name, as they
// were defined here: the import policy reads this list
// (src/lib/apps/import-policy.test.ts).
export {
  ALL_ROUTE_AUTHS,
  ANONYMOUS_AUTHS,
  AppError,
  defineRoute,
  isAppError,
  isRouteDefinition,
  ROUTE_DEFINITION,
} from "./route-define";
export type {
  AnonContext,
  AppErrorCode,
  AuthedContext,
  ContextFor,
  JsonRouteSpec,
  ParsedInput,
  RawRouteSpec,
  ResolvedContext,
  RouteAuth,
  RouteBudget,
  RouteDefinition,
  RouteInputOf,
  RouteOutputOf,
  RouteRuntime,
  WireInput,
} from "./route-define";

async function assembleInput(
  def: RouteDefinition,
  request: Request,
  pathParams: Record<string, string>,
): Promise<unknown> {
  // No declared schema means no input reaches the handler. See the module note.
  if (!def.input) return {};

  const method = request.method.toUpperCase();

  // A raw route is handed the Request itself and reads its own body — reading
  // it here would drain the stream and hand the handler an already-consumed
  // request, which is the one thing a raw route exists to avoid. Its declared
  // input therefore covers the query string and path params only.
  if (def.raw) {
    return { ...coerceQueryInput(def.input, queryOf(request)), ...coerceStrings(def.input, pathParams) };
  }

  if (BODY_METHODS.has(method)) {
    let body: unknown = {};
    const text = await request.text();
    if (text.length > 0) {
      try {
        body = JSON.parse(text);
      } catch {
        throw AppError.invalidInput("Request body is not valid JSON.");
      }
    }
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      throw AppError.invalidInput("Request body must be a JSON object.");
    }
    // Path params are raw strings even on a body request, so they need the same
    // coercion the query string gets. They are merged LAST because the URL is
    // the more specific statement about which record is being addressed.
    return {
      ...(body as Record<string, unknown>),
      ...coerceStrings(def.input, pathParams),
    };
  }

  return {
    ...coerceQueryInput(def.input, queryOf(request)),
    ...coerceStrings(def.input, pathParams),
  };
}

// ============================================================
// Connector budget
// ============================================================

/**
 * Count every connector method call and fail the route once it passes its cap.
 *
 * The proxy uses `target` as the `get` receiver rather than the proxy itself.
 * That is deliberate: a connector's `get configured()` reads its own private
 * fields, and routing `this` back through the proxy is the classic way to turn
 * a working getter into a runtime error.
 */
export function withConnectorBudget(
  connectors: Record<string, BaseConnector>,
  max: number,
  label: string,
  /** Told of each call refused for the budget, for detection (./detection.ts). */
  onRefused?: (connector: string, method: string) => void,
): Record<string, BaseConnector> {
  const state = { used: 0 };
  const wrapped: Record<string, BaseConnector> = {};

  for (const [name, connector] of Object.entries(connectors)) {
    wrapped[name] = new Proxy(connector, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          state.used += 1;
          if (state.used > max) {
            onRefused?.(name, String(prop));
            throw AppError.budgetExceeded(
              `${label} exceeded its connector-call budget of ${max}. This is almost always a per-record loop that wants to be a batch read — see docs/apps/api-routes.md. Raise the route's budget only when the fan-out is intended.`,
              { budget: "connectorCalls", limit: max, connector: name, method: String(prop) },
            );
          }
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    }) as BaseConnector;
  }

  return wrapped;
}

// ============================================================
// The pipeline
// ============================================================

export interface RunRouteOptions {
  context: ResolvedContext;
  appSlug: string;
  /**
   * The route's on-disk PATTERN — `items/[id]`, not `items/42`.
   *
   * Load-bearing for telemetry: the pattern's key space is exactly the app's
   * declared route set, finite and known at build time. The URL values are
   * caller-controlled and unbounded, so grouping on them would let anyone mint
   * unlimited distinct event names.
   */
  routePattern: string;
  method: string;
  /** Values for the route's dynamic segments, e.g. `{ id: "42" }`. */
  pathParams?: Record<string, string>;
  /**
   * Input supplied directly rather than parsed out of the request.
   *
   * The in-process transport has a real object already and should not have to
   * flatten it into a query string just so the pipeline can parse it back —
   * that round trip is exactly what loses the types the caller had. Validation
   * still runs against it, so this is a shortcut past *parsing*, never past the
   * schema.
   */
  inputOverride?: unknown;
}

/** `my-app GET /items/[id]` — built here so the log label and the telemetry
 *  event name are the same string and cannot drift. */
function labelFor(appSlug: string, method: string, routePattern: string): string {
  return `${appSlug} ${method} /${routePattern}`;
}

/**
 * The route pipeline itself, shared by every transport.
 *
 * Throws `AppError` on any failure and returns either the validated payload or,
 * for a `raw` route, the Response the handler produced. It does not build an
 * HTTP response and it does not record telemetry — those belong to the caller,
 * because they differ between the wire and an in-process call.
 *
 * The order is the same one both existing brokers use, and it is load-bearing:
 * authorize, validate, then run under budget, then check what came back. See
 * `src/lib/mcp/broker.ts` for the original.
 */
async function executeRoute(
  def: RouteDefinition,
  request: Request,
  context: ResolvedContext,
  pathParams: Record<string, string>,
  label: string,
  inputOverride?: unknown,
  appSlug?: string,
): Promise<{ kind: "raw"; response: Response } | { kind: "data"; payload: unknown }> {
  // ROLES, ENFORCED HERE RATHER THAN AT THE MOUNT. This is the single place
  // every caller passes through — both HTTP mounts and the in-process
  // `callAppRoute` — so a route's role gate cannot be reachable by a path that
  // forgot to check it. Default-deny: a declared role that nobody satisfies is
  // a 403, never a fall-through.
  //
  // `isAdmin` deliberately does NOT bypass. App roles are app-local, and the
  // platform admin flag says nothing about what an app's "approver" means. This
  // matches `hasRole`'s documented purity — an app that wants admins to bypass
  // grants them the role.
  //
  // The build additionally rejects `roles` on any auth set but `["session"]`,
  // since no other tier carries roles; this check is what makes that guarantee
  // true at runtime rather than merely at build time.
  if (def.roles.length > 0) {
    if (!context.user) {
      throw AppError.forbidden("This requires a signed-in user with a role.");
    }
    if (!context.user.hasRole(def.roles)) {
      throw AppError.forbidden();
    }
  }

  const assembled =
    inputOverride !== undefined
      ? { ...(inputOverride as Record<string, unknown>), ...pathParams }
      : await assembleInput(def, request, pathParams);

  let input: unknown = {};
  if (def.input) {
    const parsed = def.input.safeParse(assembled);
    if (!parsed.success) {
      throw AppError.invalidInput(
        `Invalid request for ${label}.`,
        parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      );
    }
    input = parsed.data;
  }

  // `ctx.signal` aborts on whichever comes first: the caller going away (the
  // request's own signal, which the HTTP mounts tie to the connection) or the
  // time budget running out. The timeout below only rejects the caller's
  // promise; this is what lets a handler stop the work as well.
  const outOfTime = new AbortController();
  const isAdmin = callerIsAdmin(context);

  // Always wrapped. A cap of 0 means "no connector calls", and the counter
  // rejects the first one; skipping the proxy at 0 would make the strictest
  // declaration an author can write the only unbounded one.
  const ctx = {
    ...context,
    connectors: withConnectorBudget(
      context.connectors,
      def.budget.connectorCalls,
      label,
      appSlug
        ? (connector, method) =>
            recordRefusedConnectorCall({
              connectorSlug: connector,
              method,
              callerAppSlug: appSlug,
              userId: context.user?.id ?? null,
              reason: "budget",
            })
        : undefined,
    ),
    signal: AbortSignal.any([request.signal, outOfTime.signal]),
    connectorErrorResponse: (err: unknown) => connectorErrorResponse(err, { isAdmin }),
  };

  const handler = def.handler as unknown as (
    c: unknown,
    i: unknown,
    r: Request,
    meta: RouteCallMeta,
  ) => unknown | Promise<unknown>;

  const result = await withTimeout(
    Promise.resolve(handler(ctx, input, request, { override: inputOverride !== undefined, pathParams })),
    def.budget.ms,
    () => {
      const err = AppError.timeout(
        `${label} did not finish within its ${def.budget.ms}ms budget.`,
      );
      outOfTime.abort(err);
      return err;
    },
  );

  // A raw route owns its Response: no output schema, no payload cap, and the
  // timeout above only covered producing it.
  if (def.raw) {
    if (!(result instanceof Response)) {
      throw new AppError(
        "INVALID_OUTPUT",
        `${label} declares \`raw: true\` but did not return a Response.`,
      );
    }
    return { kind: "raw", response: result };
  }

  if (result instanceof Response) {
    throw new AppError(
      "INVALID_OUTPUT",
      `${label} returned a Response without declaring \`raw: true\`.`,
    );
  }

  if (!def.output) return { kind: "data", payload: result };

  const parsed = def.output.safeParse(result);
  // The parse is also what strips keys the schema does not declare, so it is
  // the parsed data — never the raw result — that goes out.
  if (parsed.success) return { kind: "data", payload: parsed.data };

  // Logged, because safeErrorMessage never logs and in production the caller
  // only sees the generic message. Without this an output mismatch is invisible
  // on the server.
  console.error(
    `[route] ${label} returned a payload that failed its own output schema:`,
    parsed.error.issues,
  );

  throw new AppError(
    "INVALID_OUTPUT",
    `${label} returned data that does not match its declared output.`,
    process.env.NODE_ENV === "production"
      ? undefined
      : parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
  );
}

/**
 * Telemetry for one route invocation, shared by both transports.
 *
 * Returned as a closure rather than inlined so the success and failure paths
 * cannot drift, and fired with `void` because telemetry never blocks or fails a
 * request.
 */
function routeRecorder(
  appSlug: string,
  method: string,
  routePattern: string,
  context: ResolvedContext,
) {
  const startedAt = Date.now();
  return (status: number, overBudget?: "timeout" | "connector-budget") => {
    void recordRouteCall({
      appSlug,
      // The PATTERN, not the URL. See recordRouteCall for why this matters.
      eventName: `${method} /${routePattern}`,
      userId: context.user?.id ?? null,
      tier: context.auth,
      status,
      durationMs: Date.now() - startedAt,
      ...(overBudget ? { overBudget } : {}),
    });
  };
}

/** Which budget a failure blew, for telemetry. */
function budgetFrom(err: unknown): "timeout" | "connector-budget" | undefined {
  if (!(err instanceof AppError)) return undefined;
  if (err.code === "TIMEOUT") return "timeout";
  if (err.code === "BUDGET_EXCEEDED") return "connector-budget";
  return undefined;
}

/**
 * The server-side record of a failed route. An `AppError` is an answer the
 * route chose, so it is not logged. A connector failure is logged as our own
 * classification only (`[acme] auth_failed (HTTP 401)`): its `cause` can be
 * the transport error itself, and that may carry the URL a key was sent in.
 */
function logFailure(label: string, err: unknown): void {
  if (err instanceof AppError) return;
  if (isConnectorError(err)) {
    console.error(`[route] ${label} failed: ${err.message}`);
    return;
  }
  console.error(`[route] ${label} threw:`, err);
}

/**
 * Run a declared route and produce its HTTP Response. Used by both mounts.
 *
 * Never throws: every failure becomes a Response, which is the contract the
 * gateway depends on.
 */
export async function runRoute(
  def: RouteDefinition,
  request: Request,
  {
    context,
    appSlug,
    routePattern,
    method,
    pathParams = {},
    inputOverride,
  }: RunRouteOptions,
): Promise<Response> {
  const label = labelFor(appSlug, method, routePattern);
  const record = routeRecorder(appSlug, method, routePattern, context);
  const isAdmin = callerIsAdmin(context);

  try {
    const out = await executeRoute(
      def,
      request,
      context,
      pathParams,
      label,
      inputOverride,
      appSlug,
    );

    if (out.kind === "raw") {
      // For a raw route this measures time-to-Response, not time-to-last-byte:
      // the handler produced a stream and the body is still being consumed.
      record(out.response.status);
      return out.response;
    }

    if (out.payload === undefined) {
      record(204);
      return new NextResponse(null, { status: 204 });
    }

    let serialized: string;
    try {
      serialized = JSON.stringify(out.payload);
    } catch {
      throw new AppError(
        "HANDLER_ERROR",
        `${label} returned a value that cannot be serialized.`,
      );
    }
    if (serialized.length > MAX_PAYLOAD_CHARS) {
      throw new AppError(
        "PAYLOAD_TOO_LARGE",
        `${label} returned too much data (${Math.round(serialized.length / 1024)} KB). Narrow it with a filter or a smaller limit.`,
      );
    }

    record(200);
    return new NextResponse(serialized, {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  } catch (err) {
    logFailure(label, err);
    // A connector failure the handler let propagate comes back as that
    // connector's envelope, with its own status and headers; `isAdmin` is what
    // decides whether its admin-only fields are in it.
    const { status, body, headers } = toErrorResponse(err, `${label} failed.`, { isAdmin });
    record(status, budgetFrom(err));
    try {
      return NextResponse.json(body, { status, headers });
    } catch {
      // `details` is app-supplied (Zod issues, but also whatever an author put
      // in an AppError). A BigInt or a circular reference in there would throw
      // out of the one function whose contract is "always returns a Response".
      console.error(`[route] ${label}: error details were not serializable.`);
      return NextResponse.json({ error: body.error, code: body.code }, { status });
    }
  }
}

/**
 * Run a declared route and return its data, with no HTTP in the middle.
 *
 * The in-process transport behind `callAppRoute`. Identical pipeline —
 * same roles, same input validation, same budget, same output validation, same
 * telemetry — so a server component rendering from its own route gets exactly
 * what a browser calling that route would get, minus a network hop and a
 * serialize/parse round trip.
 *
 * Unlike `runRoute` this THROWS `AppError`, because a caller holding real data
 * wants a real exception, not a Response it has to unpack.
 *
 * The payload cap does not apply: it bounds what crosses the wire, and nothing
 * crosses one here. A `raw` route is refused — its whole purpose is a Response.
 */
export async function runRouteData<TOut = unknown>(
  def: RouteDefinition,
  request: Request,
  {
    context,
    appSlug,
    routePattern,
    method,
    pathParams = {},
    inputOverride,
  }: RunRouteOptions,
): Promise<TOut> {
  const label = labelFor(appSlug, method, routePattern);
  const record = routeRecorder(appSlug, method, routePattern, context);

  try {
    const out = await executeRoute(
      def,
      request,
      context,
      pathParams,
      label,
      inputOverride,
      appSlug,
    );
    if (out.kind === "raw") {
      throw new AppError(
        "INVALID_OUTPUT",
        `${label} declares \`raw: true\` and can only be called over HTTP.`,
      );
    }
    record(200);
    return out.payload as TOut;
  } catch (err) {
    logFailure(label, err);
    const { status } = toErrorResponse(err, `${label} failed.`);
    record(status, budgetFrom(err));
    throw err;
  }
}
