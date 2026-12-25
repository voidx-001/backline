-- BACKLINE: room colours (one per chat, shared by both people)
-- Run once in Supabase > SQL Editor > New query > Run (after 001 to 006)
-- Only adds things. Until it is run, chats keep their automatic colour.

alter table public.conversations add column if not exists room text
  check (room in ('brick', 'cobalt', 'pine', 'butter', 'berry', 'lagoon', 'moss', 'toffee'));

create or replace function public.set_room(conv uuid, new_room text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_member(conv) then raise exception 'not_member'; end if;
  update public.conversations set room = new_room where id = conv;
end $$;
revoke execute on function public.set_room(uuid, text) from public, anon;
grant execute on function public.set_room(uuid, text) to authenticated;

notify pgrst, 'reload schema';
