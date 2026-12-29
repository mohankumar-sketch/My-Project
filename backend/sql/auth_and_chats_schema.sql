-- Run this SQL once in Supabase -> SQL Editor -> New query -> Run.
-- Safe to re-run: uses IF NOT EXISTS / DROP POLICY IF EXISTS / CREATE OR REPLACE.
-- Passwords are stored and hashed exclusively by Supabase Auth (auth.users).
-- Row Level Security (RLS) ensures each user can only read and modify their own rows.

create extension if not exists pgcrypto;

-- 1. User profiles (public non-email profile + optional consent-gated home coordinates)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique,
  display_name text,
  avatar_url text,
  home_lat double precision,
  home_lng double precision,
  home_label text,
  home_updated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_username_format check (
    username is null or username ~ '^[a-zA-Z0-9_]{3,24}$'
  ),
  constraint profiles_home_lat_range check (
    home_lat is null or (home_lat >= -90 and home_lat <= 90)
  ),
  constraint profiles_home_lng_range check (
    home_lng is null or (home_lng >= -180 and home_lng <= 180)
  )
);

-- Enforce case-insensitive uniqueness on usernames (e.g. "Alice" and "alice" cannot both exist).
create unique index if not exists idx_profiles_username_lower
  on public.profiles (lower(username))
  where username is not null;

-- Keep updated_at current automatically.
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- Automatically create a profile row when a new Supabase Auth user signs up (email or Google).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  raw_username text;
  clean_username text;
  raw_display_name text;
  raw_avatar_url text;
begin
  raw_username := nullif(trim(coalesce(new.raw_user_meta_data ->> 'username', '')), '');
  if raw_username is not null and raw_username ~ '^[a-zA-Z0-9_]{3,24}$' then
    clean_username := lower(raw_username);
  else
    clean_username := null;
  end if;

  raw_display_name := nullif(trim(coalesce(
    new.raw_user_meta_data ->> 'display_name',
    new.raw_user_meta_data ->> 'full_name',
    new.raw_user_meta_data ->> 'name',
    ''
  )), '');

  raw_avatar_url := nullif(trim(coalesce(
    new.raw_user_meta_data ->> 'avatar_url',
    new.raw_user_meta_data ->> 'picture',
    ''
  )), '');

  insert into public.profiles (id, username, display_name, avatar_url)
  values (new.id, clean_username, raw_display_name, raw_avatar_url)
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

alter table public.profiles enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles for select
  to authenticated
  using (auth.uid() = id);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
  on public.profiles for insert
  to authenticated
  with check (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

drop policy if exists "profiles_delete_own" on public.profiles;
create policy "profiles_delete_own"
  on public.profiles for delete
  to authenticated
  using (auth.uid() = id);

revoke all on table public.profiles from anon;
grant select, insert, update, delete on table public.profiles to authenticated;
grant select, insert, update, delete on table public.profiles to service_role;

-- 2. Synced AI chats (logged-in users only)
create table if not exists public.ai_chats (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'New chat',
  title_edited boolean not null default false,
  excluded_shelter_ids text[] not null default '{}',
  last_shelter_id text,
  flow_state jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_ai_chats_user_updated
  on public.ai_chats (user_id, updated_at desc);

drop trigger if exists trg_ai_chats_updated_at on public.ai_chats;
create trigger trg_ai_chats_updated_at
  before update on public.ai_chats
  for each row execute function public.set_updated_at();

alter table public.ai_chats enable row level security;

drop policy if exists "ai_chats_select_own" on public.ai_chats;
create policy "ai_chats_select_own"
  on public.ai_chats for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "ai_chats_insert_own" on public.ai_chats;
create policy "ai_chats_insert_own"
  on public.ai_chats for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "ai_chats_update_own" on public.ai_chats;
create policy "ai_chats_update_own"
  on public.ai_chats for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "ai_chats_delete_own" on public.ai_chats;
create policy "ai_chats_delete_own"
  on public.ai_chats for delete
  to authenticated
  using (auth.uid() = user_id);

revoke all on table public.ai_chats from anon;
grant select, insert, update, delete on table public.ai_chats to authenticated;
grant select, insert, update, delete on table public.ai_chats to service_role;

-- 3. Synced AI messages (belonging to an authenticated user's chat)
create table if not exists public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.ai_chats(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  text text not null,
  warnings jsonb not null default '[]'::jsonb,
  actions jsonb not null default '[]'::jsonb,
  quick_replies jsonb not null default '[]'::jsonb,
  progress_steps jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_ai_messages_chat_created
  on public.ai_messages (chat_id, created_at asc);

create index if not exists idx_ai_messages_user_id
  on public.ai_messages (user_id);

alter table public.ai_messages enable row level security;

drop policy if exists "ai_messages_select_own" on public.ai_messages;
create policy "ai_messages_select_own"
  on public.ai_messages for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "ai_messages_insert_own" on public.ai_messages;
create policy "ai_messages_insert_own"
  on public.ai_messages for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.ai_chats c
      where c.id = chat_id and c.user_id = auth.uid()
    )
  );

drop policy if exists "ai_messages_update_own" on public.ai_messages;
create policy "ai_messages_update_own"
  on public.ai_messages for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "ai_messages_delete_own" on public.ai_messages;
create policy "ai_messages_delete_own"
  on public.ai_messages for delete
  to authenticated
  using (auth.uid() = user_id);

revoke all on table public.ai_messages from anon;
grant select, insert, update, delete on table public.ai_messages to authenticated;
grant select, insert, update, delete on table public.ai_messages to service_role;
