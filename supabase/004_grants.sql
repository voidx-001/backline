-- BACKLINE: table access for logged-in users
-- Run once in Supabase > SQL Editor > New query > Run
-- This project doesn't grant table access by default. Row-level security still
-- decides which rows each user can see; this only lets the policies run.
-- Read-only: every write goes through the functions.

grant usage on schema public to authenticated;

grant select on public.profiles to authenticated;
grant select on public.conversations to authenticated;
grant select on public.conversation_members to authenticated;
grant select on public.messages to authenticated;

-- Policies call this helper as the logged-in user.
grant execute on function public.is_member(uuid) to authenticated;

notify pgrst, 'reload schema';
