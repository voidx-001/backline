-- BACKLINE: direct connect by username (no request/accept step) + block
-- Run once in Supabase > SQL Editor > New query > Run (after 002, 003, 004)

-- The request flow is gone.
drop function if exists public.send_request(text);
drop function if exists public.respond_request(uuid, boolean);
drop function if exists public.incoming_requests();
drop function if exists public.outgoing_requests();
drop table if exists public.contact_requests cascade;

create table if not exists public.blocks (
  blocker uuid not null references public.profiles(id) on delete cascade,
  blocked uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked),
  check (blocker <> blocked)
);
alter table public.blocks enable row level security; -- no policies: functions only

-- Connect to someone by exact username. Opens the channel straight away.
-- Unknown user, "requests off" and "they blocked me" all give the same error.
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

  if (select count(*) from public.conversation_members
      where user_id = me and joined_at > now() - interval '24 hours') >= 20 then
    raise exception 'too_many_requests';
  end if;

  conv := public.open_conversation(me, target.id);
  return query select conv, target.username, true;
end $$;

-- Block someone: closes the chat (messages included) and stops them connecting again.
create or replace function public.block_user(u text)
returns void language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  target uuid;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select id into target from public.profiles where username = lower(trim(coalesce(u, '')));
  if target is null then raise exception 'user_not_found'; end if;
  if target = me then raise exception 'own_name'; end if;

  insert into public.blocks (blocker, blocked) values (me, target) on conflict do nothing;

  delete from public.conversations c
  where c.id in (
    select a.conversation_id
    from public.conversation_members a
    join public.conversation_members b on b.conversation_id = a.conversation_id
    where a.user_id = me and b.user_id = target
  );
end $$;

create or replace function public.unblock_user(u text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  delete from public.blocks
  where blocker = auth.uid()
    and blocked = (select id from public.profiles where username = lower(trim(coalesce(u, ''))));
end $$;

create or replace function public.my_blocks()
returns table (username text)
language sql security definer set search_path = public stable as $$
  select p.username from public.blocks b
  join public.profiles p on p.id = b.blocked
  where b.blocker = auth.uid()
  order by b.created_at desc;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'connect_user(text)', 'block_user(text)', 'unblock_user(text)', 'my_blocks()'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
