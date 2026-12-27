-- Qorvex per-user portfolio storage
-- Paste this whole file into the Supabase SQL Editor and run it.

create extension if not exists pgcrypto;

create table if not exists public.portfolios (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null default 'Primary Portfolio',
  holdings jsonb not null default '{"cashUsd":0,"holdings":[],"options":[]}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint portfolios_user_id_name_key unique (user_id, name)
);

-- Keep updated_at current on every update.
create or replace function public.set_portfolios_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists portfolios_set_updated_at on public.portfolios;
create trigger portfolios_set_updated_at
before update on public.portfolios
for each row
execute function public.set_portfolios_updated_at();

-- Row Level Security: each authenticated user can only access their own rows.
alter table public.portfolios enable row level security;

drop policy if exists "Portfolios are selectable by owner" on public.portfolios;
create policy "Portfolios are selectable by owner"
on public.portfolios
for select
to authenticated
using (auth.uid() = user_id);

drop policy if exists "Portfolios are insertable by owner" on public.portfolios;
create policy "Portfolios are insertable by owner"
on public.portfolios
for insert
to authenticated
with check (auth.uid() = user_id);

drop policy if exists "Portfolios are updatable by owner" on public.portfolios;
create policy "Portfolios are updatable by owner"
on public.portfolios
for update
to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "Portfolios are deletable by owner" on public.portfolios;
create policy "Portfolios are deletable by owner"
on public.portfolios
for delete
to authenticated
using (auth.uid() = user_id);

-- Optional but recommended: force RLS for table owner contexts too.
alter table public.portfolios force row level security;

-- Privileges required for Supabase PostgREST (anon/authenticated roles).
-- RLS policies above restrict which rows are accessible.
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.portfolios to authenticated;
grant select, insert, update, delete on public.portfolios to service_role;

-- Helpful index for the common lookup pattern.
create index if not exists portfolios_user_id_updated_at_idx
on public.portfolios (user_id, updated_at desc);
