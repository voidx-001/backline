-- BACKLINE: usernames only
-- Run once in Supabase > SQL Editor > New query > Run (after 001 to 013)
-- Put the matching version of the app live first: older copies can't log anyone in after this.
--
-- People have a username and a password. Supabase's login also insists on an ID shaped like an email
-- address. This moves every account to one ending in ".invalid", which is reserved for good, so nobody
-- can own it or receive anything there. All accounts move together, or none do.
-- Passwords, account ids, chats, messages, keys and logged-in devices are not touched.
--
-- To undo, first put a version of the app live that still knows the old IDs (commit 5e3ecd8), because
-- the current one can't log anyone in with them. Then run this:
--   begin;
--   drop trigger if exists check_login_id on auth.users;
--   update auth.users set email = replace(email, '@backline.invalid', '@users.backline.app'),
--     raw_user_meta_data = raw_user_meta_data || jsonb_build_object('email', replace(email, '@backline.invalid', '@users.backline.app'));
--   update auth.identities i set identity_data = i.identity_data || jsonb_build_object('email', u.email) from auth.users u where u.id = i.user_id and i.provider = 'email';
--   commit;

do $$
declare
  odd int;
  total int;
begin
  lock table auth.users in share row exclusive mode; -- nobody signs up halfway through

  -- Stop if any account isn't what we expect, before changing anything.
  select count(*) into odd from auth.users u left join public.profiles p on p.id = u.id
  where p.id is null or u.email is null
    or u.email not in (p.username || '@users.backline.app', p.username || '@backline.invalid');
  if odd > 0 then raise exception '% account(s) have an unexpected login ID. Nothing was changed.', odd; end if;

  update auth.users u set email = p.username || '@backline.invalid', email_change = '',
    raw_user_meta_data = coalesce(u.raw_user_meta_data, '{}') || jsonb_build_object('email', p.username || '@backline.invalid')
  from public.profiles p where p.id = u.id and u.email <> p.username || '@backline.invalid';

  update auth.identities i set identity_data = i.identity_data || jsonb_build_object('email', u.email)
  from auth.users u where u.id = i.user_id and i.provider = 'email' and i.identity_data ->> 'email' is distinct from u.email;

  select count(*) into total from auth.users;
  select count(*) into odd from auth.users u
    join public.profiles p on p.id = u.id
    join auth.identities i on i.user_id = u.id and i.provider = 'email'
  where u.email = p.username || '@backline.invalid' and i.email = u.email;
  if odd <> total then raise exception 'Only % of % accounts moved. Nothing was changed.', odd, total; end if;
end $$;

-- The login ID always matches the username, however the account is made or changed. Without this,
-- someone calling Supabase directly could take the ID that belongs to another username.
create or replace function public.check_login_id()
returns trigger language plpgsql security definer set search_path = public as $$
declare name text;
begin
  if tg_op = 'INSERT' then name := lower(new.raw_user_meta_data ->> 'username');
  else select username into name from public.profiles where id = new.id; end if;
  if name is null or new.email is distinct from name || '@backline.invalid' or coalesce(new.email_change, '') <> '' then
    raise exception 'bad_login_id';
  end if;
  return new;
end $$;
revoke execute on function public.check_login_id() from public, anon, authenticated;
drop trigger if exists check_login_id on auth.users;
create trigger check_login_id before insert or update of email, email_change on auth.users
  for each row execute function public.check_login_id();

-- For Authentication > Hooks > Send Email: throws every login message away instead of sending it.
create or replace function public.send_nothing(event jsonb)
returns jsonb language sql immutable set search_path = public as $$ select '{}'::jsonb $$;
revoke execute on function public.send_nothing(jsonb) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    grant usage on schema public to supabase_auth_admin;
    grant execute on function public.send_nothing(jsonb) to supabase_auth_admin;
  end if;
end $$;

notify pgrst, 'reload schema';
