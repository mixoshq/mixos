-- This Source Code Form is subject to the terms of the Mozilla Public
-- License, v. 2.0. If a copy of the MPL was not distributed with this
-- file, You can obtain one at https://mozilla.org/MPL/2.0/.

-- ============================================================================
-- The latest call to each connector method, for the Last used badge on the
-- connector dialog's Methods tab (getLastMethodCalls in
-- src/lib/connectors/observed.ts).
--
-- That query probes once per declared method for its newest row. Without this,
-- the only way to it is the (source_type, source_slug, created_at) index, which
-- walks a connector's whole retained history to find a method called rarely.
-- Partial, like the route, egress and prune ones (0001, 0007, 0010), so it
-- costs the other inserts nothing.
-- ============================================================================

create index idx_telemetry_events_connector_method
  on public.telemetry_events (source_slug, event_name, created_at desc)
  where source_type = 'connector';

insert into public.platform_settings (key, value)
values ('platform_schema_version', '12')
on conflict (key) do update
  set value = excluded.value,
      updated_at = now();
