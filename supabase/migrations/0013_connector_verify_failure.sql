-- This Source Code Form is subject to the terms of the Mozilla Public
-- License, v. 2.0. If a copy of the MPL was not distributed with this
-- file, You can obtain one at https://mozilla.org/MPL/2.0/.

-- ============================================================================
-- The last Verify that failed, beside the last one that passed
-- (`last_verified_*`), for the Verified row on the connector dialog's
-- Configuration tab (src/lib/connectors/config.ts).
--
-- A pass clears the failure, so a failure on record is always the latest
-- check, and its reason stays on screen after a reload. A failure leaves the
-- last pass alone: "it worked on Tuesday" is still true. Saving credentials
-- that differ from the stored ones, or a new grant from Connect, clears both:
-- neither says anything about credentials nobody has checked.
--
-- `last_verify_failure` holds what Verify showed the admin: the platform's own
-- message and hint, the provider's request id, and the category. Never a
-- credential, and never the provider's response body.
-- ============================================================================

alter table public.connector_configs
  add column last_verify_failed_at timestamptz,
  add column last_verify_failure jsonb;

insert into public.platform_settings (key, value)
values ('platform_schema_version', '13')
on conflict (key) do update
  set value = excluded.value,
      updated_at = now();
