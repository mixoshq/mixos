/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * A route's input from strings: the query string and path params, coerced by
 * the route's own schema. Apart from ./route.ts, which uses it, so a Registry
 * app's runner can do the same with the schema it holds.
 */

import type { z } from "zod";

// ============================================================
// Input assembly
// ============================================================

/**
 * Query strings are all strings; a schema declaring `limit: z.number()` would
 * reject `"20"` for a request that is entirely well-formed. The MCP broker
 * never had this problem — its arguments arrive as typed JSON — so there is no
 * precedent to copy, and the alternative (making every app author remember
 * `z.coerce`) is exactly the kind of thing an unreviewed agent forgets.
 *
 * So the pipeline coerces, driven by the schema's own declared field types. It
 * walks one level of the object shape, unwrapping the wrappers that do not
 * change the underlying type, and converts only where the target is
 * unambiguous. Anything it cannot read, it leaves alone for Zod to reject.
 */
/** Wrappers that change a field's cardinality or default, never its base type. */
const TRANSPARENT_WRAPPERS = new Set([
  "optional",
  "nullable",
  "default",
  "prefault",
  "catch",
  "readonly",
  "nonoptional",
]);

/** Peel the transparent wrappers off a schema node and return the node itself. */
function unwrapSchema(schema: unknown, depth = 0): unknown {
  if (depth > 8 || typeof schema !== "object" || schema === null) return schema;
  const def = (schema as { def?: { type?: string; innerType?: unknown } }).def;
  if (!def || typeof def.type !== "string") return schema;
  if (TRANSPARENT_WRAPPERS.has(def.type) && def.innerType) {
    return unwrapSchema(def.innerType, depth + 1);
  }
  return schema;
}

function innerTypeName(schema: unknown): string | undefined {
  const def = (unwrapSchema(schema) as { def?: { type?: string } } | null)?.def;
  return typeof def?.type === "string" ? def.type : undefined;
}

function coerceScalar(value: string, target: string | undefined): unknown {
  if (target === "number") {
    const n = Number(value);
    // An unparseable number is left as the original string so Zod reports
    // "expected number, received string" against the value the caller sent,
    // rather than a NaN the caller never wrote.
    return value.trim() !== "" && Number.isFinite(n) ? n : value;
  }
  if (target === "boolean") {
    if (value === "true") return true;
    if (value === "false") return false;
    return value;
  }
  if (target === "bigint") {
    try {
      return BigInt(value);
    } catch {
      return value;
    }
  }
  return value;
}

export function coerceQueryInput(
  schema: z.ZodType | undefined,
  raw: Record<string, string | string[]>,
): Record<string, unknown> {
  const shape = (schema as { def?: { shape?: Record<string, unknown> } } | undefined)?.def?.shape;
  if (!shape) return raw;

  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    const field = shape[key];
    if (!field) {
      out[key] = value;
      continue;
    }
    const target = innerTypeName(field);
    if (target === "array") {
      // Read `element` off the UNWRAPPED node: for `z.array(z.number()).optional()`
      // the declared field is the optional wrapper, which has no `element` of its
      // own, and reading through it silently skipped every array coercion.
      const element = (unwrapSchema(field) as { def?: { element?: unknown } }).def
        ?.element;
      const elementTarget = innerTypeName(element);
      const items = Array.isArray(value) ? value : [value];
      out[key] = items.map((v) => coerceScalar(v, elementTarget));
      continue;
    }
    out[key] = Array.isArray(value)
      ? value.map((v) => coerceScalar(v, target))
      : coerceScalar(value, target);
  }
  return out;
}

export const BODY_METHODS = new Set(["POST", "PUT", "PATCH"]);

export function queryOf(request: Request): Record<string, string | string[]> {
  const url = new URL(request.url);
  const raw: Record<string, string | string[]> = {};
  for (const key of new Set(url.searchParams.keys())) {
    const all = url.searchParams.getAll(key);
    raw[key] = all.length > 1 ? all : all[0];
  }
  return raw;
}

/**
 * Coerce a bag of raw strings (dynamic path segments) against the schema.
 *
 * A path segment is exactly as much a string as a query parameter, and skipping
 * it meant a route declaring `input: z.object({ id: z.number() })` for
 * `items/[id]` could never validate — the one shape where the parameter name is
 * fixed by the filesystem and the author has no chance to notice.
 */
export function coerceStrings(
  schema: z.ZodType | undefined,
  values: Record<string, string>,
): Record<string, unknown> {
  return coerceQueryInput(schema, values);
}

