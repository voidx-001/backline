-- BACKLINE: message requests, and invite links that still open a chat straight away
-- Run once in Supabase > SQL Editor > New query > Run (after 001 to 016)
-- Put the matching version of the app live straight after: older copies show a confusing message when
-- adding someone, though nothing breaks. If you ever run 005 or 012 again, run this file again after it.
--
-- Adding someone by username now sends a request. The chat opens when they accept, or straight away
-- if they had already asked you.
-- Your invite link carries a secret code, so a friend who opens it still lands in a chat with you at
-- once. Anyone who only knows your username has to ask. "New link" in the app changes the code, and
-- old links then send a request instead.
-- "Request sent" is the answer whether the name exists or not, whether they turned new people off,
-- and whether they blocked you, so nobody can test names. A decline is silent: the sender keeps
-- seeing "waiting". The server keeps no list of requests you sent; the app keeps it on the device.
-- Existing chats are not touched.

create table if not exists public.contact_requests (
  id uuid primary key default gen_random_uuid(),
  from_user uuid not null references public.profiles(id) on delete cascade,
  to_user uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'declined')),
  created_at timestamptz not null default now(),
  check (from_user <> to_user),
  unique (from_user, to_user)
);
create index if not exists contact_requests_to on public.contact_requests (to_user, status);
alter table public.contact_requests enable row level security; -- no policies: functions only
revoke all on public.contact_requests from anon, authenticated;

-- The secret part of each person's invite link. Only its owner can read it, through a function.
create table if not exists public.invite_codes (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  code text not null unique check (code ~ '^[a-z0-9]{16}$'),
  created_at timestamptz not null default now()
);
alter table public.invite_codes enable row level security; -- no policies: functions only
revoke all on public.invite_codes from anon, authenticated;

-- ---------- inside only ----------

create or replace function public.new_invite_code()
returns text language sql volatile as $$
  select substr(replace(gen_random_uuid()::text, '-', ''), 1, 8) || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
$$;
revoke execute on function public.new_invite_code() from public, anon, authenticated;

-- Banned accounts (see 010) can't send or receive requests. False if 010 hasn't been run.
create or replace function public.request_banned(who uuid)
returns boolean language plpgsql security definer set search_path = public stable as $$
declare b boolean := false;
begin
  if to_regprocedure('safety.is_banned(uuid)') is null then return false; end if;
  execute 'select safety.is_banned($1)' into b using who;
  return coalesce(b, false);
end $$;
revoke execute on function public.request_banned(uuid) from public, anon, authenticated;

-- ---------- for the app ----------

-- My invite code, made the first time it's asked for.
create or replace function public.my_invite_code()
returns text language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  c text;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select code into c from public.invite_codes where user_id = me;
  if c is null then
    insert into public.invite_codes (user_id, code) values (me, public.new_invite_code())
    on conflict (user_id) do nothing;
    select code into c from public.invite_codes where user_id = me;
  end if;
  return c;
end $$;

-- A new code: links shared before now send a request instead of opening a chat.
create or replace function public.reset_invite_code()
returns text language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  c text := public.new_invite_code();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  insert into public.invite_codes (user_id, code) values (me, c)
  on conflict (user_id) do update set code = excluded.code, created_at = now();
  return c;
end $$;

-- Add someone by exact username, with the code from their invite link if there was one.
-- One row back: status 'connected' (with conversation_id) when a chat exists or just opened,
-- status 'requested' (conversation_id null) in every other case.
drop function if exists public.connect_user(text);
create or replace function public.connect_user(u text, link_code text default null)
returns table (status text, conversation_id uuid, partner_username text)
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  name text := lower(trim(coalesce(u, '')));
  target public.profiles%rowtype;
  conv uuid;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if name !~ '^[a-z0-9_]{3,20}$' then raise exception 'user_not_found'; end if;
  if name = (select p.username from public.profiles p where p.id = me) then raise exception 'own_name'; end if;
  if public.request_banned(me) then raise exception 'banned'; end if;

  -- One add at a time per person, so many at once can't slip past the limit (as in 012).
  perform pg_advisory_xact_lock(hashtextextended('backline-add:' || me::text, 0));

  -- Every attempt counts, real name or not, so the limit can't be used to test names.
  delete from public.friend_adds f where f.user_id = me and f.at < clock_timestamp() - interval '1 day';
  if (select count(*) from public.friend_adds f where f.user_id = me) >= 20 then
    raise exception 'too_many_requests';
  end if;
  insert into public.friend_adds (user_id) values (me);

  select * into target from public.profiles p where p.username = name;
  if not found then return query select 'requested'::text, null::uuid, name; return; end if;

  if exists (select 1 from public.blocks b where b.blocker = me and b.blocked = target.id) then
    raise exception 'you_blocked';
  end if;
  if exists (select 1 from public.blocks b where b.blocker = target.id and b.blocked = me)
     or public.request_banned(target.id) then
    return query select 'requested'::text, null::uuid, name; return;
  end if;

  -- Already chatting.
  select a.conversation_id into conv
  from public.conversation_members a
  join public.conversation_members b on b.conversation_id = a.conversation_id
  where a.user_id = me and b.user_id = target.id
  limit 1;
  if conv is not null then return query select 'connected'::text, conv, name; return; end if;

  -- They asked me (even if I declined before), or I have their invite code: open the chat.
  if exists (select 1 from public.contact_requests r where r.from_user = target.id and r.to_user = me)
     or (target.accepting_requests and link_code is not null
         and exists (select 1 from public.invite_codes i where i.user_id = target.id and i.code = lower(link_code))) then
    conv := public.open_conversation(me, target.id);
    delete from public.contact_requests r
    where (r.from_user = me and r.to_user = target.id) or (r.from_user = target.id and r.to_user = me);
    return query select 'connected'::text, conv, name; return;
  end if;

  if not target.accepting_requests then
    return query select 'requested'::text, null::uuid, name; return;
  end if;

  -- Sending again after a decline changes nothing and looks the same.
  insert into public.contact_requests (from_user, to_user) values (me, target.id)
  on conflict (from_user, to_user) do nothing;
  return query select 'requested'::text, null::uuid, name;
end $$;

-- Requests waiting for me to answer.
create or replace function public.incoming_requests()
returns table (from_username text, created_at timestamptz)
language sql security definer set search_path = public stable as $$
  select p.username, r.created_at
  from public.contact_requests r
  join public.profiles p on p.id = r.from_user
  where r.to_user = auth.uid() and r.status = 'pending' and not public.request_banned(r.from_user)
  order by r.created_at desc;
$$;

-- There is deliberately no "requests I sent" list on the server: it would show which names are real.
drop function if exists public.outgoing_requests();

-- Accept a request: opens the chat.
create or replace function public.accept_request(u text)
returns table (conversation_id uuid, partner_username text)
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  sender uuid;
  conv uuid;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select r.from_user into sender
  from public.contact_requests r
  join public.profiles p on p.id = r.from_user
  where r.to_user = me and r.status = 'pending' and p.username = lower(trim(coalesce(u, '')))
  for update of r;
  if sender is null or public.request_banned(sender) then raise exception 'request_not_found'; end if;

  conv := public.open_conversation(me, sender);
  delete from public.contact_requests r
  where (r.from_user = me and r.to_user = sender) or (r.from_user = sender and r.to_user = me);
  return query select conv, (select p.username from public.profiles p where p.id = sender);
end $$;

-- Decline a request. The sender is not told.
create or replace function public.decline_request(u text)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  update public.contact_requests r set status = 'declined'
  from public.profiles p
  where p.id = r.from_user and r.to_user = me and r.status = 'pending'
    and p.username = lower(trim(coalesce(u, '')));
  if not found then raise exception 'request_not_found'; end if;
end $$;

-- Block: as in 005, and now also clears requests between the two people. Shares the add limit,
-- so block can't be used to test names either.
create or replace function public.block_user(u text)
returns void language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  target uuid;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  perform pg_advisory_xact_lock(hashtextextended('backline-add:' || me::text, 0));
  delete from public.friend_adds f where f.user_id = me and f.at < clock_timestamp() - interval '1 day';
  if (select count(*) from public.friend_adds f where f.user_id = me) >= 20 then
    raise exception 'too_many_requests';
  end if;
  insert into public.friend_adds (user_id) values (me);

  select id into target from public.profiles where username = lower(trim(coalesce(u, '')));
  if target is null then raise exception 'user_not_found'; end if;
  if target = me then raise exception 'own_name'; end if;

  insert into public.blocks (blocker, blocked) values (me, target) on conflict do nothing;

  delete from public.contact_requests r
  where (r.from_user = me and r.to_user = target) or (r.from_user = target and r.to_user = me);

  delete from public.conversations c
  where c.id in (
    select a.conversation_id
    from public.conversation_members a
    join public.conversation_members b on b.conversation_id = a.conversation_id
    where a.user_id = me and b.user_id = target
  );
end $$;

-- ---------- phone alert for a new request ----------
-- Same push function as messages (006). Only the request id is sent, and the alert says
-- "New request", never who. Re-sends, requests that never reach them, and requests that open a
-- chat straight away insert nothing, so they send no alert. Does nothing until 006's Vault secrets exist.
grant select on public.contact_requests to service_role;

create or replace function public.notify_new_request()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  fn_url text;
  secret text;
begin
  if new.status <> 'pending' then return new; end if;
  select decrypted_secret into fn_url from vault.decrypted_secrets where name = 'push_function_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'push_webhook_secret';
  if fn_url is null or secret is null then return new; end if;
  perform net.http_post(
    url := fn_url,
    body := jsonb_build_object('request_id', new.id),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', secret),
    timeout_milliseconds := 5000
  );
  return new;
exception when others then
  return new; -- an alert problem must never stop a request
end $$;
revoke execute on function public.notify_new_request() from public, anon, authenticated;

drop trigger if exists on_request_notify on public.contact_requests;
create trigger on_request_notify
  after insert on public.contact_requests
  for each row execute function public.notify_new_request();

-- A banned account can't send requests either (see 010).
do $$ begin
  if to_regprocedure('safety.stop_banned()') is not null then
    drop trigger if exists stop_banned on public.contact_requests;
    create trigger stop_banned before insert on public.contact_requests
      for each row execute function safety.stop_banned();
  end if;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'connect_user(text,text)', 'incoming_requests()', 'accept_request(text)', 'decline_request(text)',
    'block_user(text)', 'my_invite_code()', 'reset_invite_code()'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
