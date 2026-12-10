create table if not exists public.auth_event_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.auth_event_feed (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null check (event_type in ('user_signedup', 'user_updated_password')),
  created_at timestamptz not null default now()
);
create index if not exists auth_event_feed_created_idx on public.auth_event_feed(created_at desc);

alter table public.auth_event_admins enable row level security;
alter table public.auth_event_feed enable row level security;
revoke all on public.auth_event_admins, public.auth_event_feed from anon, authenticated;
grant select on public.auth_event_admins, public.auth_event_feed to authenticated;

drop policy if exists "auth event admin reads own membership" on public.auth_event_admins;
create policy "auth event admin reads own membership"
  on public.auth_event_admins for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "auth event admins read feed" on public.auth_event_feed;
create policy "auth event admins read feed"
  on public.auth_event_feed for select to authenticated
  using (
    exists (
      select 1
      from public.auth_event_admins admins
      where admins.user_id = (select auth.uid())
    )
  );

create or replace function public.capture_auth_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.auth_event_feed (user_id, event_type)
    values (new.id, 'user_signedup');
  elsif new.encrypted_password is distinct from old.encrypted_password then
    insert into public.auth_event_feed (user_id, event_type)
    values (new.id, 'user_updated_password');
  end if;
  return new;
end;
$$;
revoke all on function public.capture_auth_activity() from public, anon, authenticated;

drop trigger if exists on_auth_user_activity_pathogen on auth.users;
create trigger on_auth_user_activity_pathogen
  after insert or update of encrypted_password on auth.users
  for each row execute procedure public.capture_auth_activity();

alter table public.auth_event_feed replica identity full;
do $$ begin
  alter publication supabase_realtime add table public.auth_event_feed;
exception when duplicate_object then null;
end $$;
