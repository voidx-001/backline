-- BACKLINE: reports, pauses, bans and night limits
-- Run once in Supabase > SQL Editor > New query > Run (after 001 to 009)
-- Only adds things. Existing chats are not touched.
--
-- Everything private lives in the "safety" schema, which the app's API can't reach at all.
-- You read and decide here, in the SQL Editor:
--   select * from safety.inbox;                      reports, newest first
--   select safety.ban('username', 'why');            out of nights, can't message or add anyone
--   select safety.unban('username');
--   select safety.clear('username');                 reports looked at, nothing wrong: lifts a pause
--   select * from safety.accounts_list;              everyone paused or banned
-- Messages in a report come from the reporter's phone. They could be made up, so look for reports
-- from several people before a ban you don't plan to undo.

create schema if not exists safety;
revoke all on schema safety from public, anon, authenticated;

create table if not exists safety.accounts (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  adult_ok_at timestamptz,
  paused_at timestamptz,
  banned_at timestamptz,
  note text
);

create table if not exists safety.reports (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default clock_timestamp(),
  reporter uuid references public.profiles(id) on delete set null,
  reported uuid not null references public.profiles(id) on delete cascade,
  source text not null check (source in ('night', 'chat')),
  reason text not null check (reason in ('sexual', 'underage', 'threats', 'hate', 'spam', 'other')),
  note text check (length(note) <= 500),
  messages jsonb not null default '[]',
  decided_at timestamptz
);
create index if not exists reports_reported on safety.reports (reported, created_at desc);
create index if not exists reports_reporter on safety.reports (reporter, created_at desc);
alter table safety.accounts enable row level security;
alter table safety.reports enable row level security;

-- ---------- inside only ----------

-- Joining and pausing the same person wait for each other, so a pause can't be slipped past.
create or replace function safety.lock_user(who uuid)
returns void language sql set search_path = public as $$
  select pg_advisory_xact_lock(hashtextextended('backline-user:' || who::text, 0));
$$;

-- Stops pairing in every open night, always in the same order so two callers can't get stuck.
-- Always taken before lock_user. Without it, someone could be paired at the moment they are paused.
create or replace function safety.lock_nights()
returns void language plpgsql set search_path = public as $$
declare n uuid;
begin
  for n in select id from public.nights
    where starts_at < clock_timestamp() + interval '1 hour' and ends_at > clock_timestamp() - interval '1 minute' order by id
  loop perform public.night_lock(n); end loop;
end $$;

create or replace function safety.is_banned(who uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from safety.accounts where user_id = who and banned_at is not null);
$$;

-- Take someone out of every night they are in.
create or replace function safety.remove_from_nights(who uuid)
returns void language sql security definer set search_path = public as $$
  delete from public.night_waiting where user_id = who;
  delete from public.night_pairs where who in (a, b) and kept_at is null;
$$;

create or replace function safety.pause(who uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform safety.lock_user(who);
  insert into safety.accounts (user_id, paused_at) values (who, clock_timestamp())
  on conflict (user_id) do update set paused_at = coalesce(safety.accounts.paused_at, excluded.paused_at);
  perform safety.remove_from_nights(who);
end $$;

create or replace function safety.sweep()
returns void language sql security definer set search_path = public as $$
  delete from safety.reports where created_at < clock_timestamp() - interval '30 days';
$$;

-- Store a report, cut the two people off from each other, and pause after 3 different reporters.
create or replace function safety.file_report(me uuid, other uuid, src text, why text, words text, items jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if why is null or why not in ('sexual', 'underage', 'threats', 'hate', 'spam', 'other') then raise exception 'bad_reason'; end if;
  if items is not null and jsonb_typeof(items) <> 'array' then raise exception 'bad_messages'; end if;
  perform safety.lock_nights();
  perform safety.sweep();

  -- Over 10 a day it still blocks and ends the chat, but stops counting. One open report per person.
  if (select count(*) from safety.reports where reporter = me and created_at > clock_timestamp() - interval '1 day') < 10
    and not exists (select 1 from safety.reports where reporter = me and reported = other and decided_at is null) then
    insert into safety.reports (reporter, reported, source, reason, note, messages)
    values (me, other, src, why, nullif(left(trim(words), 500), ''), (
      select coalesce(jsonb_agg(jsonb_build_object('from', case when x.i -> 'mine' = 'true' then 'reporter' else 'reported' end,
        'text', left(coalesce(x.i ->> 'text', ''), 2000)) order by x.n), '[]')
      from (select i, n from jsonb_array_elements(coalesce(items, '[]')) with ordinality as e(i, n) order by n desc limit 30) x));
  end if;

  insert into public.blocks (blocker, blocked) values (me, other) on conflict do nothing;
  delete from public.night_pairs where me in (a, b) and other in (a, b);
  delete from public.conversations c where c.id in (
    select x.conversation_id from public.conversation_members x
    join public.conversation_members y on y.conversation_id = x.conversation_id
    where x.user_id = me and y.user_id = other);

  if (select count(distinct reporter) from safety.reports where reported = other and decided_at is null) >= 3 then
    perform safety.pause(other);
  end if;
end $$;

-- The real rules for joining a night. Replaces the closed door from 009.
create or replace function public.night_gate(who uuid)
returns void language plpgsql security definer set search_path = public as $$
declare a safety.accounts%rowtype;
begin
  perform safety.lock_user(who);
  select * into a from safety.accounts where user_id = who;
  if a.banned_at is not null then raise exception 'banned'; end if;
  if a.paused_at is not null then raise exception 'paused'; end if;
  if a.adult_ok_at is null then raise exception 'confirm_age'; end if;
  if (select count(*) from public.night_met where who in (night_met.a, night_met.b) and at > clock_timestamp() - interval '1 day') >= 30 then
    raise exception 'daily_limit';
  end if;
end $$;
revoke execute on function public.night_gate(uuid) from public, anon, authenticated;

-- A banned account can't message or start chats anywhere, whichever function it calls.
create or replace function safety.stop_banned()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if safety.is_banned(auth.uid()) then raise exception 'banned'; end if;
  return new;
end $$;
drop trigger if exists stop_banned on public.messages;
create trigger stop_banned before insert on public.messages for each row execute function safety.stop_banned();
drop trigger if exists stop_banned on public.conversations;
create trigger stop_banned before insert on public.conversations for each row execute function safety.stop_banned();

-- ---------- what the app can call ----------

-- Works until a day after the night, even if they skipped and the chat is already gone.
create or replace function public.report_night(p uuid, why text, words text default null, items jsonb default '[]')
returns void language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  m public.night_met%rowtype;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select * into m from public.night_met where pair_id = p and me in (a, b);
  if not found then raise exception 'chat_over'; end if;
  perform safety.file_report(me, case when m.a = me then m.b else m.a end, 'night', why, words, items);
end $$;

-- Only someone you share a chat with, so nobody can report strangers by name.
create or replace function public.report_chat(conv uuid, why text, words text default null, items jsonb default '[]')
returns void language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  other uuid;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if not public.is_member(conv) then raise exception 'not_member'; end if;
  select user_id into other from public.conversation_members where conversation_id = conv and user_id <> me;
  if other is null then raise exception 'user_not_found'; end if;
  perform safety.file_report(me, other, 'chat', why, words, items);
end $$;

create or replace function public.confirm_night_age()
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  insert into safety.accounts (user_id, adult_ok_at) values (auth.uid(), clock_timestamp())
  on conflict (user_id) do update set adult_ok_at = coalesce(safety.accounts.adult_ok_at, excluded.adult_ok_at);
end $$;

do $$
declare f text;
begin
  foreach f in array array['report_night(uuid,text,text,jsonb)', 'report_chat(uuid,text,text,jsonb)', 'confirm_night_age()'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- ---------- for you, in the SQL Editor ----------

create or replace view safety.inbox with (security_invoker = true) as
  select r.id, r.created_at, p.username as reported,
    (select count(distinct x.reporter) from safety.reports x where x.reported = r.reported) as people_reporting,
    case when a.banned_at is not null then 'banned' when a.paused_at is not null then 'paused' else 'active' end as status,
    r.decided_at is not null as decided, r.reason, r.note,
    (select string_agg((m.v ->> 'from') || ': ' || (m.v ->> 'text'), E'\n' order by m.n)
      from jsonb_array_elements(r.messages) with ordinality as m(v, n)) as messages,
    r.source, q.username as reporter
  from safety.reports r
  join public.profiles p on p.id = r.reported
  left join public.profiles q on q.id = r.reporter
  left join safety.accounts a on a.user_id = r.reported
  order by r.created_at desc;

create or replace view safety.accounts_list with (security_invoker = true) as
  select p.username, a.paused_at, a.banned_at, a.note
  from safety.accounts a join public.profiles p on p.id = a.user_id
  where a.paused_at is not null or a.banned_at is not null
  order by coalesce(a.banned_at, a.paused_at) desc;

create or replace function safety.find(u text)
returns uuid language plpgsql stable set search_path = public as $$
declare who uuid;
begin
  select id into who from public.profiles where username = lower(trim(u));
  if who is null then raise exception 'No one is called %', u; end if;
  return who;
end $$;

create or replace function safety.ban(u text, why text default null)
returns text language plpgsql set search_path = public as $$
declare who uuid := safety.find(u);
begin
  perform safety.lock_nights();
  perform safety.lock_user(who);
  insert into safety.accounts (user_id, banned_at, note) values (who, clock_timestamp(), why)
  on conflict (user_id) do update set banned_at = excluded.banned_at, note = excluded.note;
  update safety.reports set decided_at = clock_timestamp() where reported = who and decided_at is null;
  perform safety.remove_from_nights(who);
  return u || ' is banned';
end $$;

create or replace function safety.unban(u text)
returns text language plpgsql set search_path = public as $$
begin
  update safety.accounts set banned_at = null, paused_at = null, note = null where user_id = safety.find(u);
  return u || ' is no longer banned';
end $$;

create or replace function safety.clear(u text)
returns text language plpgsql set search_path = public as $$
declare who uuid := safety.find(u);
begin
  update safety.reports set decided_at = clock_timestamp() where reported = who and decided_at is null;
  update safety.accounts set paused_at = null where user_id = who;
  return u || ' is cleared';
end $$;

revoke all on all tables in schema safety from public, anon, authenticated;
revoke all on all functions in schema safety from public, anon, authenticated;

-- Delete reports after 30 days, even if no new ones come in.
do $$ begin
  create extension if not exists pg_cron;
  perform cron.schedule('backline-safety-sweep', '17 3 * * *', 'select safety.sweep()');
exception when others then
  raise notice 'pg_cron is not available: turn it on under Database > Extensions, then run this file again.';
end $$;

notify pgrst, 'reload schema';
