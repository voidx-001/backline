-- BACKLINE: crowd nights (random chat within one crowd, at a set time)
-- Run once in Supabase > SQL Editor > New query > Run (after 001 to 008)
-- Only adds things, except that it narrows the notification trigger from 006 (see the end).
-- Nobody can join a night until 010_safety.sql (reports, bans, limits) has been run too.
--
-- To plan a night, change the words and the time, and run these in the SQL Editor (+05 is Pakistan time):
--   insert into public.crowds (slug, name, room) values ('batch-26', 'Batch of 26', 'lagoon');
--   insert into public.nights (crowd_id, starts_at, ends_at)
--     select id, '2027-01-15 22:00+05', '2027-01-15 23:00+05' from public.crowds where slug = 'batch-26';
-- Its link is your site's address followed by /#night/batch-26
--
-- Privacy: no table here can be read by the app. Everything goes through functions, and they
-- only ever return a partner's nickname and throwaway key until both people tap Keep.

create table if not exists public.crowds (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{3,40}$'),
  name text not null check (length(name) between 1 and 60),
  room text not null default 'cobalt' check (room in ('brick', 'cobalt', 'pine', 'butter', 'berry', 'lagoon', 'moss', 'toffee')),
  created_at timestamptz not null default now()
);

create table if not exists public.nights (
  id uuid primary key default gen_random_uuid(),
  crowd_id uuid not null references public.crowds(id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  chat_seconds int not null default 300 check (chat_seconds between 5 and 3600),
  check (ends_at > starts_at),
  unique (crowd_id, starts_at)
);

create table if not exists public.night_questions (
  id int generated always as identity primary key,
  question text not null unique
);
insert into public.night_questions (question) values
  ('What’s a small thing that made this week better?'),
  ('What could you talk about for an hour with no notes?'),
  ('What’s a food opinion you’d defend to the end?'),
  ('What song have you had on repeat lately?'),
  ('What did you believe for way too long as a kid?'),
  ('You get a free day tomorrow. What happens?'),
  ('What’s the best thing you’ve watched this year?'),
  ('What’s a skill you wish you had by tonight?'),
  ('Which place would you go back to right now?'),
  ('What’s something popular you just don’t get?'),
  ('What’s the last thing that made you laugh out loud?'),
  ('Are you better at 7am or at 2am?'),
  ('What’s a tiny win nobody clapped for?'),
  ('What would your friends say you never shut up about?'),
  ('What’s the best advice you’ve ignored?'),
  ('What do you do when you can’t sleep?')
on conflict do nothing;

create table if not exists public.night_waiting (
  night_id uuid not null references public.nights(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  public_key text not null check (length(public_key) between 1 and 2000),
  since timestamptz not null default clock_timestamp(),
  seen_at timestamptz not null default clock_timestamp(),
  primary key (night_id, user_id)
);

-- A chat between two people. The row is deleted when it ends without Keep.
create table if not exists public.night_pairs (
  id uuid primary key default gen_random_uuid(),
  night_id uuid not null references public.nights(id) on delete cascade,
  a uuid not null references public.profiles(id) on delete cascade,
  b uuid not null references public.profiles(id) on delete cascade,
  a_key text not null,
  b_key text not null,
  a_nick text not null,
  b_nick text not null,
  question text not null,
  ends_at timestamptz not null,
  a_seen timestamptz not null default clock_timestamp(),
  b_seen timestamptz not null default clock_timestamp(),
  a_keep boolean not null default false,
  b_keep boolean not null default false,
  kept_at timestamptz,
  conversation_id uuid references public.conversations(id) on delete cascade,
  check (a <> b)
);
create index if not exists night_pairs_a on public.night_pairs (night_id, a);
create index if not exists night_pairs_b on public.night_pairs (night_id, b);

create table if not exists public.night_messages (
  id bigint generated always as identity primary key,
  pair_id uuid not null references public.night_pairs(id) on delete cascade,
  sender uuid not null references public.profiles(id) on delete cascade,
  ciphertext text not null check (length(ciphertext) <= 12000),
  iv text not null check (length(iv) <= 64),
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists night_messages_pair on public.night_messages (pair_id, id);

-- Who has already met, so nobody meets twice in a night and a chat can still be reported after
-- it was deleted. No keys, nicknames or messages. Deleted a day after the night.
create table if not exists public.night_met (
  pair_id uuid primary key,
  night_id uuid not null references public.nights(id) on delete cascade,
  a uuid not null references public.profiles(id) on delete cascade,
  b uuid not null references public.profiles(id) on delete cascade,
  at timestamptz not null default clock_timestamp()
);
create index if not exists night_met_night on public.night_met (night_id, a, b);

do $$
declare t text;
begin
  foreach t in array array['crowds', 'nights', 'night_questions', 'night_waiting', 'night_pairs', 'night_messages', 'night_met'] loop
    execute format('alter table public.%s enable row level security', t); -- no policies: functions only
    execute format('revoke all on public.%s from anon, authenticated', t);
  end loop;
end $$;

-- ---------- inside only ----------

-- Everything that changes a night takes this first, so two people can't grab the same partner.
create or replace function public.night_lock(n uuid)
returns void language sql set search_path = public as $$
  select pg_advisory_xact_lock(hashtextextended('backline-night:' || n::text, 0));
$$;

create or replace function public.night_nick()
returns text language sql volatile set search_path = public as $$
  select (array['Quiet','Lucky','Midnight','Sleepy','Golden','Salty','Velvet','Electric','Paper','Cosmic','Rusty','Silver','Mellow','Neon','Sunday','Tiny','Honest','Wild','Lemon','Distant'])[1 + floor(random() * 20)::int]
    || ' ' ||
    (array['Otter','Comet','Mango','Falcon','Lantern','Panda','Cactus','Biscuit','Raven','Tiger','Cloud','Pickle','Moth','Harbor','Walnut','Koala','Ember','Gecko','Teapot','Heron'])[1 + floor(random() * 20)::int];
$$;

-- End chats that ran out, free people whose partner vanished, then pair whoever is waiting.
-- The caller must hold night_lock.
create or replace function public.night_match(n uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  t timestamptz := clock_timestamp();
  night public.nights%rowtype;
  one public.night_waiting%rowtype;
  two public.night_waiting%rowtype;
  pid uuid;
  nick1 text;
  nick2 text;
begin
  select * into night from public.nights where id = n;
  -- 20 seconds after the bell to tap Keep. Someone not seen for 15 seconds has gone.
  delete from public.night_pairs
  where night_id = n and kept_at is null
    and (ends_at + interval '20 seconds' < t or least(a_seen, b_seen) < t - interval '15 seconds');
  delete from public.night_waiting where night_id = n and (seen_at < t - interval '15 seconds' or night.ends_at <= t);
  if t < night.starts_at or t >= night.ends_at then return; end if;

  -- Longest wait first, so the odd one out is first in line next time.
  for one in select * from public.night_waiting where night_id = n order by since, user_id loop
    if not exists (select 1 from public.night_waiting where night_id = n and user_id = one.user_id) then continue; end if;
    select w.* into two from public.night_waiting w
    where w.night_id = n and w.user_id <> one.user_id
      and not exists (select 1 from public.night_met m where m.night_id = n
        and ((m.a = one.user_id and m.b = w.user_id) or (m.a = w.user_id and m.b = one.user_id)))
      and not exists (select 1 from public.blocks x
        where (x.blocker = one.user_id and x.blocked = w.user_id) or (x.blocker = w.user_id and x.blocked = one.user_id))
      and not exists (select 1 from public.conversation_members p
        join public.conversation_members q on q.conversation_id = p.conversation_id
        where p.user_id = one.user_id and q.user_id = w.user_id)
    order by w.since, w.user_id limit 1;
    if not found then continue; end if;

    pid := gen_random_uuid();
    nick1 := public.night_nick();
    loop nick2 := public.night_nick(); exit when nick2 <> nick1; end loop;
    insert into public.night_pairs (id, night_id, a, b, a_key, b_key, a_nick, b_nick, question, ends_at)
    values (pid, n, one.user_id, two.user_id, one.public_key, two.public_key, nick1, nick2,
      (select question from public.night_questions order by random() limit 1), t + make_interval(secs => night.chat_seconds));
    insert into public.night_met (pair_id, night_id, a, b) values (pid, n, one.user_id, two.user_id);
    delete from public.night_waiting where night_id = n and user_id in (one.user_id, two.user_id);
  end loop;
end $$;

-- Cleans up after nights nobody is looking at any more.
create or replace function public.night_sweep()
returns void language sql security definer set search_path = public as $$
  delete from public.night_pairs where kept_at is null
    and (ends_at < clock_timestamp() - interval '20 seconds' or least(a_seen, b_seen) < clock_timestamp() - interval '15 seconds');
  delete from public.night_waiting where seen_at < clock_timestamp() - interval '15 seconds';
  delete from public.night_pairs where kept_at < clock_timestamp() - interval '1 day';
  delete from public.night_met m using public.nights n where n.id = m.night_id and n.ends_at < clock_timestamp() - interval '1 day';
$$;

-- What the caller may know right now. The partner is a nickname and a throwaway key, nothing else.
create or replace function public.night_view(n uuid, me uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  t timestamptz := clock_timestamp();
  p public.night_pairs%rowtype;
  mine boolean;
begin
  select * into p from public.night_pairs where night_id = n and me in (a, b) and kept_at is null limit 1;
  if found then
    mine := p.a = me;
    return jsonb_build_object('state', 'paired', 'now', t, 'pair', p.id, 'ends_at', p.ends_at, 'question', p.question,
      'my_nick', case when mine then p.a_nick else p.b_nick end,
      'nick', case when mine then p.b_nick else p.a_nick end,
      'my_key', case when mine then p.a_key else p.b_key end,
      'key', case when mine then p.b_key else p.a_key end,
      'i_kept', case when mine then p.a_keep else p.b_keep end);
  end if;
  if exists (select 1 from public.night_waiting where night_id = n and user_id = me) then
    return jsonb_build_object('state', 'waiting', 'now', t,
      'waiting', (select count(*) from public.night_waiting where night_id = n));
  end if;
  select * into p from public.night_pairs where night_id = n and me in (a, b) and kept_at > t - interval '2 minutes' order by kept_at desc limit 1;
  if found then
    return jsonb_build_object('state', 'kept', 'now', t, 'pair', p.id, 'conversation_id', p.conversation_id,
      'username', (select username from public.profiles where id = case when p.a = me then p.b else p.a end));
  end if;
  return jsonb_build_object('state', 'idle', 'now', t);
end $$;

-- Who may join. Closed to everyone here; 010_safety.sql replaces it with the real rules.
-- "if not exists" on purpose: running this file again must not switch the real rules off.
do $$ begin
  if to_regprocedure('public.night_gate(uuid)') is null then
    execute $f$create function public.night_gate(who uuid) returns void language plpgsql set search_path = public as
      $g$ begin raise exception 'nights_not_ready'; end $g$ $f$;
    execute 'revoke execute on function public.night_gate(uuid) from public, anon, authenticated';
  end if;
end $$;

-- ---------- what the app can call ----------

-- The crowd's page, for anyone with the link: current night, or the next one.
create or replace function public.crowd_night(s text)
returns jsonb language sql security definer set search_path = public stable as $$
  select jsonb_build_object('name', c.name, 'room', c.room, 'now', clock_timestamp(),
    'night', (select jsonb_build_object('id', n.id, 'starts_at', n.starts_at, 'ends_at', n.ends_at, 'chat_seconds', n.chat_seconds)
      from public.nights n where n.crowd_id = c.id and n.ends_at > clock_timestamp() order by n.starts_at limit 1),
    'next', (select min(n.starts_at) from public.nights n where n.crowd_id = c.id and n.starts_at > clock_timestamp()))
  from public.crowds c where c.slug = lower(s);
$$;

-- Get in line, from 15 minutes before the start. Needs a fresh key every time.
create or replace function public.night_join(n uuid, k text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  t timestamptz;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if k is null or length(k) not between 1 and 2000 then raise exception 'bad_key'; end if;
  perform public.night_lock(n);
  t := clock_timestamp();
  if not exists (select 1 from public.nights where id = n and t between starts_at - interval '15 minutes' and ends_at) then
    raise exception 'night_closed';
  end if;
  -- The key everyone's friends already know would give the person away.
  if exists (select 1 from public.key_history where user_id = me and public_key = k) then raise exception 'bad_key'; end if;
  if not exists (select 1 from public.night_pairs where night_id = n and me in (a, b) and kept_at is null) then
    perform public.night_gate(me);
    insert into public.night_waiting (night_id, user_id, public_key) values (n, me, k)
    on conflict (night_id, user_id) do update set public_key = excluded.public_key, seen_at = clock_timestamp();
  end if;
  perform public.night_match(n);
  return public.night_view(n, me);
end $$;

-- Called every few seconds while the page is open: says "still here" and returns what's new.
create or replace function public.night_tick(n uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  perform public.night_lock(n);
  update public.night_waiting set seen_at = clock_timestamp() where night_id = n and user_id = me;
  update public.night_pairs set a_seen = clock_timestamp() where night_id = n and a = me and kept_at is null;
  update public.night_pairs set b_seen = clock_timestamp() where night_id = n and b = me and kept_at is null;
  perform public.night_match(n);
  return public.night_view(n, me);
end $$;

-- Stop waiting, skip, or leave. A chat that isn't kept is deleted for both.
create or replace function public.night_leave(n uuid)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  perform public.night_lock(n);
  delete from public.night_waiting where night_id = n and user_id = me;
  delete from public.night_pairs where night_id = n and me in (a, b) and kept_at is null;
end $$;

create or replace function public.night_send(p uuid, ct text, iv_b64 text)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  new_id bigint;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  perform 1 from public.night_pairs where id = p and me in (a, b) and kept_at is null and ends_at > clock_timestamp() for share;
  if not found then raise exception 'chat_over'; end if;
  if (select count(*) from public.night_messages where pair_id = p and sender = me) >= 200 then raise exception 'too_many_messages'; end if;
  insert into public.night_messages (pair_id, sender, ciphertext, iv) values (p, me, ct, iv_b64) returning id into new_id;
  return new_id;
end $$;

create or replace function public.night_read(p uuid, after_id bigint default 0)
returns table (id bigint, mine boolean, ciphertext text, iv text, created_at timestamptz)
language sql security definer set search_path = public stable as $$
  select m.id, m.sender = auth.uid(), m.ciphertext, m.iv, m.created_at
  from public.night_messages m join public.night_pairs x on x.id = m.pair_id
  where m.pair_id = p and auth.uid() in (x.a, x.b) and m.id > after_id
  order by m.id;
$$;

-- Tap Keep. Says nothing about the other person until both have.
create or replace function public.night_keep(p uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  n uuid;
  x public.night_pairs%rowtype;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select night_id into n from public.night_pairs where id = p and me in (a, b);
  if n is null then raise exception 'chat_over'; end if;
  perform public.night_lock(n);
  update public.night_pairs set a_keep = a_keep or a = me, b_keep = b_keep or b = me
  where id = p and kept_at is null and ends_at + interval '20 seconds' > clock_timestamp() returning * into x;
  if found and x.a_keep and x.b_keep then
    update public.night_pairs set kept_at = clock_timestamp(), conversation_id = public.open_conversation(x.a, x.b) where id = p;
  end if;
  return public.night_view(n, me);
end $$;

-- After Keep, each phone locks its own messages again with the normal keys and moves them over.
create or replace function public.night_carry(p uuid, items jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  conv uuid;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select conversation_id into conv from public.night_pairs where id = p and me in (a, b) and kept_at is not null for update;
  if conv is null then raise exception 'chat_over'; end if;
  insert into public.messages (conversation_id, sender, ciphertext, iv, created_at)
    select conv, me, i.ct, i.iv, m.created_at
    from jsonb_to_recordset(items) as i(id bigint, ct text, iv text)
    join public.night_messages m on m.id = i.id and m.pair_id = p and m.sender = me;
  delete from public.night_messages m where m.pair_id = p and m.sender = me
    and m.id in (select i.id from jsonb_to_recordset(items) as i(id bigint));
end $$;

do $$
declare f text;
begin
  foreach f in array array['night_lock(uuid)', 'night_nick()', 'night_match(uuid)', 'night_sweep()', 'night_view(uuid,uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['night_join(uuid,text)', 'night_tick(uuid)', 'night_leave(uuid)', 'night_send(uuid,text,text)',
    'night_read(uuid,bigint)', 'night_keep(uuid)', 'night_carry(uuid,jsonb)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
revoke execute on function public.crowd_night(text) from public;
grant execute on function public.crowd_night(text) to anon, authenticated;

-- Messages moved over after Keep keep their original time. They aren't new, so no phone alert.
do $$ begin
  if to_regprocedure('public.notify_new_message()') is not null then
    drop trigger if exists on_message_notify on public.messages;
    create trigger on_message_notify after insert on public.messages
      for each row when (new.created_at >= now()) execute function public.notify_new_message();
  end if;
end $$;

-- Clean up every minute, even when everyone has closed the app.
do $$ begin
  create extension if not exists pg_cron;
  perform cron.schedule('backline-night-sweep', '* * * * *', 'select public.night_sweep()');
exception when others then
  raise notice 'pg_cron is not available: turn it on under Database > Extensions, then run this file again.';
end $$;

notify pgrst, 'reload schema';
