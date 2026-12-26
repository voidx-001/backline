-- BACKLINE: clean up disappeared messages, fairer friend limit, message limits, locked-down tables
-- Run once in Supabase > SQL Editor > New query > Run (after 001 to 011)
-- If you ever run 003 or 005 again, run this file again after it: they put the old rules back.
-- Existing chats are not touched, except that messages whose timer already ran out are deleted.

-- ---------- disappeared messages ----------

-- They were already hidden, but only deleted when someone next opened a chat. Now: every minute.
create index if not exists messages_expiry on public.messages (expires_at) where expires_at is not null;

create or replace function public.sweep_messages()
returns void language sql security definer set search_path = public as $$
  delete from public.messages where expires_at <= now();
$$;
revoke execute on function public.sweep_messages() from public, anon, authenticated;
select public.sweep_messages();

do $$ begin
  create extension if not exists pg_cron;
  perform cron.schedule('backline-message-sweep', '* * * * *', 'select public.sweep_messages()');
exception when others then
  raise notice 'pg_cron is not available: turn it on under Database > Extensions, then run this file again.';
end $$;

-- ---------- adding friends ----------

-- Who added someone, and when, for the daily limit. Not who they added. Kept for a day.
-- Before, people who added you used up your own limit, and blocking someone gave them an add back.
create table if not exists public.friend_adds (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  at timestamptz not null default clock_timestamp()
);
create index if not exists friend_adds_user on public.friend_adds (user_id, at);
alter table public.friend_adds enable row level security; -- no policies: functions only
revoke all on public.friend_adds from anon, authenticated;

-- Same as in 005, except for how the daily limit is counted.
create or replace function public.connect_user(u text)
returns table (conversation_id uuid, partner_username text, is_new boolean)
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  target public.profiles%rowtype;
  conv uuid;
begin
  if me is null then raise exception 'not_authenticated'; end if;

  select * into target from public.profiles where username = lower(trim(coalesce(u, '')));
  if not found then raise exception 'user_not_found'; end if;
  if target.id = me then raise exception 'own_name'; end if;

  if exists (select 1 from public.blocks where blocker = target.id and blocked = me) then
    raise exception 'user_not_found';
  end if;
  if exists (select 1 from public.blocks where blocker = me and blocked = target.id) then
    raise exception 'you_blocked';
  end if;

  -- One add at a time per person, so many at once can't slip past the limit.
  perform pg_advisory_xact_lock(hashtextextended('backline-add:' || me::text, 0));

  select a.conversation_id into conv
  from public.conversation_members a
  join public.conversation_members b on b.conversation_id = a.conversation_id
  where a.user_id = me and b.user_id = target.id
  limit 1;

  if conv is not null then
    return query select conv, target.username, false;
    return;
  end if;

  if not target.accepting_requests then raise exception 'user_not_found'; end if;

  delete from public.friend_adds where user_id = me and at < clock_timestamp() - interval '1 day';
  if (select count(*) from public.friend_adds where user_id = me) >= 20 then
    raise exception 'too_many_requests';
  end if;

  conv := public.open_conversation(me, target.id);
  insert into public.friend_adds (user_id) values (me);
  return query select conv, target.username, true;
end $$;

-- ---------- sending messages ----------

create index if not exists messages_sender_created on public.messages (sender, created_at);

-- Same as in 003, plus a limit: 60 a minute and 2,000 a day per person, across all their chats.
-- Far above normal chatting. Stops one account flooding a friend or quickly filling the database.
create or replace function public.send_message(conv uuid, ct text, iv_b64 text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  secs int;
  new_id uuid;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if not public.is_member(conv) then raise exception 'not_member'; end if;

  perform pg_advisory_xact_lock(hashtextextended('backline-send:' || me::text, 0));
  if (select count(*) from public.messages where sender = me and created_at > clock_timestamp() - interval '1 minute') >= 60 then
    raise exception 'slow_down';
  end if;
  if (select count(*) from public.messages where sender = me and created_at > clock_timestamp() - interval '1 day') >= 2000 then
    raise exception 'message_limit';
  end if;

  select disappear_seconds into secs from public.conversations where id = conv;
  insert into public.messages (conversation_id, sender, ciphertext, iv, expires_at)
  values (conv, me, ct, iv_b64, case when secs is null then null else now() + make_interval(secs => secs) end)
  returning id into new_id;
  return new_id;
end $$;

-- ---------- tables are read-only for the app ----------

-- Every write goes through a function. On projects where Supabase grants table access by default, the
-- leftover policy from 001 let people edit their own profile directly, username included.
drop policy if exists "own profile update" on public.profiles;
do $$
declare t text;
begin
  foreach t in array array['profiles', 'conversations', 'conversation_members', 'messages', 'blocks',
    'push_subscriptions', 'key_history', 'key_backups'] loop
    if to_regclass('public.' || t) is not null then
      execute format('revoke insert, update, delete, truncate on public.%s from anon, authenticated', t);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
