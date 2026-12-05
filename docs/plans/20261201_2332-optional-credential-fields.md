# A connector's credential field can be optional

## Context

SendGrid's `connector.json` declares two credential fields: `apiKey`, and
`baseUrl` labelled "API host (optional)", which only an EU regional subuser
fills in. The rest of MixOS already treats `baseUrl` as optional. Both save
paths skip a blank field, and readiness (`connectorConfigState`) looks only at
`auth.credentialKeys`, which is `["apiKey"]`. The forms disagree. The
Configure wizard and an app's own credentials both mark every field required,
with an asterisk, until anything has been saved. So an admin has to invent a
host for a field whose label says it is optional.

The label is also the only place "optional" is said. The step title and the
summary join every field's label ("Save your API Key and API host
(optional)"), and once anything is saved every field reads "Already saved",
the optional one never filled in included.

## Decisions (confirmed with the user 2026-12-01)

1. **An explicit flag:** `"optional": true` on a `credentialFields` entry. A
   field without it is required, as today. MixOS says "(optional)" itself, so
   an author's label drops it.
2. **Blank keeps the saved value,** for an optional field as for any other.
   There is no way to clear one from the form.
3. **A missing optional field leaves the connector set up:** Configured, and
   ready for apps.
4. **SendGrid adopts it:** `"optional": true` on `baseUrl`, labelled "API
   host".
5. **Its own branch and PR,** apart from the Methods-tab follow-up.

### Decided here

- **The build refuses an optional field the connector can't work without:**
  one of `auth.credentialKeys` (with authorization code's default
  `clientId`/`clientSecret`), the webhook's `secretKey`, or a sign-in
  connector's `clientId`/`clientSecret`. Readiness requires those, so
  "optional" would be a promise the form can't keep.
- **The form's rule for a field without the flag doesn't change:** it is
  required until something is saved. Making every unflagged field required
  per field would break an installed connector that never declared the flag,
  such as SendGrid before it does: an admin couldn't update the API key
  without inventing a host.
- **"Already saved" is per field.** The page passes the keys of the saved
  credential fields, never their values, for the shared row and for each
  app's own, so the hint and the dots show only on a field that holds a value.
- **The step title and the summary name the required fields only.**
- **Readiness with no `credentialKeys`** (the "any credential at all" rule)
  ignores optional fields: a saved optional host alone doesn't make a
  connector configured.
- **Review before install marks an optional field** in "Credentials an admin
  enters".
- **Connector schema v1 changes in place.** Its `since` is already
  "unreleased", from `signIn`, so the release that reads `optional` stamps
  itself as the first reader, and mixos.org holds a connector that uses it to
  that release.

## File-level changes

| File | Change |
|---|---|
| `src/lib/connectors/types.ts` | `CredentialField.optional?: boolean` |
| `scripts/manifest-schemas.ts` | `optional` on `credentialFieldSchema`; the refusal above, beside the check that every referenced key is declared |
| `scripts/generate-project-registry.ts` | The field type carries `optional` |
| `src/lib/connectors/status.ts` | The no-`credentialKeys` rule skips optional fields |
| `src/lib/connectors/reach.ts` | `OwnCredentialStatus.savedKeys` |
| `src/app/(main)/admin/connectors/page.tsx` | `savedCredentialKeys` on each connector, and `savedKeys` on each app's own credentials |
| `src/components/admin/connector-registry-list.tsx` | `ConnectorWithStatus.savedCredentialKeys` |
| `src/components/admin/connector-configure-dialog.tsx` | "(optional)" and no asterisk on an optional field; per-field "Already saved"; required fields only in the step title and summary |
| `src/components/admin/app-credentials-panel.tsx` | The same for an app's own credentials |
| `src/lib/repository/review.ts` | "(optional)" in "Credentials an admin enters" |
| `scripts/json-schemas.ts`, `docs/schemas/connector/v1.json` | Regenerated, and the exception recorded |
| `connectors/AGENTS.md`, `docs/connectors/credentials.md` | How to declare one |
| SendGrid (`connectors/sendgrid-07e442d7`, a local folder with no repository yet) | `"optional": true` on `baseUrl`, labelled "API host" |

## Verification

- `npm run typecheck`, `npm run lint`, `npm test`.
- Schema tests: `optional` accepted on a field; refused on a `credentialKeys`
  key, on authorization code's default keys, on a webhook secret and on a
  sign-in key; JSON schemas not stale (`npx tsx scripts/json-schemas.ts --check`).
- `connectorConfigState`: an optional value alone isn't configured when no
  `credentialKeys` are declared.
- Dialog render tests: an optional field has "(optional)" and no asterisk; a
  required one keeps its asterisk until something is saved; "Already saved"
  only on saved keys; the step title names required fields only. The same
  for an app's own credentials panel.
- By hand: SendGrid on a local instance saves with the API host blank, and
  reads Configured.

## As built

- **A public API whose only fields are optional is ready with nothing
  saved:** the "no fields at all" readiness rule became "no required field".
- **The credentials step's button is Next,** at the user's request: it saves
  what was typed and moves on, and with nothing typed on a set already saved
  it only moves on, without an empty save in the audit log. The separate
  "Save credentials" / "Update credentials" button, and the plain Next that
  appeared beside it once the step was done, are gone.
- **SendGrid's change lives outside this repository:** it has no repository
  of its own yet, so its `connector.json` was changed in a local copy only.
