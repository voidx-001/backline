-- BACKLINE Phase 2: connect by username (requests + conversations)
-- Run once in Supabase > SQL Editor > New query > Run (after 001_profiles.sql)
-- Replaces the old 002_invites.sql (invite codes are gone).

drop function if exists public.create_invite();
drop function if exists public.redeem_invite(text);
drop table if exists public.invites cascade;

alter table public.profiles add column if not exists accepting_requests boolean not null default true;

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  disappear_seconds int check (disappear_seconds is null or disappear_seconds > 0)
);

create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);

create table if not exists public.contact_requests (
  id uuid primary key default gen_random_uuid(),
  from_user uuid not null references public.profiles(id) on delete cascade,
  to_user uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  check (from_user <> to_user),
  unique (from_user, to_user)
);

alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.contact_requests enable row level security; -- no policies: functions only

-- Membership check that bypasses RLS (avoids policy recursion).
create or replace function public.is_member(conv uuid)
returns boolean language sql security definer set search_path = public stable as $$
  select exists (
    select 1 from public.conversation_members
    where conversation_id = conv and user_id = auth.uid()
  );
$$;

drop policy if exists "members read conversations" on public.conversations;
create policy "members read conversations" on public.conversations
  for select using (public.is_member(id));

drop policy if exists "members read membership" on public.conversation_members;
create policy "members read membership" on public.conversation_members
  for select using (public.is_member(conversation_id));

-- Chat partners can see each other's profile (username, public key for Phase 3).
drop policy if exists "partner profile read" on public.profiles;
create policy "partner profile read" on public.profiles
  for select using (
    exists (
      select 1 from public.conversation_members me
      join public.conversation_members them on them.conversation_id = me.conversation_id
      where me.user_id = auth.uid() and them.user_id = profiles.id
    )
  );

-- Find or create the 1:1 conversation between two users.
create or replace function public.open_conversation(a uuid, b uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare conv uuid;
begin
  select x.conversation_id into conv
  from public.conversation_members x
  join public.conversation_members y on y.conversation_id = x.conversation_id
  where x.user_id = a and y.user_id = b
  limit 1;
  if conv is null then
    insert into public.conversations default values returning id into conv;
    insert into public.conversation_members (conversation_id, user_id) values (conv, a), (conv, b);
  end if;
  return conv;
end $$;
revoke execute on function public.open_conversation(uuid, uuid) from public, anon, authenticated;

-- Send a request by exact username. Returns 'sent' or 'connected'.
-- Unknown user and "requests off" give the same error, so nothing leaks.
create or replace function public.send_request(u text)
returns text language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  target public.profiles%rowtype;
  rev public.contact_requests%rowtype;
begin
  if me is null then raise exception 'not_authenticated'; end if;

  select * into target from public.profiles where username = lower(trim(coalesce(u, '')));
  if not found then raise exception 'user_not_found'; end if;
  if target.id = me then raise exception 'own_name'; end if;

  if exists (
    select 1 from public.conversation_members a
    join public.conversation_members b on b.conversation_id = a.conversation_id
    where a.user_id = me and b.user_id = target.id
  ) then raise exception 'already_connected'; end if;

  -- They already asked me: just accept.
  select * into rev from public.contact_requests
  where from_user = target.id and to_user = me and status = 'pending' for update;
  if found then
    perform public.open_conversation(me, target.id);
    update public.contact_requests set status = 'accepted' where id = rev.id;
    return 'connected';
  end if;

  if not target.accepting_requests then raise exception 'user_not_found'; end if;

  if (select count(*) from public.contact_requests
      where from_user = me and created_at > now() - interval '24 hours') >= 20 then
    raise exception 'too_many_requests';
  end if;

  -- Re-sending (even after a decline) changes nothing and looks the same.
  insert into public.contact_requests (from_user, to_user) values (me, target.id)
  on conflict (from_user, to_user) do nothing;
  return 'sent';
end $$;

-- Accept or decline a request sent to me.
create or replace function public.respond_request(req uuid, accept boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  r public.contact_requests%rowtype;
  conv uuid;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select * into r from public.contact_requests
  where id = req and to_user = me and status = 'pending' for update;
  if not found then raise exception 'request_not_found'; end if;

  if accept then
    conv := public.open_conversation(me, r.from_user);
    update public.contact_requests set status = 'accepted' where id = r.id;
    return conv;
  end if;
  update public.contact_requests set status = 'declined' where id = r.id;
  return null;
end $$;

create or replace function public.incoming_requests()
returns table (id uuid, from_username text, created_at timestamptz)
language sql security definer set search_path = public stable as $$
  select r.id, p.username, r.created_at
  from public.contact_requests r
  join public.profiles p on p.id = r.from_user
  where r.to_user = auth.uid() and r.status = 'pending'
  order by r.created_at desc;
$$;

-- Declined requests still show as waiting, so a decline is silent.
create or replace function public.outgoing_requests()
returns table (to_username text, created_at timestamptz)
language sql security definer set search_path = public stable as $$
  select p.username, r.created_at
  from public.contact_requests r
  join public.profiles p on p.id = r.to_user
  where r.from_user = auth.uid() and r.status in ('pending', 'declined')
  order by r.created_at desc;
$$;

create or replace function public.my_conversations()
returns table (conversation_id uuid, partner_username text, created_at timestamptz)
language sql security definer set search_path = public stable as $$
  select c.id, p.username, c.created_at
  from public.conversation_members me
  join public.conversations c on c.id = me.conversation_id
  join public.conversation_members them
    on them.conversation_id = me.conversation_id and them.user_id <> me.user_id
  join public.profiles p on p.id = them.user_id
  where me.user_id = auth.uid()
  order by c.created_at desc;
$$;

-- Turn incoming requests on or off.
create or replace function public.set_accepting(on_off boolean)
returns void language sql security definer set search_path = public as $$
  update public.profiles set accepting_requests = on_off where id = auth.uid();
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'send_request(text)', 'respond_request(uuid,boolean)', 'incoming_requests()',
    'outgoing_requests()', 'my_conversations()', 'set_accepting(boolean)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- Make the new functions visible to the API immediately.
notify pgrst, 'reload schema';
