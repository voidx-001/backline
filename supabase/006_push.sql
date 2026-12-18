-- BACKLINE: push notifications (server side)
-- Run once in Supabase > SQL Editor > New query > Run (after 001 to 005)
-- Safe to run before the push function is deployed: until the two Vault
-- secrets below exist, new messages simply send no notification.
--
-- Privacy: a notification never carries message text or a username.
-- The server only knows "this person has a new message", which it knew anyway.

-- Where each device wants its notifications delivered. Functions only.
create table if not exists public.push_subscriptions (
  endpoint text primary key check (length(endpoint) <= 1000 and endpoint like 'https://%'),
  user_id uuid not null references public.profiles(id) on delete cascade,
  p256dh text not null check (length(p256dh) between 1 and 200),
  auth text not null check (length(auth) between 1 and 100),
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security; -- no policies: functions only

-- Save this device for my notifications. A device that was signed in as
-- someone else moves to me. At most 10 devices per person (oldest dropped).
create or replace function public.save_push_subscription(ep text, p256dh text, auth_secret text)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  insert into public.push_subscriptions (endpoint, user_id, p256dh, auth, created_at)
  values (ep, me, p256dh, auth_secret, clock_timestamp())
  on conflict (endpoint) do update
    set user_id = me, p256dh = excluded.p256dh, auth = excluded.auth, created_at = clock_timestamp();
  delete from public.push_subscriptions
  where user_id = me and endpoint in (
    select endpoint from public.push_subscriptions where user_id = me
    order by created_at desc offset 10
  );
end $$;

-- Stop notifications on this device (used by "notify off" and logout).
create or replace function public.delete_push_subscription(ep text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  delete from public.push_subscriptions where endpoint = ep and user_id = auth.uid();
end $$;

do $$
declare f text;
begin
  foreach f in array array['save_push_subscription(text,text,text)', 'delete_push_subscription(text)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- The push function reads these with the service role key. Some projects don't
-- grant table access by default (see 004), so grant exactly what it needs.
grant select on public.messages to service_role;
grant select on public.conversation_members to service_role;
grant select, delete on public.push_subscriptions to service_role;

-- On every new message, ask the push function to notify the other person.
-- Only the message id is sent; the function looks everything else up itself.
create extension if not exists pg_net with schema extensions;

create or replace function public.notify_new_message()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  fn_url text;
  secret text;
begin
  select decrypted_secret into fn_url from vault.decrypted_secrets where name = 'push_function_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'push_webhook_secret';
  if fn_url is null or secret is null then return new; end if;
  perform net.http_post(
    url := fn_url,
    body := jsonb_build_object('message_id', new.id),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', secret),
    timeout_milliseconds := 5000
  );
  return new;
exception when others then
  return new; -- a notification problem must never stop a message being sent
end $$;
revoke execute on function public.notify_new_message() from public, anon, authenticated;

drop trigger if exists on_message_notify on public.messages;
create trigger on_message_notify
  after insert on public.messages
  for each row execute function public.notify_new_message();

notify pgrst, 'reload schema';
