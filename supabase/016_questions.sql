-- BACKLINE: "I answered. Now you." links, and a question a day in every chat
-- Run once in Supabase > SQL Editor > New query > Run (after 001 to 015)
-- Only adds things. Until it is run, the app hides questions.
--
-- Privacy: the server knows the question and who has answered, never what they said. It hands over the
-- other person's answer only once yours is in. No table here can be read by the app, only functions.
-- To add a question: insert into public.questions (kind, question) values ('daily', 'Your question?');

create table if not exists public.questions (
  id int generated always as identity primary key,
  kind text not null check (kind in ('friend', 'daily')), -- friend: for links. daily: for chats.
  question text not null unique check (length(question) between 5 and 200)
);
insert into public.questions (kind, question) values
  ('friend', 'What did you first think of me?'),
  ('friend', 'What’s your favourite memory of us?'),
  ('friend', 'What three words would you use for me?'),
  ('friend', 'What am I better at than I admit?'),
  ('friend', 'What would we get in trouble for together?'),
  ('friend', 'If I were a song, which one?'),
  ('friend', 'What do I do that always makes you laugh?'),
  ('friend', 'When did you know we’d be friends?'),
  ('friend', 'What will I be doing in ten years?'),
  ('friend', 'What should I stop worrying about?'),
  ('friend', 'What would you steal from my life?'),
  ('friend', 'What’s something you’ve never told me?'),
  ('daily', 'What was the best part of today?'),
  ('daily', 'What’s been on your mind this week?'),
  ('daily', 'What are you looking forward to?'),
  ('daily', 'What song fits today?'),
  ('daily', 'What did you almost text me about?'),
  ('daily', 'What’s a small thing you’re proud of?'),
  ('daily', 'What’s the last thing that made you laugh?'),
  ('daily', 'What would you eat right now if you could?'),
  ('daily', 'What’s something you changed your mind about?'),
  ('daily', 'Where should we go next?'),
  ('daily', 'What’s a photo you wish you’d taken?'),
  ('daily', 'What’s annoying you more than it should?'),
  ('daily', 'What did you learn lately?'),
  ('daily', 'Who made your day better?'),
  ('daily', 'What would you do with a free day tomorrow?'),
  ('daily', 'What’s a habit you want to start?'),
  ('daily', 'What smell takes you back?'),
  ('daily', 'What’s the kindest thing someone did for you lately?'),
  ('daily', 'What are you avoiding?'),
  ('daily', 'What’s your comfort film?'),
  ('daily', 'What would ten-year-old you think of you now?'),
  ('daily', 'What’s a question you wish people asked you?'),
  ('daily', 'What’s the best thing you own that cost almost nothing?'),
  ('daily', 'What made you feel old recently?'),
  ('daily', 'What’s a place you’d live for a year?'),
  ('daily', 'What’s one thing you’d tell last year’s you?'),
  ('daily', 'What’s a food you’ll never share?'),
  ('daily', 'What are you secretly good at?'),
  ('daily', 'What’s the last thing you searched for?'),
  ('daily', 'When were you last completely relaxed?'),
  ('daily', 'What’s a rule you like breaking?'),
  ('daily', 'What’s something ordinary you love?'),
  ('daily', 'What did you dream about last?'),
  ('daily', 'What would our film be called?'),
  ('daily', 'What do you miss?'),
  ('daily', 'What’s the best advice you got this year?')
on conflict (question) do nothing;

-- A question sent out as a link. The answer is locked with a key that is only in the link.
create table if not exists public.asks (
  id uuid primary key,
  from_user uuid not null references public.profiles(id) on delete cascade,
  question text not null,
  ciphertext text not null check (length(ciphertext) <= 4000),
  iv text not null check (length(iv) <= 64),
  created_at timestamptz not null default clock_timestamp(),
  taken_by uuid references public.profiles(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete set null
);
create index if not exists asks_from on public.asks (from_user, created_at desc);

-- One question in one chat. link_key: for a question that began as a link, its key, locked for the two of them.
create table if not exists public.rounds (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  question text not null,
  created_at timestamptz not null default clock_timestamp(),
  link_key text check (length(link_key) <= 300),
  link_iv text check (length(link_iv) <= 64)
);
create index if not exists rounds_chat on public.rounds (conversation_id, created_at desc);
create table if not exists public.round_answers (
  round_id uuid not null references public.rounds(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  ciphertext text not null check (length(ciphertext) <= 4000),
  iv text not null check (length(iv) <= 64),
  at timestamptz not null default clock_timestamp(),
  primary key (round_id, user_id)
);

do $$
declare t text;
begin
  foreach t in array array['questions', 'asks', 'rounds', 'round_answers'] loop
    execute format('alter table public.%s enable row level security', t); -- no policies: functions only
    execute format('revoke all on public.%s from anon, authenticated', t);
  end loop;
end $$;

-- A banned account can't ask or answer. An answer counts as writing to someone, for reports (see 011).
drop trigger if exists stop_banned on public.asks;
create trigger stop_banned before insert on public.asks for each row execute function safety.stop_banned();
drop trigger if exists stop_banned on public.round_answers;
create trigger stop_banned before insert on public.round_answers for each row execute function safety.stop_banned();
create or replace function safety.note_answer()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into safety.wrote (conversation_id, user_id)
    select conversation_id, new.user_id from public.rounds where id = new.round_id on conflict do nothing;
  return new;
end $$;
revoke all on function safety.note_answer() from public, anon, authenticated;
drop trigger if exists note_answer on public.round_answers;
create trigger note_answer after insert on public.round_answers for each row execute function safety.note_answer();

-- ---------- inside only ----------

create or replace function public.round_lock(conv uuid)
returns void language sql set search_path = public as $$
  select pg_advisory_xact_lock(hashtextextended('backline-round:' || conv::text, 0));
$$;

-- What one person may see of a question: their own answer, and the other one only if theirs is in.
create or replace function public.round_view(r public.rounds, me uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', r.id, 'question', r.question, 'at', r.created_at,
    'link_key', r.link_key, 'link_iv', r.link_iv,
    'mine', (select jsonb_build_object('ct', a.ciphertext, 'iv', a.iv) from public.round_answers a where a.round_id = r.id and a.user_id = me),
    'answered', exists (select 1 from public.round_answers a where a.round_id = r.id and a.user_id <> me),
    'theirs', case when exists (select 1 from public.round_answers a where a.round_id = r.id and a.user_id = me)
      then (select jsonb_build_object('ct', a.ciphertext, 'iv', a.iv, 'user', a.user_id) from public.round_answers a where a.round_id = r.id and a.user_id <> me limit 1) end);
$$;

-- Links nobody answered in a week, and questions that were never finished.
create or replace function public.sweep_questions()
returns void language sql security definer set search_path = public as $$
  delete from public.asks where created_at < clock_timestamp() - interval '7 days';
  delete from public.rounds r where r.created_at < clock_timestamp() - interval '4 days'
    and (select count(*) from public.round_answers a where a.round_id = r.id) < 2;
$$;

-- ---------- links ----------

create or replace function public.friend_questions()
returns setof text language sql stable security definer set search_path = public as $$
  select question from public.questions where kind = 'friend' order by id;
$$;

create or replace function public.make_ask(ask uuid, q text, ct text, iv_b64 text)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if not exists (select 1 from public.questions where kind = 'friend' and question = q) then raise exception 'bad_question'; end if;
  perform pg_advisory_xact_lock(hashtextextended('backline-ask:' || me::text, 0));
  if (select count(*) from public.asks where from_user = me and created_at > clock_timestamp() - interval '1 day') >= 20 then
    raise exception 'too_many_asks';
  end if;
  insert into public.asks (id, from_user, question, ciphertext, iv) values (ask, me, q, ct, iv_b64);
end $$;

-- What a link shows before it is answered. For anyone who has the link, logged in or not.
create or replace function public.peek_ask(ask uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('from', p.username, 'question', a.question, 'state', case
    when a.from_user = auth.uid() then 'mine'
    when a.taken_by is null then 'open'
    when a.taken_by = auth.uid() and a.conversation_id is not null then 'done'
    else 'taken' end)
  from public.asks a join public.profiles p on p.id = a.from_user
  where a.id = ask and a.created_at > clock_timestamp() - interval '7 days'
    and not exists (select 1 from public.blocks b where (b.blocker = a.from_user and b.blocked = auth.uid()) or (b.blocker = auth.uid() and b.blocked = a.from_user));
$$;

-- Hand in my answer. Opens our chat and gives me theirs, in one step.
-- It works even if they don't let new people add them: they made this link for someone to open.
create or replace function public.answer_ask(ask uuid, ct text, iv_b64 text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  a public.asks%rowtype;
  conv uuid;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if ct is null or iv_b64 is null then raise exception 'bad_answer'; end if;
  select * into a from public.asks where id = ask and created_at > clock_timestamp() - interval '7 days' for update;
  if not found or a.from_user = me or exists (select 1 from public.blocks b
    where (b.blocker = a.from_user and b.blocked = me) or (b.blocker = me and b.blocked = a.from_user)) then raise exception 'ask_gone'; end if;

  if a.taken_by is null then
    conv := public.open_conversation(a.from_user, me);
    perform public.round_lock(conv);
    insert into public.rounds (id, conversation_id, question) values (a.id, conv, a.question);
    insert into public.round_answers (round_id, user_id, ciphertext, iv, at) values (a.id, me, ct, iv_b64, clock_timestamp());
    -- Theirs moves over as it is. The ban check looks at who is calling, so this can't be blocked by it.
    insert into public.round_answers (round_id, user_id, ciphertext, iv, at) values (a.id, a.from_user, a.ciphertext, a.iv, a.created_at);
    update public.asks set taken_by = me, conversation_id = conv, ciphertext = '', iv = '' where id = a.id;
  elsif a.taken_by = me and a.conversation_id is not null then
    conv := a.conversation_id; -- the reply got lost last time: same result again
  else
    raise exception 'ask_taken';
  end if;
  return (select public.round_view(r, me) || jsonb_build_object('conversation_id', conv,
      'username', (select username from public.profiles where id = a.from_user))
    from public.rounds r where r.id = a.id);
end $$;

-- After a link is answered: its key, locked with the key of our chat, so both of us can read it anywhere.
create or replace function public.keep_link_key(round uuid, ct text, iv_b64 text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  update public.rounds set link_key = ct, link_iv = iv_b64
  where id = round and link_key is null and public.is_member(conversation_id);
end $$;

-- My links that are still waiting.
create or replace function public.my_asks()
returns table (id uuid, question text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select a.id, a.question, a.created_at from public.asks a
  where a.from_user = auth.uid() and a.taken_by is null and a.created_at > clock_timestamp() - interval '7 days'
  order by a.created_at desc;
$$;

create or replace function public.drop_ask(ask uuid)
returns void language sql security definer set search_path = public as $$
  delete from public.asks where id = ask and from_user = auth.uid() and taken_by is null;
$$;

-- ---------- a question a day ----------

-- This chat's question now, and the ones we have both answered. A new one comes each day (5 am in
-- Pakistan), but if only one of us has answered, it stays up to three days so nobody misses it.
create or replace function public.chat_questions(conv uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  today date := (clock_timestamp() at time zone 'utc')::date;
  r public.rounds%rowtype;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if not public.is_member(conv) then raise exception 'not_member'; end if;
  perform public.round_lock(conv);

  select x.* into r from public.rounds x where x.conversation_id = conv and x.created_at > clock_timestamp() - interval '3 days'
    and (select count(*) from public.round_answers a where a.round_id = x.id) = 1 order by x.created_at desc limit 1;
  if not found then
    select x.* into r from public.rounds x where x.conversation_id = conv
      and ((x.created_at at time zone 'utc')::date = today
        or exists (select 1 from public.round_answers a where a.round_id = x.id and (a.at at time zone 'utc')::date = today))
      order by x.created_at desc limit 1;
  end if;
  if not found then
    insert into public.rounds (conversation_id, question)
      select conv, q.question from public.questions q where q.kind = 'daily'
      order by (select count(*) from public.rounds x where x.conversation_id = conv and x.question = q.question), random() limit 1
      returning * into r;
  end if;
  return jsonb_build_object('now', case when r.id is not null then public.round_view(r, me) end,
    'past', (select coalesce(jsonb_agg(public.round_view(p, me) order by p.created_at desc), '[]') from (
      select x.* from public.rounds x where x.conversation_id = conv and x.id is distinct from r.id
        and (select count(*) from public.round_answers a where a.round_id = x.id) = 2
      order by x.created_at desc limit 60) p));
end $$;

-- Answers can't be changed: otherwise someone could peek first and rewrite theirs.
create or replace function public.answer_question(round uuid, ct text, iv_b64 text)
returns void language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  conv uuid;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select conversation_id into conv from public.rounds where id = round;
  if conv is null or not public.is_member(conv) then raise exception 'question_gone'; end if;
  perform public.round_lock(conv);
  if exists (select 1 from public.round_answers where round_id = round and user_id = me) then raise exception 'already_answered'; end if;
  insert into public.round_answers (round_id, user_id, ciphertext, iv) values (round, me, ct, iv_b64);
end $$;

-- For the chat list: where someone has answered lately.
create or replace function public.my_questions()
returns table (conversation_id uuid, round_id uuid, mine boolean, theirs boolean)
language sql stable security definer set search_path = public as $$
  select m.conversation_id, r.id, r.mine, r.theirs
  from public.conversation_members m
  cross join lateral (
    select x.id, x.created_at,
      exists (select 1 from public.round_answers a where a.round_id = x.id and a.user_id = m.user_id) as mine,
      exists (select 1 from public.round_answers a where a.round_id = x.id and a.user_id <> m.user_id) as theirs
    from public.rounds x where x.conversation_id = m.conversation_id and x.created_at > clock_timestamp() - interval '3 days'
      and exists (select 1 from public.round_answers a where a.round_id = x.id)
    order by ((select count(*) from public.round_answers a where a.round_id = x.id) = 1) desc, x.created_at desc limit 1
  ) r
  where m.user_id = auth.uid();
$$;

-- Either person can clear the answers they've both seen.
create or replace function public.clear_questions(conv uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_member(conv) then raise exception 'not_member'; end if;
  delete from public.rounds r where r.conversation_id = conv
    and (select count(*) from public.round_answers a where a.round_id = r.id) = 2;
end $$;

do $$
declare f text;
begin
  foreach f in array array['round_lock(uuid)', 'round_view(public.rounds,uuid)', 'sweep_questions()'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['friend_questions()', 'make_ask(uuid,text,text,text)', 'answer_ask(uuid,text,text)', 'keep_link_key(uuid,text,text)',
    'my_asks()', 'drop_ask(uuid)', 'chat_questions(uuid)', 'answer_question(uuid,text,text)', 'my_questions()', 'clear_questions(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
revoke execute on function public.peek_ask(uuid) from public;
grant execute on function public.peek_ask(uuid) to anon, authenticated;

do $$ begin
  create extension if not exists pg_cron;
  perform cron.schedule('backline-question-sweep', '23 * * * *', 'select public.sweep_questions()');
exception when others then
  raise notice 'pg_cron is not available: turn it on under Database > Extensions, then run this file again.';
end $$;

notify pgrst, 'reload schema';
