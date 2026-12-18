-- BACKLINE Phase 1: profiles + unique usernames
-- Run once in Supabase > SQL Editor > New query > Run

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_]{3,20}$'),
  display_name text,
  public_key text,
  is_adult boolean not null default false check (is_adult),
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- Phase 1: a user can read and update only their own profile.
-- (Chat partners reading public keys is added in Phase 3.)
drop policy if exists "own profile read" on public.profiles;
create policy "own profile read" on public.profiles
  for select using (auth.uid() = id);

drop policy if exists "own profile update" on public.profiles;
create policy "own profile update" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

-- Create the profile automatically when an auth user is created.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, username, is_adult)
  values (
    new.id,
    lower(new.raw_user_meta_data->>'username'),
    coalesce((new.raw_user_meta_data->>'is_adult')::boolean, false)
  );
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Lets the signup screen check a username without exposing the profiles table.
create or replace function public.username_taken(u text)
returns boolean language sql security definer set search_path = public stable as $$
  select exists (select 1 from public.profiles where username = lower(u));
$$;

grant execute on function public.username_taken(text) to anon, authenticated;
