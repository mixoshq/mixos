/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * One runner bundle per registered connector (Item 7b):
 * `runner-bundles/connectors/<name>/bundle.mjs`, the connector's code and
 * src/lib/runners/connector-host.ts in one file, which a connector runner
 * loads (src/lib/runners/remote-connector.ts). Run by `npm run prebuild`,
 * after the registry generator, so `npm run build` makes them and the image
 * carries them (next.config.ts traces the folder).
 *
 * What a bundle doesn't carry:
 *
 *   - **Other connectors.** The generated connector registry is replaced by
 *     one holding this connector's manifest alone.
 *   - **The database and the platform's connector config.** `@/lib/db/*`, and
 *     the `./config` HttpConnector imports only to renew a grant, are stubs
 *     whose every member throws: a runner renews a grant through the
 *     platform, and reaches no database. A connector that imports one loads,
 *     and fails where it uses it.
 *
 * Fails the build when a bundle can't be made: a connector the tier would run
 * isolated must have one. Skipped on Vercel, which has no runners.
 */

import fs from "node:fs";
import path from "node:path";
import { build, type Plugin } from "esbuild";
import type { ConnectorManifest } from "../src/lib/connectors/types";
import type { AppManifest } from "../src/lib/apps/types";

const ROOT = path.resolve(__dirname, "..");
export const BUNDLE_ROOT = path.join(ROOT, "runner-bundles");
const HOST = path.join(ROOT, "src/lib/runners/connector-host.ts");
const APP_HOST = path.join(ROOT, "src/lib/runners/app-host.ts");
const APP_ROUTE_RUNTIME = path.join(ROOT, "src/lib/runners/app-route-runtime.ts");
const HTTP_CONNECTOR = path.join(ROOT, "src/lib/connectors/http-connector.ts");

const UNAVAILABLE = (what: string) => `
const refuse = () => { throw new Error(${JSON.stringify(`${what} isn't available in a connector's runner: the platform holds it.`)}); };
module.exports = new Proxy({}, {
  get(_, key) {
    if (key === "__esModule" || typeof key === "symbol") return undefined;
    return new Proxy(function () {}, { apply: refuse, get: refuse, construct: refuse });
  },
});
`;

function runnerStubs(manifest: ConnectorManifest & { name: string }): Plugin {
  return {
    name: "mixos-runner-stubs",
    setup(b) {
      b.onResolve({ filter: /^@\/generated\/connector-registry$/ }, () => ({ path: "connector-registry", namespace: "mixos-runner" }));
      b.onResolve({ filter: /^@\/lib\/db(\/.*)?$/ }, (args) => ({ path: args.path, namespace: "mixos-runner-unavailable" }));
      b.onResolve({ filter: /^\.\/config$/ }, (args) =>
        path.resolve(args.importer) === HTTP_CONNECTOR ? { path: "connector-config", namespace: "mixos-runner-unavailable" } : undefined,
      );
      b.onResolve({ filter: /^@\/lib\/connectors\/config$/ }, () => ({ path: "connector-config", namespace: "mixos-runner-unavailable" }));
      b.onLoad({ filter: /.*/, namespace: "mixos-runner" }, () => ({
        contents: `export const connectorRegistry = [${JSON.stringify(manifest)}];`,
        loader: "js",
      }));
      b.onLoad({ filter: /.*/, namespace: "mixos-runner-unavailable" }, (args) => ({
        contents: UNAVAILABLE(args.path === "connector-config" ? "The connector config" : `The database (${args.path})`),
        loader: "js",
      }));
    },
  };
}

/**
 * A Registry app's bundle: its own code, the app host, and the platform's
 * pure modules. The route pipeline, the database client, Next's server
 * modules and callAppRoute are stubs: none of them runs in a runner.
 */
function appStubs(): Plugin {
  return {
    name: "mixos-app-runner-stubs",
    setup(b) {
      b.onResolve({ filter: /^@\/lib\/apps\/route$/ }, () => ({ path: APP_ROUTE_RUNTIME }));
      b.onResolve({ filter: /^@\/lib\/db\// }, (args) =>
        args.path === "@/lib/db/query" ? undefined : { path: args.path, namespace: "mixos-runner-unavailable" },
      );
      b.onResolve({ filter: /^@\/lib\/apps\/call$/ }, (args) => ({ path: args.path, namespace: "mixos-runner-unavailable" }));
      b.onResolve({ filter: /^next(\/.*)?$/ }, (args) => ({ path: args.path, namespace: "mixos-runner-unavailable" }));
      b.onResolve({ filter: /^@\/lib\/connectors\/config$/ }, (args) => ({ path: args.path, namespace: "mixos-runner-unavailable" }));
      b.onLoad({ filter: /.*/, namespace: "mixos-runner-unavailable" }, (args) => ({
        contents: UNAVAILABLE(`${args.path}`),
        loader: "js",
      }));
    },
  };
}

/** A Registry app's route files, by the path its contract gives them. */
export function appRouteFiles(manifest: AppManifest, appsDir: string = path.join(ROOT, "apps")): Record<string, string> {
  const files: Record<string, string> = {};
  for (const route of manifest.routes ?? []) {
    files[route.path] = path.join(appsDir, manifest.slug, "api", route.path, "route.ts");
  }
  return files;
}

/** A Registry app's handler files, by `<kind>/<name>`: jobs, syncs, services, MCP tools, search. */
export function appHandlerFiles(manifest: AppManifest, appsDir: string = path.join(ROOT, "apps")): Record<string, string> {
  const files: Record<string, string> = {};
  const add = (dir: string, names: Array<{ name: string }> | undefined) => {
    for (const { name } of names ?? []) files[`${dir}/${name}`] = path.join(appsDir, manifest.slug, dir, `${name}.ts`);
  };
  add("jobs", manifest.schedules);
  add("sync", manifest.sync);
  add("services", manifest.provides);
  add("mcp", manifest.mcp);
  add("search", manifest.search);
  return files;
}

/** A Registry app's hooks.ts, if it has one. */
export function appHooksFile(manifest: AppManifest, appsDir: string = path.join(ROOT, "apps")): string | null {
  const file = path.join(appsDir, manifest.slug, "hooks.ts");
  return fs.existsSync(file) ? file : null;
}

/** Build one Registry app's bundle into `outRoot/apps/<slug>/bundle.mjs`. */
export async function buildAppBundle(
  manifest: AppManifest,
  outRoot: string = BUNDLE_ROOT,
  routeFiles: Record<string, string> = appRouteFiles(manifest),
  handlerFiles: Record<string, string> = appHandlerFiles(manifest),
  hooksFile: string | null = appHooksFile(manifest),
): Promise<string> {
  const outfile = path.join(outRoot, "apps", manifest.slug, "bundle.mjs");
  const entries = Object.entries(routeFiles);
  const handlers = Object.entries(handlerFiles);
  await build({
    stdin: {
      contents:
        entries.map(([, file], i) => `import * as r${i} from ${JSON.stringify(file)};`).join("\n") +
        "\n" +
        handlers.map(([, file], i) => `import * as h${i} from ${JSON.stringify(file)};`).join("\n") +
        (hooksFile ? `\nimport * as hooksModule from ${JSON.stringify(hooksFile)};` : "") +
        `\nimport { serveApp } from ${JSON.stringify(APP_HOST)};\n` +
        `export const run = serveApp({ manifest: ${JSON.stringify(manifest)}, routes: { ` +
        entries.map(([key], i) => `${JSON.stringify(key)}: r${i}`).join(", ") +
        ` }, handlers: { ` +
        handlers.map(([key], i) => `${JSON.stringify(key)}: h${i}`).join(", ") +
        ` }${hooksFile ? ", hooks: hooksModule" : ""} });\n`,
      resolveDir: ROOT,
      sourcefile: `runner-entry-app-${manifest.slug}.ts`,
      loader: "ts",
    },
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    outfile,
    tsconfig: path.join(ROOT, "tsconfig.json"),
    plugins: [appStubs()],
    define: { "process.env.NODE_ENV": '"production"' },
    banner: { js: 'import { createRequire as __mixosRequire } from "node:module";\nconst require = __mixosRequire(import.meta.url);' },
    legalComments: "none",
    logLevel: "silent",
  });
  return outfile;
}

/** Build one connector's bundle into `outRoot/connectors/<name>/bundle.mjs`. */
export async function buildConnectorBundle(
  manifest: ConnectorManifest & { name: string },
  outRoot: string = BUNDLE_ROOT,
  indexPath: string = path.join(ROOT, "connectors", manifest.name, "index.ts"),
): Promise<string> {
  const outfile = path.join(outRoot, "connectors", manifest.name, "bundle.mjs");
  await build({
    stdin: {
      contents:
        `import * as mod from ${JSON.stringify(indexPath)};\n` +
        `import { serveConnector } from ${JSON.stringify(HOST)};\n` +
        `export const run = serveConnector(mod);\n`,
      resolveDir: ROOT,
      sourcefile: `runner-entry-${manifest.name}.ts`,
      loader: "ts",
    },
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    outfile,
    tsconfig: path.join(ROOT, "tsconfig.json"),
    plugins: [runnerStubs(manifest)],
    define: { "process.env.NODE_ENV": '"production"' },
    // A CommonJS dependency's require() of a Node builtin.
    banner: { js: 'import { createRequire as __mixosRequire } from "node:module";\nconst require = __mixosRequire(import.meta.url);' },
    legalComments: "none",
    logLevel: "silent",
  });
  return outfile;
}

async function main() {
  if (process.env.VERCEL) {
    console.log("Runner bundles: skipped on Vercel, which has no runners.");
    return;
  }
  const { connectorRegistry } = await import("../src/generated/connector-registry");
  fs.rmSync(path.join(BUNDLE_ROOT, "connectors"), { recursive: true, force: true });
  const failed: string[] = [];
  for (const manifest of connectorRegistry) {
    try {
      await buildConnectorBundle(manifest as ConnectorManifest & { name: string });
    } catch (error) {
      failed.push(`  - ${manifest.name}: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
    }
  }
  const { registryInstalls } = await import("../src/generated/registry-installs");
  const { appRegistry } = await import("../src/generated/app-registry");
  fs.rmSync(path.join(BUNDLE_ROOT, "apps"), { recursive: true, force: true });
  let apps = 0;
  for (const install of registryInstalls.filter((i) => i.kind === "app")) {
    const manifest = appRegistry.find((a) => a.slug === install.slug);
    if (!manifest) continue;
    try {
      await buildAppBundle(manifest);
      apps++;
    } catch (error) {
      failed.push(`  - app ${install.slug}: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
    }
  }
  if (failed.length > 0) {
    console.error(`Runner bundles: ${failed.length} couldn't be bundled, and wouldn't run isolated:\n${failed.join("\n")}`);
    process.exit(1);
  }
  console.log(`Runner bundles: ${connectorRegistry.length} connector bundle(s) and ${apps} Registry app bundle(s) in runner-bundles/.`);
}

if (require.main === module) void main();
