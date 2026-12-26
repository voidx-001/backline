-- BACKLINE: a report only counts towards a pause if the reported person wrote something
-- Run once in Supabase > SQL Editor > New query > Run (after 001 to 010)
-- If you ever run 010 again, run this file again after it: 010 puts the old rule back.
--
-- Why: anyone can open a chat with a username, so three fake accounts could add someone, report
-- them without a word being said, and get them paused from nights. Now those reports are still
-- saved, still block and still delete the chat, but they don't add up to a pause.
--
-- In safety.inbox, people_reporting now only counts people the reported person had written to.
-- 0 there means nobody reporting them had received a message from them.
--
-- What this can't stop: someone who replies to three fake accounts can still be paused by them.
-- Reports made before this file was run still count. Existing chats are not touched.

-- Who has written in which chat. Only that they did, never what. Kept because the messages
-- themselves can disappear before a report is made. Goes when the chat goes.
create table if not exists safety.wrote (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  primary key (conversation_id, user_id)
);
alter table safety.wrote enable row level security;

-- The same for night chats. night_met is deleted a day after the night.
alter table public.night_met add column if not exists a_wrote boolean not null default false;
alter table public.night_met add column if not exists b_wrote boolean not null default false;

alter table safety.reports add column if not exists counts boolean not null default true;

create or replace function safety.note_message()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into safety.wrote (conversation_id, user_id) values (new.conversation_id, new.sender) on conflict do nothing;
  return new;
end $$;
drop trigger if exists note_message on public.messages;
create trigger note_message after insert on public.messages for each row execute function safety.note_message();

create or replace function safety.note_night_message()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.night_met set a_wrote = a_wrote or a = new.sender, b_wrote = b_wrote or b = new.sender
  where pair_id = new.pair_id and ((a = new.sender and not a_wrote) or (b = new.sender and not b_wrote));
  return new;
end $$;
drop trigger if exists note_night_message on public.night_messages;
create trigger note_night_message after insert on public.night_messages for each row execute function safety.note_night_message();

-- Chats that already have messages.
insert into safety.wrote (conversation_id, user_id)
  select distinct conversation_id, sender from public.messages on conflict do nothing;
update public.night_met m set
  a_wrote = a_wrote or exists (select 1 from public.night_messages x where x.pair_id = m.pair_id and x.sender = m.a),
  b_wrote = b_wrote or exists (select 1 from public.night_messages x where x.pair_id = m.pair_id and x.sender = m.b);

-- Has "other" written to "me", in the chat they share or on a night in the last day?
create or replace function safety.has_written_to(other uuid, me uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from safety.wrote w
    join public.conversation_members m on m.conversation_id = w.conversation_id and m.user_id = me
    where w.user_id = other
  ) or exists (
    select 1 from public.night_met n
    where (n.a = other and n.b = me and n.a_wrote) or (n.b = other and n.a = me and n.b_wrote)
  );
$$;

-- Same as in 010, except for "counted".
create or replace function safety.file_report(me uuid, other uuid, src text, why text, words text, items jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare counted boolean;
begin
  if why is null or why not in ('sexual', 'underage', 'threats', 'hate', 'spam', 'other') then raise exception 'bad_reason'; end if;
  if items is not null and jsonb_typeof(items) <> 'array' then raise exception 'bad_messages'; end if;
  perform safety.lock_nights();
  perform safety.sweep();
  counted := safety.has_written_to(other, me); -- before the chat is deleted below

  -- Over 10 a day it still blocks and ends the chat, but stops counting. One open report per person,
  -- unless the open one didn't count and this one does.
  if (select count(*) from safety.reports where reporter = me and created_at > clock_timestamp() - interval '1 day') < 10
    and not exists (select 1 from safety.reports r where r.reporter = me and r.reported = other and r.decided_at is null
      and (r.counts or not counted)) then
    insert into safety.reports (reporter, reported, source, reason, note, messages, counts)
    values (me, other, src, why, nullif(left(trim(words), 500), ''), (
      select coalesce(jsonb_agg(jsonb_build_object('from', case when x.i -> 'mine' = 'true' then 'reporter' else 'reported' end,
        'text', left(coalesce(x.i ->> 'text', ''), 2000)) order by x.n), '[]')
      from (select i, n from jsonb_array_elements(coalesce(items, '[]')) with ordinality as e(i, n) order by n desc limit 30) x), counted);
  end if;

  insert into public.blocks (blocker, blocked) values (me, other) on conflict do nothing;
  delete from public.night_pairs where me in (a, b) and other in (a, b);
  delete from public.conversations c where c.id in (
    select x.conversation_id from public.conversation_members x
    join public.conversation_members y on y.conversation_id = x.conversation_id
    where x.user_id = me and y.user_id = other);

  if (select count(distinct reporter) from safety.reports where reported = other and decided_at is null and counts) >= 3 then
    perform safety.pause(other);
  end if;
end $$;

-- Same as in 010, except that people_reporting leaves out reports that don't count.
create or replace view safety.inbox with (security_invoker = true) as
  select r.id, r.created_at, p.username as reported,
    (select count(distinct x.reporter) from safety.reports x where x.reported = r.reported and x.counts) as people_reporting,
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

revoke all on all tables in schema safety from public, anon, authenticated;
revoke all on all functions in schema safety from public, anon, authenticated;

notify pgrst, 'reload schema';
