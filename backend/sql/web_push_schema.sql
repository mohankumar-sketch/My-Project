-- Run this SQL once in Supabase -> SQL Editor -> New query -> Run.
-- Safe to re-run on an existing database: uses IF NOT EXISTS / ADD COLUMN IF NOT EXISTS.
-- Row Level Security (RLS) is enabled with NO public policies, so only the backend's
-- SUPABASE_SERVICE_ROLE_KEY can read or modify these tables.

create table if not exists public.push_subscriptions (
  endpoint text primary key,
  p256dh text not null,
  auth text not null,
  secret_hash text,
  district text,
  lat double precision,
  lng double precision,
  location_updated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Migration for databases created before location-based alerts & per-subscription secrets:
alter table public.push_subscriptions
  add column if not exists secret_hash text,
  add column if not exists lat double precision,
  add column if not exists lng double precision,
  add column if not exists location_updated_at timestamptz;

create index if not exists idx_push_subscriptions_district
  on public.push_subscriptions (lower(district));

-- Legacy global ledger (kept for reference; no longer used by the per-user dispatcher).
create table if not exists public.dispatched_alerts (
  dedupe_key text primary key,
  source text not null default 'IMD',
  title text not null,
  sent_at timestamptz not null default now()
);

-- Per-user duplicate tracking + Orange -> Red escalation.
-- Automatically cleared when a user unsubscribes (ON DELETE CASCADE)
-- and pruned on each scheduled dispatch run once expires_at < now().
create table if not exists public.push_user_deliveries (
  endpoint text not null references public.push_subscriptions(endpoint) on delete cascade,
  alert_id text not null,
  tier text not null check (tier in ('ORANGE', 'RED')),
  expires_at timestamptz not null,
  sent_at timestamptz not null default now(),
  primary key (endpoint, alert_id)
);

create index if not exists idx_push_user_deliveries_expires_at
  on public.push_user_deliveries (expires_at);

alter table public.push_subscriptions enable row level security;
alter table public.dispatched_alerts enable row level security;
alter table public.push_user_deliveries enable row level security;

-- Ensure anon and authenticated have zero table access, and grant CRUD strictly to service_role.
revoke all on table public.push_subscriptions from anon, authenticated;
revoke all on table public.dispatched_alerts from anon, authenticated;
revoke all on table public.push_user_deliveries from anon, authenticated;

grant usage on schema public to service_role;
grant select, insert, update, delete on table public.push_subscriptions to service_role;
grant select, insert, update, delete on table public.dispatched_alerts to service_role;
grant select, insert, update, delete on table public.push_user_deliveries to service_role;
