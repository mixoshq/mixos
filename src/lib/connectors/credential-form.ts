/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import type { CredentialField } from "./types";

/**
 * How one credential field reads on an admin form: the shared credentials on
 * a connector's Configuration tab, and an app's own (components/admin/app-credentials-panel.tsx).
 *
 * - An optional field (`optional: true` in connector.json) says so in its
 *   label, which MixOS writes so no author has to, and is never required.
 * - Any other field is required until something is saved. After that, blank
 *   keeps what is stored, as the save actions do, so nothing is required: a
 *   connector that never declared which fields are optional must still let an
 *   admin replace its key without inventing a value for the rest.
 * - "Already saved", and the dots, only on a field that holds a value.
 *
 * Pure and safe on the client.
 */
export function credentialFieldView(
  field: CredentialField,
  saved: {
    /** Anything is stored for this credential set. */
    any: boolean;
    /** This field holds a value. */
    field: boolean;
  },
): { label: string; required: boolean; hint: string | undefined; placeholder: string } {
  return {
    label: field.optional ? `${field.label} (optional)` : field.label,
    required: !field.optional && !saved.any,
    hint: saved.field ? "Already saved. Leave blank to keep the current value." : undefined,
    placeholder: saved.field ? "••••••••" : `Enter ${field.label}`,
  };
}

/**
 * The fields a setup asks for by name, as in "Save your API Key": the required
 * ones, since the step completes without the rest. Every field when none is
 * required, so the step still names what it saves.
 */
export function credentialNames(fields: readonly CredentialField[]): string {
  const required = fields.filter((f) => !f.optional);
  return (required.length > 0 ? required : fields).map((f) => f.label).join(" and ");
}
