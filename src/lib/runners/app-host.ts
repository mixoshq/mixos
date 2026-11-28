/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The app side of an app runner (Item 5b). Bundled with one Registry app's
 * server code (scripts/build-runner-bundles.ts) and run by
 * runner/bootstrap.mjs, under Node's permission model, with no network, no
 * secrets and no database.
 *
 * The platform builds a run's context exactly as it would in process, with
 * every check (src/lib/runners/app-runners.ts), and keeps it. What the app's
 * code gets here is a stand-in: the values the platform handed in (the user,
 * the settings, which connectors are configured) and, for everything else, a
 * call back to that context under the run's capability. So the platform's
 * context is the only enforcement point: a query runs as the app's role, a
 * connector call goes through the facade and its budget, a request through the
 * app's egress check.
 *
 * What runs here, and not in the platform, is what needs the app's own code:
 * the route's handler, its Zod schemas (the input's coercion and parse, the
 * output's), and nothing else.
 */

import { AppError, type AppErrorCode } from "@/lib/apps/errors";
import { isRouteDefinition, type RouteDefinition } from "@/lib/apps/route-define";
import { coerceQueryInput, coerceStrings } from "@/lib/apps/route-input";
import { ConnectorError, type ConnectorErrorCategory } from "@/lib/connectors/errors";
import { connectorErrorResponse } from "@/lib/connectors/response";
import { DbError, queryWire, TableQuery, type DbResponse, type Row } from "@/lib/db/query";
import type { AppManifest } from "@/lib/apps/types";
import { crossable, type RunnerHost } from "./connector-host";
import { z } from "zod";

/** A Response as it crosses: status, headers, and the whole body. */
export interface WireResponse {
  status: number;
  statusText: string;
  headers: Array<[string, string]>;
  body: Uint8Array | null;
}

/** The context's values, as the platform hands them in. */
export interface ContextInput {
  user: { id: string; email: string; displayName: string | null; isAdmin: boolean; roles: string[] } | null;
  auth?: string;
  env: Record<string, string | undefined> | null;
  /** The connectors the context has: whether each is configured, and its declared methods. */
  connectors: Record<string, { configured: boolean; methods: string[] }>;
  /** Which members the platform's context has. */
  members: { db: boolean; http: boolean; notifications: boolean; services: boolean; telemetry: boolean; hooks?: boolean };
  caller?: unknown;
}

/** A route run's input. */
export interface RouteRunInput {
  context: ContextInput;
  route: { key: string; method: string; raw: boolean };
  /** How the platform read the input: as it does in process (src/lib/apps/route.ts assembleInput). */
  mode: "override" | "body" | "query" | "raw";
  /** The body, already parsed by the platform, or a callAppRoute's input. */
  assembled: Record<string, unknown> | null;
  pathParams: Record<string, string>;
  request: { url: string; method: string; headers: Array<[string, string]>; body: Uint8Array | null };
}

export type RouteRunResult = { kind: "data"; payload: unknown } | { kind: "raw"; response: WireResponse };

const MAX_RAW_BYTES = 10 * 1024 * 1024;
const BODYLESS = new Set([101, 103, 204, 205, 304]);

/** An error the platform threw back, as the class the app's code checks for. */
export function reviveError(error: unknown): unknown {
  if (!(error instanceof Error)) return error;
  const e = error as Error & Record<string, unknown>;
  switch (e.name) {
    case "DbError":
      return new DbError({
        message: e.message,
        code: typeof e.code === "string" ? e.code : "MIXOS_RUNNER",
        details: typeof e.details === "string" ? e.details : null,
        hint: typeof e.hint === "string" ? e.hint : null,
      });
    case "ConnectorError":
      return new ConnectorError({
        category: e.category as ConnectorErrorCategory,
        connectorName: typeof e.connectorName === "string" ? e.connectorName : "connector",
        subject: typeof e.subject === "string" ? e.subject : undefined,
        status: typeof e.status === "number" ? e.status : null,
        retryAfterMs: typeof e.retryAfterMs === "number" ? e.retryAfterMs : null,
        attempts: typeof e.attempts === "number" ? e.attempts : undefined,
        upstreamRequestId: typeof e.upstreamRequestId === "string" ? e.upstreamRequestId : null,
        userMessage: typeof e.userMessage === "string" ? e.userMessage : undefined,
        adminHint: typeof e.adminHint === "string" ? e.adminHint : undefined,
      });
    case "AppError":
      return new AppError(e.code as AppErrorCode, e.message, Array.isArray(e.details) ? (e.details as never) : undefined);
    default:
      return error;
  }
}

/** A Response, read whole, as it crosses. */
export async function toWireResponse(response: Response): Promise<WireResponse> {
  const buffer = response.body ? new Uint8Array(await response.arrayBuffer()) : null;
  if (buffer && buffer.byteLength > MAX_RAW_BYTES) {
    throw new AppError("INVALID_OUTPUT", `A response from a runner is at most ${MAX_RAW_BYTES} bytes.`);
  }
  return { status: response.status, statusText: response.statusText, headers: [...response.headers], body: buffer };
}

export function responseFromWire(wire: WireResponse): Response {
  return new Response(BODYLESS.has(wire.status) ? null : ((wire.body ?? null) as BodyInit | null), {
    status: wire.status,
    statusText: wire.statusText,
    headers: wire.headers,
  });
}

/** A call back to the platform, its error revived. */
function caller(host: RunnerHost) {
  return async (op: string, args?: unknown): Promise<unknown> => {
    try {
      return await host.call(op, args);
    } catch (error) {
      throw reviveError(error);
    }
  };
}

/** The stand-in context: values handed in, and calls for the rest. */
export function runnerContext(manifest: AppManifest, input: ContextInput, host: RunnerHost): Record<string, unknown> {
  const call = caller(host);
  const user = input.user
    ? Object.freeze({
        ...input.user,
        roles: Object.freeze([...input.user.roles]),
        hasRole: (wanted: string[]) => wanted.some((r) => input.user!.roles.includes(r)),
      })
    : null;
  const connectors: Record<string, unknown> = {};
  for (const [name, info] of Object.entries(input.connectors)) {
    const facade: Record<string, unknown> = { name, configured: info.configured };
    for (const method of info.methods) {
      facade[method] = (...args: unknown[]) => call("connector.call", { connector: name, method, args });
    }
    connectors[name] = Object.freeze(facade);
  }
  const ctx: Record<string, unknown> = {
    user,
    manifest,
    connectors: Object.freeze(connectors),
    db: input.members.db
      ? Object.freeze({
          table: (name: string) =>
            new TableQuery(null, "", name, null, async (state) => (await call("db.run", queryWire(state))) as DbResponse<Row>),
        })
      : null,
    env: input.env ? Object.freeze({ ...input.env }) : undefined,
    signal: host.signal,
    connectorErrorResponse: (err: unknown) => connectorErrorResponse(err, { isAdmin: user?.isAdmin === true }),
  };
  if (input.auth) ctx.auth = input.auth;
  if (input.caller !== undefined) ctx.caller = input.caller;
  if (input.members.http) {
    ctx.http = Object.freeze({
      fetch: async (url: string, init?: RequestInit) => {
        const request = new Request(url, init);
        const body = request.body ? new Uint8Array(await request.arrayBuffer()) : null;
        const wire = (await call("http.fetch", {
          url: request.url,
          method: request.method,
          headers: [...request.headers],
          body,
        })) as WireResponse;
        return responseFromWire(wire);
      },
    });
  }
  if (input.members.notifications) {
    ctx.notifications = Object.freeze({ send: (args: unknown) => call("notify.send", args) });
  }
  if (input.members.telemetry) {
    ctx.telemetry = Object.freeze({ track: (event: string, props?: unknown) => call("telemetry.track", { event, props: props ?? null }) });
  }
  if (input.members.hooks) {
    const refuse = () => {
      throw new AppError("INVALID_INPUT", "Register hooks in hooks.ts: a route or a job can fire them, not add them.");
    };
    ctx.hooks = Object.freeze({
      addAction: refuse,
      addFilter: refuse,
      doAction: async (hookName: string, ...args: unknown[]) => {
        await call("hooks.do", { name: hookName, args });
      },
      applyFilters: (hookName: string, value: unknown, ...args: unknown[]) => call("hooks.apply", { name: hookName, value, args }),
    });
  }
  if (input.members.services) {
    ctx.services = Object.freeze({
      request: async (provider: string, service: string, params?: unknown) => {
        const answer = (await call("services.request", { provider, service, params: params ?? null })) as
          | { kind: "data"; value: unknown }
          | { kind: "response"; response: WireResponse };
        return answer.kind === "response" ? responseFromWire(answer.response) : answer.value;
      },
    });
  }
  return Object.freeze(ctx);
}

/** The input, read as the platform reads it in process, with this route's own schema. */
function assemble(def: RouteDefinition, input: RouteRunInput): unknown {
  if (!def.input) return {};
  const url = new URL(input.request.url);
  const query: Record<string, string | string[]> = {};
  for (const key of new Set(url.searchParams.keys())) {
    const all = url.searchParams.getAll(key);
    query[key] = all.length > 1 ? all : all[0]!;
  }
  switch (input.mode) {
    case "override":
      return { ...(input.assembled ?? {}), ...input.pathParams };
    case "body":
      return { ...(input.assembled ?? {}), ...coerceStrings(def.input, input.pathParams) };
    case "query":
    case "raw":
      return { ...coerceQueryInput(def.input, query), ...coerceStrings(def.input, input.pathParams) };
  }
}

async function runRoute(manifest: AppManifest, mod: Record<string, unknown> | undefined, input: RouteRunInput, host: RunnerHost): Promise<RouteRunResult> {
  const def = mod?.[input.route.method];
  if (!isRouteDefinition(def)) throw AppError.notFound(`No ${input.route.method} route here.`);
  const label = `apps/${manifest.slug} ${input.route.method} ${input.route.key}`;
  let parsedInput: unknown = {};
  if (def.input) {
    const parsed = def.input.safeParse(assemble(def, input));
    if (!parsed.success) {
      throw AppError.invalidInput(
        `Invalid request for ${label}.`,
        parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
      );
    }
    parsedInput = parsed.data;
  }
  const request = new Request(input.request.url, {
    method: input.request.method,
    headers: input.request.headers,
    body: input.request.body && !["GET", "HEAD"].includes(input.request.method) ? (input.request.body as BodyInit) : undefined,
  });
  const handler = def.handler as (c: unknown, i: unknown, r: Request) => unknown;
  const result = await handler(runnerContext(manifest, input.context, host), parsedInput, request);
  if (def.raw) {
    if (!(result instanceof Response)) throw new AppError("INVALID_OUTPUT", `${label} declares \`raw: true\` but did not return a Response.`);
    return { kind: "raw", response: await toWireResponse(result) };
  }
  if (result instanceof Response) throw new AppError("INVALID_OUTPUT", `${label} returned a Response without declaring \`raw: true\`.`);
  let payload: unknown = result;
  if (def.output) {
    const parsed = def.output.safeParse(result);
    if (!parsed.success) throw new AppError("INVALID_OUTPUT", `${label} returned data that does not match its declared output.`);
    payload = parsed.data;
  }
  const why = crossable(payload);
  if (why) throw new AppError("INVALID_OUTPUT", `${label} returned ${why}, which can't leave its runner.`);
  return { kind: "data", payload };
}

/** What a Registry app's bundle carries: its manifest, and its server modules. */
export interface AppModules {
  manifest: AppManifest;
  /** Route modules, by their path under api/. */
  routes: Record<string, Record<string, unknown>>;
  /** Handler modules, by `<kind>/<name>`: jobs, sync, services, mcp, search. */
  handlers?: Record<string, Record<string, unknown>>;
  /** Its hooks.ts, if it has one. */
  hooks?: Record<string, unknown>;
}

/** One registration its hooks.ts made, as the platform registers it. */
export interface HookRegistration {
  type: "action" | "filter";
  hook: string;
  priority?: number;
  /** Which callback, in the order hooks.ts registered them. */
  index: number;
}

/** A handler run's input: the context, and what the kind takes. */
export interface HandlerRunInput {
  context: ContextInput;
  /** A service's params, a tool's arguments, a search's input. */
  arg?: unknown;
  /** A sync page's window. */
  from?: Date;
  to?: Date;
  cursor?: string | null;
  items?: unknown[];
  /** A hook's arguments. */
  args?: unknown[];
}

/** A service's answer, as it crosses. */
export type ServiceRunResult = { kind: "data"; value: unknown } | { kind: "response"; response: WireResponse };

function checked(what: string, value: unknown): unknown {
  const why = crossable(value);
  if (why) throw new AppError("INVALID_OUTPUT", `${what} returned ${why}, which can't leave its runner.`);
  return value;
}

async function runHandler(
  manifest: AppManifest,
  handlers: Record<string, Record<string, unknown>>,
  kind: string,
  name: string,
  input: HandlerRunInput,
  host: RunnerHost,
): Promise<unknown> {
  const file = (dir: string) => {
    const mod = handlers[`${dir}/${name}`];
    if (!mod) throw AppError.notFound(`apps/${manifest.slug} has no ${dir}/${name}.`);
    return mod;
  };
  const ctx = () => runnerContext(manifest, input.context, host);
  const what = `apps/${manifest.slug} ${kind} ${name}`;
  switch (kind) {
    case "job": {
      const fn = file("jobs").default;
      if (typeof fn !== "function") throw new TypeError(`apps/${manifest.slug}/jobs/${name}.ts must export a default function`);
      await fn(ctx());
      return null;
    }
    case "sync.fetchPage":
    case "sync.upsert":
    case "sync.onDrained": {
      const def = file("sync").default as {
        fetchPage?: (c: unknown, a: unknown) => Promise<unknown>;
        upsert?: (c: unknown, items: unknown[]) => Promise<void>;
        onDrained?: (c: unknown) => Promise<void>;
      };
      if (kind === "sync.fetchPage") {
        return checked(what, await def.fetchPage!(ctx(), { from: input.from, to: input.to, cursor: input.cursor ?? null, signal: host.signal }));
      }
      if (kind === "sync.upsert") {
        await def.upsert!(ctx(), Array.isArray(input.items) ? input.items : []);
        return null;
      }
      if (def.onDrained) await def.onDrained(ctx());
      return null;
    }
    case "service": {
      const fn = file("services").default as (c: unknown, p: unknown) => unknown;
      const value = await fn(ctx(), input.arg);
      return value instanceof Response
        ? ({ kind: "response", response: await toWireResponse(value) } satisfies ServiceRunResult)
        : ({ kind: "data", value: checked(what, value) } satisfies ServiceRunResult);
    }
    case "mcp": {
      const mod = file("mcp");
      const schema = mod.inputSchema as z.ZodType;
      const parsed = schema.safeParse(input.arg);
      if (!parsed.success) {
        throw AppError.invalidInput(
          `Invalid arguments for ${manifest.slug}__${name}.`,
          parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
        );
      }
      return checked(what, await (mod.default as (c: unknown, i: unknown) => unknown)(ctx(), parsed.data));
    }
    case "mcp.describe":
      return z.toJSONSchema(file("mcp").inputSchema as z.ZodType, { io: "input" });
    case "search":
      return checked(what, await (file("search").default as (c: unknown, i: unknown) => unknown)(ctx(), input.arg));
    default:
      throw new TypeError(`no app run of kind ${kind}`);
  }
}

/** A context with nothing in it: hooks.ts registers with none. */
const EMPTY_CONTEXT: ContextInput = {
  user: null,
  env: null,
  connectors: {},
  members: { db: false, http: false, notifications: false, services: false, telemetry: false },
};

/** The runner bundle's run(): one Registry app's server code, served. */
export function serveApp(modules: AppModules) {
  const manifest = Object.freeze(modules.manifest);
  // hooks.ts's callbacks, kept here; the platform holds a stand-in for each.
  let callbacks: Array<(...args: unknown[]) => unknown> | null = null;

  function registerHooks(host: RunnerHost): HookRegistration[] {
    const entry = modules.hooks?.default;
    if (typeof entry !== "function") return [];
    const found: HookRegistration[] = [];
    const kept: Array<(...args: unknown[]) => unknown> = [];
    const add = (type: HookRegistration["type"]) => (hook: string, callback: (...args: unknown[]) => unknown, priority?: number) => {
      if (typeof hook !== "string" || typeof callback !== "function") throw new TypeError("a hook is a name and a callback");
      found.push({ type, hook, ...(typeof priority === "number" ? { priority } : {}), index: kept.length });
      kept.push(callback);
    };
    const fire = runnerContext(manifest, { ...EMPTY_CONTEXT, members: { ...EMPTY_CONTEXT.members, hooks: true } }, host).hooks as Record<string, unknown>;
    (entry as (registrar: unknown) => void)({ addAction: add("action"), addFilter: add("filter"), doAction: fire.doAction, applyFilters: fire.applyFilters });
    callbacks = kept;
    return found;
  }

  return async function run(kind: string, name: string, input: unknown, host: RunnerHost): Promise<unknown> {
    if (kind === "hooks.register") return registerHooks(host);
    if (kind === "hooks.invoke") {
      // A restarted runner registers again first, in the same order.
      if (!callbacks) registerHooks(host);
      const callback = callbacks?.[Number(name)];
      if (!callback) throw AppError.notFound(`apps/${manifest.slug}/hooks.ts registered no hook ${name}.`);
      const args = Array.isArray((input as HandlerRunInput)?.args) ? (input as HandlerRunInput).args! : [];
      return checked(`apps/${manifest.slug} hook ${name}`, (await callback(...args)) ?? null);
    }
    // An AppError the code throws crosses as one, and the platform answers
    // with it, as in process; anything else is a 500.
    if (kind === "route") return runRoute(manifest, modules.routes[name], input as RouteRunInput, host);
    return runHandler(manifest, modules.handlers ?? {}, kind, name, input as HandlerRunInput, host);
  };
}
