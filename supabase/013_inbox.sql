-- BACKLINE: the whole chat list in one request
-- Run once in Supabase > SQL Editor > New query > Run (after 001 to 012)
-- Only adds one function. Until it is run, the app asks chat by chat, as before.

-- "seen" is what this device has read: {"chat id": "time of the last message on screen"}. It is only
-- used to count, never stored, so the server doesn't keep a record of when you read things.
-- A chat this device has never opened (a new or restored phone) counts from your own last message in
-- it, so old messages you've answered don't all come back as unread. Counting stops at 100.
create or replace function public.my_inbox(seen jsonb default '{}')
returns table (conversation_id uuid, partner_username text, created_at timestamptz, room text, unread int, last_id uuid)
language sql security definer set search_path = public stable as $$
  select c.id, p.username, c.created_at, c.room,
    (select count(*)::int from (
      select 1 from public.messages m
      where m.conversation_id = c.id and m.sender <> me.user_id and (m.expires_at is null or m.expires_at > now())
        and m.created_at > coalesce((seen ->> c.id::text)::timestamptz,
          (select max(x.created_at) from public.messages x where x.conversation_id = c.id and x.sender = me.user_id), '-infinity')
      limit 100) n),
    (select m.id from public.messages m
      where m.conversation_id = c.id and (m.expires_at is null or m.expires_at > now())
      order by m.created_at desc limit 1)
  from public.conversation_members me
  join public.conversations c on c.id = me.conversation_id
  join public.conversation_members them on them.conversation_id = me.conversation_id and them.user_id <> me.user_id
  join public.profiles p on p.id = them.user_id
  where me.user_id = auth.uid()
  order by c.created_at desc;
$$;
revoke execute on function public.my_inbox(jsonb) from public, anon;
grant execute on function public.my_inbox(jsonb) to authenticated;

notify pgrst, 'reload schema';
