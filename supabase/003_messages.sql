-- BACKLINE Phase 3: end-to-end encrypted messages
-- Run once in Supabase > SQL Editor > New query > Run (after 002_contacts.sql)
-- The server only ever stores ciphertext + iv. It never sees plaintext.

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender uuid not null references public.profiles(id) on delete cascade,
  ciphertext text not null check (length(ciphertext) <= 12000),
  iv text not null check (length(iv) <= 64),
  created_at timestamptz not null default now(),
  expires_at timestamptz
);

create index if not exists messages_conv_created on public.messages (conversation_id, created_at desc);

alter table public.messages enable row level security;

-- Members can read non-expired messages. No direct insert/update/delete.
drop policy if exists "members read messages" on public.messages;
create policy "members read messages" on public.messages
  for select using (
    public.is_member(conversation_id) and (expires_at is null or expires_at > now())
  );

-- Send a message (already encrypted on the device).
create or replace function public.send_message(conv uuid, ct text, iv_b64 text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  secs int;
  new_id uuid;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if not public.is_member(conv) then raise exception 'not_member'; end if;
  select disappear_seconds into secs from public.conversations where id = conv;
  insert into public.messages (conversation_id, sender, ciphertext, iv, expires_at)
  values (conv, me, ct, iv_b64, case when secs is null then null else now() + make_interval(secs => secs) end)
  returning id into new_id;
  return new_id;
end $$;

-- Set the disappearing timer for a conversation (null = off).
create or replace function public.set_disappear(conv uuid, secs int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_member(conv) then raise exception 'not_member'; end if;
  if secs is not null and secs <= 0 then raise exception 'bad_timer'; end if;
  update public.conversations set disappear_seconds = secs where id = conv;
end $$;

-- Delete expired messages in conversations I belong to (called when a chat opens).
create or replace function public.purge_expired()
returns void language sql security definer set search_path = public as $$
  delete from public.messages m
  where m.expires_at is not null and m.expires_at <= now() and public.is_member(m.conversation_id);
$$;

-- Save my public key (the private key never leaves the device).
create or replace function public.set_public_key(k text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if k is null or length(k) > 2000 then raise exception 'bad_key'; end if;
  update public.profiles set public_key = k where id = auth.uid();
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'send_message(uuid,text,text)', 'set_disappear(uuid,int)', 'purge_expired()', 'set_public_key(text)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- Live delivery. Realtime respects the read policy above.
do $$ begin
  alter publication supabase_realtime add table public.messages;
exception when duplicate_object then null; when undefined_object then null;
end $$;

notify pgrst, 'reload schema';
