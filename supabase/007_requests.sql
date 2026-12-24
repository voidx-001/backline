-- BACKLINE: message requests (accept or decline before anyone can chat you)
-- Run once in Supabase > SQL Editor > New query > Run (after 001 to 006)
--
-- Typing a username now sends a request. The chat opens only when they accept,
-- or straight away if they had already sent you one.
-- "request sent" is the answer whether the name exists or not, whether they
-- have requests off, and whether they blocked you, so nobody can test names.
-- A decline is silent: the sender keeps seeing "waiting" (kept on their device).
-- Chats that already exist are not touched.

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

-- Every connect attempt, real name or not, so the daily limit looks the same either way.
create table if not exists public.connect_attempts (
  user_id uuid not null references public.profiles(id) on delete cascade,
  at timestamptz not null default now()
);
create index if not exists connect_attempts_user_at on public.connect_attempts (user_id, at);
alter table public.connect_attempts enable row level security; -- no policies: functions only

-- Connect by exact username. Returns one row:
--   status 'connected' (with conversation_id) when a chat exists or just opened,
--   status 'requested' (conversation_id null) in every other case.
drop function if exists public.connect_user(text);
create or replace function public.connect_user(u text)
returns table (status text, conversation_id uuid, partner_username text)
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  name text := lower(trim(coalesce(u, '')));
  target public.profiles%rowtype;
  conv uuid;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if name !~ '^[a-z0-9_]{3,20}$' then raise exception 'bad_username'; end if;
  if name = (select p.username from public.profiles p where p.id = me) then raise exception 'own_name'; end if;

  -- Same limit for every attempt, so a real name can't be told apart by it.
  delete from public.connect_attempts a where a.user_id = me and a.at < now() - interval '2 days';
  if (select count(*) from public.connect_attempts a
      where a.user_id = me and a.at > now() - interval '24 hours') >= 30 then
    raise exception 'too_many_requests';
  end if;
  insert into public.connect_attempts (user_id) values (me);

  select * into target from public.profiles p where p.username = name;
  if not found then return query select 'requested'::text, null::uuid, name; return; end if;

  if exists (select 1 from public.blocks b where b.blocker = me and b.blocked = target.id) then
    raise exception 'you_blocked';
  end if;
  if exists (select 1 from public.blocks b where b.blocker = target.id and b.blocked = me) then
    return query select 'requested'::text, null::uuid, name; return;
  end if;

  -- Already chatting.
  select a.conversation_id into conv
  from public.conversation_members a
  join public.conversation_members b on b.conversation_id = a.conversation_id
  where a.user_id = me and b.user_id = target.id
  limit 1;
  if conv is not null then return query select 'connected'::text, conv, name; return; end if;

  -- They already asked me (even if I declined before): both want it, so open the chat.
  if exists (select 1 from public.contact_requests r where r.from_user = target.id and r.to_user = me) then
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
  where r.to_user = auth.uid() and r.status = 'pending'
  order by r.created_at desc;
$$;

-- There is deliberately no "requests I sent" list on the server: it would show
-- which names are real. The app keeps that list on the device instead.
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
  if sender is null then raise exception 'request_not_found'; end if;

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

-- Block now also clears any requests between the two people.
create or replace function public.block_user(u text)
returns void language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  target uuid;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  -- Shares the connect limit, so block can't be used to test names either.
  if (select count(*) from public.connect_attempts a
      where a.user_id = me and a.at > now() - interval '24 hours') >= 30 then
    raise exception 'too_many_requests';
  end if;
  insert into public.connect_attempts (user_id) values (me);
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

-- Phone alert for a new request, through the same push function as messages
-- (006_push.sql). Only the request id is sent. Re-sends, requests to people with
-- requests off, and requests from someone they blocked insert nothing, so they
-- send no alert. Does nothing until the Vault secrets from 006 exist.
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

do $$
declare f text;
begin
  foreach f in array array[
    'connect_user(text)', 'incoming_requests()',
    'accept_request(text)', 'decline_request(text)', 'block_user(text)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
