/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Registry apps in runners (Item 5b): the platform's side.
 *
 * A Registry app's server code runs in a runner of its own
 * (./app-host.ts), and the platform never imports it. The platform still does
 * everything around it, as in process: the gateway's checks (from the route's
 * contract in the registry, never the module), the context with every one of
 * its own checks, and the answer. A run's context stays here; the runner's
 * calls (`db.run`, `connector.call`, `http.fetch`, ...) are decided against it
 * by `appRunnerCall`, so a query runs as the app's role, a connector call goes
 * through the facade and the route's budget, and a request through the app's
 * egress check, exactly as they would in process.
 *
 * Every kind of app code runs in its runner: routes, jobs, syncs, services,
 * MCP tools, search and hooks.ts, and its pages and widgets load in the
 * browser only (src/lib/apps/loader.ts, src/components/dashboard/widget-wrapper.tsx).
 */

import { existsSync } from "node:fs";
import path from "node:path";
import { registryInstalls } from "@/generated/registry-installs";
import { appRegistry } from "@/generated/app-registry";
import { connectorRegistry } from "@/generated/connector-registry";
import { appSchemaName } from "@/lib/apps/app-identifiers";
import { BODY_METHODS } from "@/lib/apps/route-input";
import { ROUTE_DEFINITION, type RouteDefinition } from "@/lib/apps/route-define";
import type { RouteCallMeta } from "@/lib/apps/route";
import type { ModuleLoad } from "@/lib/apps/module-map";
import type { RouteMethodContract } from "@/lib/apps/types";
import { runQueryWire } from "@/lib/db/query";
import { sql } from "@/lib/db/client";
import { connectorIsolation, runnerBundleRoot } from "./remote-connector";
import {
  responseFromWire,
  reviveError,
  toWireResponse,
  type ContextInput,
  type HandlerRunInput,
  type HookRegistration,
  type RouteRunInput,
  type RouteRunResult,
  type ServiceRunResult,
} from "./app-host";
import { Runner, RunnerCallRefusedError, RunnerUnavailableError, type RunnerCall } from "./supervisor";

/** On: every kind of app code runs in its runner (step 3c). Tests can turn it off. */
export const APP_ISOLATION_READY = true;

let forced: boolean | null = null;

/** For tests: turn running Registry apps in runners on or off. Null is the default. */
export function forceAppIsolation(on: boolean | null): void {
  forced = on;
}

/** Whether a Registry app's code runs in its runner on this host, and if not, why. */
export function appIsolation(slug: string): { on: true } | { on: false; reason: string } {
  if (!registryInstalls.some((i) => i.kind === "app" && i.slug === slug)) {
    return { on: false, reason: "a local app runs in the server process: it is code you wrote" };
  }
  const tier = connectorIsolation();
  if (!tier.on) return { on: false, reason: tier.reason };
  if (!(forced ?? APP_ISOLATION_READY)) {
    return { on: false, reason: "running Registry apps in runners is turned off" };
  }
  return { on: true };
}

/**
 * Where a Registry app's code runs on this host, before it is installed: for
 * the register review's labels. A local app always runs in the server process.
 */
export function registryAppTier(): "isolated" | "in-process" {
  return connectorIsolation().on && (forced ?? APP_ISOLATION_READY) ? "isolated" : "in-process";
}

/** Where a Registry app's runner bundle is. */
export function appBundlePath(slug: string): string {
  return path.join(runnerBundleRoot(), "apps", slug, "bundle.mjs");
}

/** How long a run may outlast its own budget before the runner gives up on it. */
const RUN_SLACK_MS = 2_000;

/** Headers a runner never sees: who the caller is, the platform already decided. */
const WITHHELD_REQUEST_HEADERS = new Set(["cookie", "authorization", "proxy-authorization"]);
/** Headers a runner's answer never sets: the platform's session is its own. */
const WITHHELD_RESPONSE_HEADERS = new Set(["set-cookie"]);

// ── The context a run's calls are decided against ──────────────────────────

interface RunContext {
  user?: { id: string; email: string; displayName: string | null; isAdmin: boolean; roles?: readonly string[] } | null;
  auth?: string;
  env?: Record<string, string | undefined>;
  connectors?: Record<string, unknown>;
  db?: unknown;
  http?: { fetch(url: string, init?: RequestInit): Promise<Response> };
  notifications?: { send(args: unknown): Promise<unknown> };
  telemetry?: { track(event: string, props?: unknown): Promise<void> };
  services?: { request(provider: string, service: string, params?: unknown): Promise<unknown> };
  hooks?: { doAction(name: string, ...args: unknown[]): Promise<void>; applyFilters(name: string, value: unknown, ...args: unknown[]): Promise<unknown> };
  caller?: unknown;
}

/** What the runner's stand-in context is built from: values, and which members there are. */
export function contextInput(ctx: RunContext): ContextInput {
  const connectors: ContextInput["connectors"] = {};
  for (const [name, facade] of Object.entries(ctx.connectors ?? {})) {
    const manifest = connectorRegistry.find((c) => c.name === name);
    connectors[name] = {
      configured: (facade as { configured?: boolean }).configured === true,
      methods: (manifest?.telemetry ?? []).map((t) => t.method),
    };
  }
  const user = ctx.user
    ? {
        id: ctx.user.id,
        email: ctx.user.email,
        displayName: ctx.user.displayName ?? null,
        isAdmin: ctx.user.isAdmin === true,
        roles: [...(ctx.user.roles ?? [])],
      }
    : null;
  return {
    user,
    ...(ctx.auth ? { auth: ctx.auth } : {}),
    env: ctx.env ? { ...ctx.env } : null,
    connectors,
    members: {
      db: Boolean(ctx.db),
      http: Boolean(ctx.http),
      notifications: Boolean(ctx.notifications),
      services: Boolean(ctx.services),
      telemetry: Boolean(ctx.telemetry),
      hooks: Boolean(ctx.hooks),
    },
    ...(ctx.caller !== undefined ? { caller: ctx.caller } : {}),
  };
}

function record(v: unknown, what: string): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new RunnerCallRefusedError(`${what} is an object.`);
  return v as Record<string, unknown>;
}

function text(v: unknown, what: string, max = 256): string {
  if (typeof v !== "string" || v.length === 0 || v.length > max) throw new RunnerCallRefusedError(`${what} is a name.`);
  return v;
}

/** Decide an app runner's call against its run's context. `run.subject` is the app. */
export async function appRunnerCall({ run, op, args }: RunnerCall): Promise<unknown> {
  const ctx = run.data as RunContext | undefined;
  if (!ctx) throw new RunnerCallRefusedError("This call isn't inside an app's run.");
  switch (op) {
    case "db.run": {
      if (!ctx.db) throw new RunnerCallRefusedError(`${run.subject} has no database.`);
      return runQueryWire(sql, { schema: appSchemaName(run.subject), readOnly: run.readOnly }, args);
    }
    case "connector.call": {
      const a = record(args, "A connector call");
      const name = text(a.connector, "A connector");
      const method = text(a.method, "A method");
      const list = Array.isArray(a.args) ? a.args : [];
      const facade = ctx.connectors?.[name] as Record<string, unknown> | undefined;
      if (!facade) throw new RunnerCallRefusedError(`${run.subject} has no connector ${name} here.`);
      const fn = facade[method];
      if (typeof fn !== "function") throw new RunnerCallRefusedError(`${name}.${method} isn't a method ${run.subject} may call.`);
      return (fn as (...a: unknown[]) => unknown).apply(facade, list);
    }
    case "http.fetch": {
      if (!ctx.http) throw new RunnerCallRefusedError(`${run.subject} declares no egress.`);
      const a = record(args, "A request");
      const url = text(a.url, "A request's URL", 8192);
      const headers = Array.isArray(a.headers) ? (a.headers as Array<[string, string]>) : [];
      const body = a.body instanceof Uint8Array ? a.body : null;
      const response = await ctx.http.fetch(url, {
        method: typeof a.method === "string" ? a.method : "GET",
        headers,
        body: body ? Buffer.from(body) : undefined,
      });
      return toWireResponse(response);
    }
    case "notify.send": {
      if (!ctx.notifications) throw new RunnerCallRefusedError(`${run.subject} doesn't send notifications.`);
      return ctx.notifications.send(args);
    }
    case "telemetry.track": {
      if (!ctx.telemetry) throw new RunnerCallRefusedError(`${run.subject} has no telemetry here.`);
      const a = record(args, "A telemetry event");
      await ctx.telemetry.track(text(a.event, "An event"), a.props ?? undefined);
      return null;
    }
    case "services.request": {
      if (!ctx.services) throw new RunnerCallRefusedError(`${run.subject} asks no services here.`);
      const a = record(args, "A service request");
      const value = await ctx.services.request(text(a.provider, "A provider"), text(a.service, "A service"), a.params ?? undefined);
      return value instanceof Response ? { kind: "response", response: await toWireResponse(value) } : { kind: "data", value };
    }
    case "hooks.do": {
      if (!ctx.hooks) throw new RunnerCallRefusedError(`${run.subject} has no hooks here.`);
      const a = record(args, "A hook");
      await ctx.hooks.doAction(text(a.name, "A hook"), ...(Array.isArray(a.args) ? a.args : []));
      return null;
    }
    case "hooks.apply": {
      if (!ctx.hooks) throw new RunnerCallRefusedError(`${run.subject} has no hooks here.`);
      const a = record(args, "A filter");
      return ctx.hooks.applyFilters(text(a.name, "A filter"), a.value, ...(Array.isArray(a.args) ? a.args : []));
    }
    default:
      throw new RunnerCallRefusedError(`An app may not ask for ${String(op).slice(0, 40)}.`);
  }
}

// ── The runners: one per Registry app, kept on globalThis across dev reloads ──

const globalForRunners = globalThis as unknown as { __mixosAppRunners?: Map<string, Runner> };

function runnerFor(slug: string): Runner {
  const runners = (globalForRunners.__mixosAppRunners ??= new Map());
  let runner = runners.get(slug);
  if (!runner) {
    runner = new Runner({ id: `app:${slug}`, bundle: appBundlePath(slug), onCall: appRunnerCall });
    runners.set(slug, runner);
  }
  return runner;
}

/** Stop every app runner: for tests, and a process going down. */
export async function stopAppRunners(): Promise<void> {
  const runners = globalForRunners.__mixosAppRunners;
  if (!runners) return;
  await Promise.all([...runners.values()].map((r) => r.stop()));
  runners.clear();
}

/** One run of an app's code in its runner, with its context kept here. Fails closed. */
export async function runInAppRunner(
  slug: string,
  kind: string,
  name: string,
  input: unknown,
  ctx: RunContext,
  opts: { timeoutMs: number; readOnly?: boolean },
): Promise<unknown> {
  if (!existsSync(appBundlePath(slug))) {
    throw new RunnerUnavailableError(`${slug} has no runner bundle in this build, so it isn't run at all.`);
  }
  try {
    return await runnerFor(slug).run(
      kind,
      name,
      input,
      { subject: slug, userId: ctx.user?.id ?? null, readOnly: opts.readOnly === true, data: ctx },
      { timeoutMs: opts.timeoutMs },
    );
  } catch (error) {
    throw reviveError(error);
  }
}

// ── Routes ─────────────────────────────────────────────────────────────────

const PASS_THROUGH = Object.freeze({ safeParse: (value: unknown) => ({ success: true as const, data: value }) });

/**
 * A route's definition from its contract in the registry, for the gateway and
 * callAppRoute. Its auth tiers, roles and budget are the contract's, so every
 * check before the handler runs as in process. Its input passes through
 * untouched, and its handler is a run in the app's runner, which parses the
 * input and the output with the route's own schemas.
 */
export function remoteRouteDefinition(slug: string, modulePath: string, contract: RouteMethodContract): RouteDefinition {
  const handler = async (ctx: RunContext, input: unknown, request: Request, meta?: RouteCallMeta): Promise<unknown> => {
    const method = request.method.toUpperCase();
    const mode: RouteRunInput["mode"] = meta?.override
      ? "override"
      : contract.raw
        ? "raw"
        : BODY_METHODS.has(method)
          ? "body"
          : "query";
    const headers = [...request.headers].filter(([k]) => !WITHHELD_REQUEST_HEADERS.has(k.toLowerCase()));
    const body = mode === "raw" && request.body ? new Uint8Array(await request.arrayBuffer()) : null;
    const runInput: RouteRunInput = {
      context: contextInput(ctx),
      route: { key: modulePath, method, raw: contract.raw },
      mode,
      assembled: mode === "override" || mode === "body" ? (input as Record<string, unknown>) : null,
      pathParams: meta?.pathParams ?? {},
      request: { url: request.url, method, headers, body },
    };
    const result = (await runInAppRunner(slug, "route", modulePath, runInput, ctx, {
      timeoutMs: contract.budget.ms + RUN_SLACK_MS,
    })) as RouteRunResult;
    if (result.kind === "raw") {
      const response = responseFromWire(result.response);
      for (const h of WITHHELD_RESPONSE_HEADERS) response.headers.delete(h);
      return response;
    }
    return result.payload;
  };
  return {
    brand: ROUTE_DEFINITION,
    auth: [...contract.auth],
    roles: [...contract.roles],
    budget: { ...contract.budget },
    raw: contract.raw,
    ...(contract.summary ? { summary: contract.summary } : {}),
    ...(contract.hasInput ? { input: PASS_THROUGH as unknown as RouteDefinition["input"] } : {}),
    handler: handler as unknown as RouteDefinition["handler"],
  };
}

/**
 * A Registry app's route module, from its contract: what loadRouteModule
 * returns where the app runs in its runner, without importing its code.
 */
export function remoteRouteModule(slug: string, modulePath: string): ModuleLoad {
  const app = appRegistry.find((a) => a.slug === slug);
  const route = app?.routes?.find((r) => r.path === modulePath);
  if (!route) return { kind: "missing", key: `${slug}/api/${modulePath}/route` };
  const methods: Record<string, unknown> = {};
  for (const contract of route.methods) methods[contract.method] = remoteRouteDefinition(slug, modulePath, contract);
  return { kind: "loaded", key: `${slug}/api/${modulePath}/route`, module: methods };
}

// ── Jobs, syncs, services, MCP tools and search ───────────────────────────────

/** The app modules a handler loader names: src/lib/apps/handler-modules.ts. */
export type HandlerKind = "jobs" | "sync" | "services" | "mcp" | "search";

/** The empty context a tool's description runs with: it reads only the schema. */
const NO_CONTEXT: ContextInput = {
  user: null,
  env: null,
  connectors: {},
  members: { db: false, http: false, notifications: false, services: false, telemetry: false },
};

const described = new Map<string, Promise<Record<string, unknown>>>();

/**
 * A Registry app's MCP tool's input schema as JSON Schema, which the tools
 * list needs, from its runner: the schema is the app's code. Kept per process.
 */
export function describeRemoteTool(slug: string, name: string): Promise<Record<string, unknown>> {
  const key = `${slug}/${name}`;
  let found = described.get(key);
  if (!found) {
    found = runInAppRunner(slug, "mcp.describe", name, { context: NO_CONTEXT } satisfies HandlerRunInput, {}, { timeoutMs: 10_000 }) as Promise<
      Record<string, unknown>
    >;
    found.catch(() => described.delete(key));
    described.set(key, found);
  }
  return found;
}

/**
 * A Registry app's job, sync, service, MCP tool or search handler, as a module
 * whose exports run in its runner: what each loader returns where the app runs
 * isolated, without importing its code. The platform keeps what it did before
 * around each: a sync's loop and its state, a service's checks, a tool's
 * consent and grant, a search's result check. An MCP tool and a search run
 * read-only.
 */
export function remoteHandlerModule(slug: string, kind: HandlerKind, name: string, timeoutMs: number): Record<string, unknown> {
  const run = (runKind: string, ctx: RunContext, extra: Omit<HandlerRunInput, "context"> = {}, readOnly = false) =>
    runInAppRunner(slug, runKind, name, { context: contextInput(ctx), ...extra } satisfies HandlerRunInput, ctx, {
      timeoutMs,
      readOnly,
    });
  switch (kind) {
    case "jobs":
      return {
        default: async (ctx: RunContext) => {
          await run("job", ctx);
        },
      };
    case "sync":
      return {
        default: {
          brand: Symbol.for("mixos.sync.definition"),
          fetchPage: (ctx: RunContext, args: { from: Date; to: Date; cursor?: string | null }) =>
            run("sync.fetchPage", ctx, { from: args.from, to: args.to, cursor: args.cursor ?? null }),
          upsert: async (ctx: RunContext, items: unknown[]) => {
            await run("sync.upsert", ctx, { items });
          },
          onDrained: async (ctx: RunContext) => {
            await run("sync.onDrained", ctx);
          },
        },
      };
    case "services":
      return {
        default: async (ctx: RunContext, params: unknown) => {
          const answer = (await run("service", ctx, { arg: params })) as ServiceRunResult;
          return answer.kind === "response" ? responseFromWire(answer.response) : answer.value;
        },
      };
    case "mcp":
      return {
        default: (ctx: RunContext, input: unknown) => run("mcp", ctx, { arg: input }, true),
        inputSchema: PASS_THROUGH,
      };
    case "search":
      return { default: (ctx: RunContext, input: unknown) => run("search", ctx, { arg: input }, true) };
  }
}

// ── Hooks ──────────────────────────────────────────────────────────────────

/** What the hook system's registrar takes: src/lib/hooks/types.ts HookRegistrar. */
interface Registrar {
  addAction(hookName: string, callback: (...args: unknown[]) => unknown, priority?: number): void;
  addFilter(hookName: string, callback: (...args: unknown[]) => unknown, priority?: number): void;
}

/**
 * Register a Registry app's hooks.ts, run in its runner: each registration
 * it made is registered here, through `registrar` (so consent and the
 * entrypoint rules hold as in process), as a stand-in that calls the real
 * callback in the runner. `fire` is what the app's own doAction and
 * applyFilters reach: the platform's registrar for it.
 */
export async function registerRemoteHooks(slug: string, registrar: Registrar, fire: NonNullable<RunContext["hooks"]>): Promise<number> {
  const context: ContextInput = { ...NO_CONTEXT, members: { ...NO_CONTEXT.members, hooks: true } };
  const ctx: RunContext = { hooks: fire };
  const registrations = (await runInAppRunner(slug, "hooks.register", "hooks", { context } satisfies HandlerRunInput, ctx, {
    timeoutMs: 10_000,
  })) as HookRegistration[];
  for (const reg of registrations) {
    const standIn = (...args: unknown[]) =>
      runInAppRunner(slug, "hooks.invoke", String(reg.index), { context, args } satisfies HandlerRunInput, ctx, { timeoutMs: 5_000 });
    if (reg.type === "action") registrar.addAction(reg.hook, standIn, reg.priority);
    else registrar.addFilter(reg.hook, standIn, reg.priority);
  }
  return registrations.length;
}

