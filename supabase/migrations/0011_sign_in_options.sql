-- This Source Code Form is subject to the terms of the Mozilla Public
-- License, v. 2.0. If a copy of the MPL was not distributed with this
-- file, You can obtain one at https://mozilla.org/MPL/2.0/.

-- ============================================================================
-- Sign-in options: providers people sign in with, and a second factor
-- (docs/plans/20261201_2048-sign-in-options.md).
--
--   user_identities   One row per provider account linked to a person:
--                     (provider, subject) in the provider's own namespace, the
--                     connector's name and the provider's stable user id.
--                     Never keyed on an email. A subject belongs to one person
--                     and a person has at most one account per provider.
--   user_two_factor   A person's second factor: which method, and its secret,
--                     encrypted with USER_OAUTH_ENCRYPTION_KEY.
--                     `last_used_step` is the authenticator time step of the
--                     last code accepted, so a code can't be used twice.
--   rate_buckets      A `user` scope, for the limit on second-factor codes,
--                     which is per person rather than per address.
--
-- Which options are offered, in what order, and who must use a second factor
-- are one JSON value in platform_settings, key `authentication`
-- (src/lib/auth/settings.ts). Absent, it means today's behaviour: password
-- only, existing accounts only, no second factor required.
-- ============================================================================

create table public.user_identities (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.users(id) on delete cascade,
  provider      text not null,
  subject       text not null check (length(subject) between 1 and 255),
  -- The email the provider reported when the row was written. For display
  -- ("Linked as ana@example.com"); never used to find the person again.
  email         text,
  created_at    timestamptz not null default now(),
  last_login_at timestamptz,
  unique (provider, subject),
  unique (user_id, provider)
);

create index idx_user_identities_user on public.user_identities (user_id);

alter table public.user_identities enable row level security;

create table public.user_two_factor (
  user_id          uuid primary key references public.users(id) on delete cascade,
  method           text not null,
  encrypted_secret text not null,
  last_used_step   bigint,
  created_at       timestamptz not null default now()
);

alter table public.user_two_factor enable row level security;

alter table public.rate_buckets drop constraint if exists rate_buckets_scope_check;
alter table public.rate_buckets add constraint rate_buckets_scope_check
  check (scope in ('ip', 'user_app', 'route', 'api_key', 'user'));

insert into public.platform_settings (key, value)
values ('platform_schema_version', '11')
on conflict (key) do update
  set value = excluded.value,
      updated_at = now();
