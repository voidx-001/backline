-- BACKLINE: key history + recovery backup
-- Run once in Supabase > SQL Editor > New query > Run (after 001 to 007)
-- Only adds things. Existing chats and keys are not touched.

-- Every public key someone has used, so a new key doesn't lock older messages.
create table if not exists public.key_history (
  user_id uuid not null references public.profiles(id) on delete cascade,
  public_key text not null check (length(public_key) <= 2000),
  added_at timestamptz not null default clock_timestamp(),
  primary key (user_id, public_key)
);
alter table public.key_history enable row level security;

-- You see your own keys and those of people you share a chat with. No direct writes.
drop policy if exists "own and partner keys" on public.key_history;
create policy "own and partner keys" on public.key_history
  for select using (
    user_id = auth.uid() or exists (
      select 1 from public.conversation_members me
      join public.conversation_members them on them.conversation_id = me.conversation_id
      where me.user_id = auth.uid() and them.user_id = key_history.user_id
    )
  );
grant select on public.key_history to authenticated;

insert into public.key_history (user_id, public_key)
  select id, public_key from public.profiles where public_key is not null
  on conflict do nothing;

create or replace function public.remember_key()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.public_key is not null then
    insert into public.key_history (user_id, public_key) values (new.id, new.public_key)
    on conflict (user_id, public_key) do update set added_at = clock_timestamp();
  end if;
  return new;
end $$;
revoke execute on function public.remember_key() from public, anon, authenticated;

drop trigger if exists on_key_change on public.profiles;
create trigger on_key_change
  after insert or update of public_key on public.profiles
  for each row execute function public.remember_key();

-- Your private key, locked on your device with a recovery code the server never sees.
create table if not exists public.key_backups (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  backup text not null check (length(backup) <= 1000000),
  updated_at timestamptz not null default now()
);
alter table public.key_backups enable row level security; -- no policies: functions only

-- Switch to a new key and store its backup together, so one can't exist without the other.
create or replace function public.set_identity(k text, new_backup text)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if k is null or length(k) > 2000 then raise exception 'bad_key'; end if;
  if new_backup is null or length(new_backup) > 1000000 then raise exception 'bad_backup'; end if;
  insert into public.key_backups (user_id, backup) values (me, new_backup)
  on conflict (user_id) do update set backup = excluded.backup, updated_at = now();
  update public.profiles set public_key = k where id = me;
end $$;

create or replace function public.get_key_backup()
returns text language sql security definer set search_path = public stable as $$
  select backup from public.key_backups where user_id = auth.uid();
$$;

do $$
declare f text;
begin
  foreach f in array array['set_identity(text,text)', 'get_key_backup()'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
