-- BACKLINE: reactions
-- Run once in Supabase > SQL Editor > New query > Run (after 001 to 014)
-- Only adds things. Until it is run, the app hides reactions. Replies work without it.
--
-- One reaction per person per message. The emoji is encrypted on the device like a message, and every
-- choice has the same length, so the server knows that someone reacted but not with what.

create table if not exists public.reactions (
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  ciphertext text not null check (length(ciphertext) <= 200),
  iv text not null check (length(iv) <= 64),
  at timestamptz not null default clock_timestamp(),
  primary key (message_id, user_id)
);
create index if not exists reactions_conversation on public.reactions (conversation_id, at desc);
alter table public.reactions enable row level security;
revoke all on public.reactions from anon, authenticated;
grant select on public.reactions to authenticated;

-- People in the chat can read them. No direct writes.
drop policy if exists "members read reactions" on public.reactions;
create policy "members read reactions" on public.reactions
  for select using (public.is_member(conversation_id));

-- Add or change my reaction. No ciphertext takes it away.
create or replace function public.react(msg uuid, ct text, iv_b64 text)
returns void language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  conv uuid;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select conversation_id into conv from public.messages where id = msg and (expires_at is null or expires_at > now());
  if conv is null or not public.is_member(conv) then raise exception 'message_gone'; end if;
  if ct is null then
    delete from public.reactions where message_id = msg and user_id = me;
    return;
  end if;
  insert into public.reactions (message_id, user_id, conversation_id, ciphertext, iv) values (msg, me, conv, ct, iv_b64)
  on conflict (message_id, user_id) do update set ciphertext = excluded.ciphertext, iv = excluded.iv, at = clock_timestamp();
end $$;
revoke execute on function public.react(uuid, text, text) from public, anon;
grant execute on function public.react(uuid, text, text) to authenticated;

-- A banned account can't react either (see 010).
drop trigger if exists stop_banned on public.reactions;
create trigger stop_banned before insert or update on public.reactions for each row execute function safety.stop_banned();

notify pgrst, 'reload schema';
