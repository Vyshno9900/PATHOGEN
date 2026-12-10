alter table public.auth_event_feed enable row level security;
revoke all on public.auth_event_feed from anon, authenticated;
grant select on public.auth_event_feed to authenticated;

drop policy if exists "auth event admins read feed" on public.auth_event_feed;
drop policy if exists "authenticated users read auth event feed" on public.auth_event_feed;
create policy "authenticated users read auth event feed"
  on public.auth_event_feed for select to authenticated
  using (true);
