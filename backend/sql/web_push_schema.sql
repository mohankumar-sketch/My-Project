-- Run this SQL once in Supabase -> SQL Editor -> New query -> Run.
-- Stores Web Push subscriptions and a persistent deduplication ledger for IMD alerts.
-- Row Level Security (RLS) is enabled with NO public policies, so only the backend's
-- SUPABASE_SERVICE_ROLE_KEY can read or modify these tables.

create table if not exists public.push_subscriptions (
  endpoint text primary key,
  p256dh text not null,
  auth text not null,
  district text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_push_subscriptions_district
  on public.push_subscriptions (lower(district));

create table if not exists public.dispatched_alerts (
  dedupe_key text primary key,
  source text not null default 'IMD',
  title text not null,
  sent_at timestamptz not null default now()
);

create index if not exists idx_dispatched_alerts_sent_at
  on public.dispatched_alerts (sent_at desc);

alter table public.push_subscriptions enable row level security;
alter table public.dispatched_alerts enable row level security;
