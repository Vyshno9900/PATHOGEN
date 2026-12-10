-- New-project schema for Pathogen Atlas. Client access is denied by default through RLS.
-- Run only in the intended Supabase project after reviewing data-retention requirements.
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  preferences jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.handle_new_user_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, nullif(new.raw_user_meta_data ->> 'display_name', ''))
  on conflict (id) do nothing;
  return new;
end;
$$;
revoke all on function public.handle_new_user_profile() from public, anon, authenticated;
drop trigger if exists on_auth_user_created_pathogen on auth.users;
create trigger on_auth_user_created_pathogen
  after insert on auth.users
  for each row execute procedure public.handle_new_user_profile();

create table if not exists public.model_versions (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  version text not null,
  model_kind text not null check (model_kind in ('foundation_encoder', 'classifier', 'algorithmic_baseline')),
  source_url text,
  license text,
  scope text,
  status text not null default 'unavailable' check (status in ('available', 'unavailable', 'retired')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique(name, version)
);

create table if not exists public.reference_datasets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  source_url text not null,
  version text,
  downloaded_at timestamptz,
  record_count bigint check (record_count is null or record_count >= 0),
  organism_coverage jsonb not null default '[]'::jsonb,
  license text,
  attribution text,
  content_sha256 text,
  import_status text not null default 'not_imported' check (import_status in ('not_imported', 'imported', 'failed', 'retired')),
  storage_path text,
  created_at timestamptz not null default now()
);
create unique index if not exists reference_datasets_owner_hash_idx on public.reference_datasets(user_id, content_sha256) where content_sha256 is not null;

create table if not exists public.analyses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  client_analysis_id text not null,
  sequence_label text not null default 'sequence',
  input_sha256 text not null check (input_sha256 ~ '^[0-9a-f]{64}$'),
  processed_sha256 text not null check (processed_sha256 ~ '^[0-9a-f]{64}$'),
  sequence_length integer not null check (sequence_length > 0),
  preprocessing jsonb not null,
  statistics jsonb not null,
  result_status text not null check (result_status in ('complete', 'inconclusive', 'unavailable', 'failed')),
  software_version text not null,
  model_version_id uuid references public.model_versions(id) on delete set null,
  reference_dataset_id uuid references public.reference_datasets(id) on delete set null,
  -- Sequence is retained for authenticated cross-device history and deleted with the analysis.
  retained_sequence text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id, client_analysis_id)
);
create index if not exists analyses_user_created_idx on public.analyses(user_id, created_at desc);

create table if not exists public.analysis_predictions (
  id uuid primary key default gen_random_uuid(),
  analysis_id uuid not null unique references public.analyses(id) on delete cascade,
  method text not null check (method in ('ml_prediction', 'reference_similarity', 'experimental_confirmation', 'inconclusive')),
  taxid bigint,
  scientific_name text,
  score double precision check (score is null or (score >= 0 and score <= 1)),
  score_semantics text,
  evidence jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.reference_matches (
  id uuid primary key default gen_random_uuid(),
  analysis_id uuid not null references public.analyses(id) on delete cascade,
  dataset_id uuid references public.reference_datasets(id) on delete set null,
  accession text not null,
  taxid bigint,
  scientific_name text,
  identity_percent numeric(7,4) check (identity_percent is null or (identity_percent >= 0 and identity_percent <= 100)),
  query_coverage_percent numeric(7,4) check (query_coverage_percent is null or (query_coverage_percent >= 0 and query_coverage_percent <= 100)),
  e_value double precision check (e_value is null or e_value >= 0),
  bit_score double precision check (bit_score is null or bit_score >= 0),
  provenance jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists reference_matches_analysis_idx on public.reference_matches(analysis_id);

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  analysis_id uuid not null references public.analyses(id) on delete cascade,
  storage_path text not null,
  format text not null check (format in ('pdf', 'xlsx', 'csv')),
  created_at timestamptz not null default now(),
  unique(user_id, storage_path)
);

-- Tombstones stop an offline device from recreating an analysis deleted elsewhere.
create table if not exists public.analysis_tombstones (
  user_id uuid not null references auth.users(id) on delete cascade,
  client_analysis_id text not null,
  deleted_at timestamptz not null default now(),
  primary key(user_id, client_analysis_id)
);

alter table public.profiles enable row level security;
alter table public.model_versions enable row level security;
alter table public.reference_datasets enable row level security;
alter table public.analyses enable row level security;
alter table public.analysis_predictions enable row level security;
alter table public.reference_matches enable row level security;
alter table public.reports enable row level security;
alter table public.analysis_tombstones enable row level security;

create policy "profile owner read" on public.profiles for select to authenticated using (auth.uid() = id);
create policy "profile owner update" on public.profiles for update to authenticated using (auth.uid() = id) with check (auth.uid() = id);
create policy "signed-in model metadata read" on public.model_versions for select to authenticated using (true);
create policy "dataset owner select" on public.reference_datasets for select to authenticated using (auth.uid() = user_id);
create policy "dataset owner insert" on public.reference_datasets for insert to authenticated with check (auth.uid() = user_id);
create policy "dataset owner update" on public.reference_datasets for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "dataset owner delete" on public.reference_datasets for delete to authenticated using (auth.uid() = user_id);
create policy "analysis owner select" on public.analyses for select to authenticated using (auth.uid() = user_id);
create policy "analysis owner insert" on public.analyses for insert to authenticated with check (auth.uid() = user_id);
create policy "analysis owner delete" on public.analyses for delete to authenticated using (auth.uid() = user_id);
create policy "analysis tombstone owner select" on public.analysis_tombstones for select to authenticated using (auth.uid() = user_id);
create policy "analysis tombstone owner insert" on public.analysis_tombstones for insert to authenticated with check (auth.uid() = user_id);
create policy "prediction owner select" on public.analysis_predictions for select to authenticated using (exists (select 1 from public.analyses a where a.id = analysis_id and a.user_id = auth.uid()));
create policy "prediction owner insert" on public.analysis_predictions for insert to authenticated with check (exists (select 1 from public.analyses a where a.id = analysis_id and a.user_id = auth.uid()));
create policy "match owner select" on public.reference_matches for select to authenticated using (exists (select 1 from public.analyses a where a.id = analysis_id and a.user_id = auth.uid()));
create policy "match owner insert" on public.reference_matches for insert to authenticated with check (exists (select 1 from public.analyses a where a.id = analysis_id and a.user_id = auth.uid()));
create policy "report owner select" on public.reports for select to authenticated using (auth.uid() = user_id);
create policy "report owner insert" on public.reports for insert to authenticated with check (auth.uid() = user_id and exists (select 1 from public.analyses a where a.id = analysis_id and a.user_id = auth.uid()));
create policy "report owner delete" on public.reports for delete to authenticated using (auth.uid() = user_id);

-- Private object storage; paths are prefixed by auth.uid(). Create only on Supabase.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('analysis-reports', 'analysis-reports', false, 10485760, array['application/pdf','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','text/csv'])
on conflict (id) do nothing;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('analysis-sequences', 'analysis-sequences', false, 5242880, array['text/plain','application/fasta','application/octet-stream'])
on conflict (id) do nothing;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('reference-datasets', 'reference-datasets', false, 52428800, array['text/plain','application/fasta','application/octet-stream'])
on conflict (id) do nothing;
create policy "report storage owner read" on storage.objects for select to authenticated using (bucket_id = 'analysis-reports' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "report storage owner insert" on storage.objects for insert to authenticated with check (bucket_id = 'analysis-reports' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "report storage owner delete" on storage.objects for delete to authenticated using (bucket_id = 'analysis-reports' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "sequence storage owner read" on storage.objects for select to authenticated using (bucket_id = 'analysis-sequences' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "sequence storage owner insert" on storage.objects for insert to authenticated with check (bucket_id = 'analysis-sequences' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "sequence storage owner delete" on storage.objects for delete to authenticated using (bucket_id = 'analysis-sequences' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "dataset storage owner read" on storage.objects for select to authenticated using (bucket_id = 'reference-datasets' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "dataset storage owner insert" on storage.objects for insert to authenticated with check (bucket_id = 'reference-datasets' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "dataset storage owner update" on storage.objects for update to authenticated using (bucket_id = 'reference-datasets' and (storage.foldername(name))[1] = auth.uid()::text) with check (bucket_id = 'reference-datasets' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "dataset storage owner delete" on storage.objects for delete to authenticated using (bucket_id = 'reference-datasets' and (storage.foldername(name))[1] = auth.uid()::text);

-- Supabase Realtime broadcasts owner-visible changes to all active sessions.
alter table public.analyses replica identity full;
alter table public.reference_datasets replica identity full;
alter table public.profiles replica identity full;
do $$ begin
  alter publication supabase_realtime add table public.analyses;
exception when duplicate_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.reference_datasets;
exception when duplicate_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.profiles;
exception when duplicate_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.analysis_predictions;
exception when duplicate_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.reference_matches;
exception when duplicate_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.reports;
exception when duplicate_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.analysis_tombstones;
exception when duplicate_object then null;
end $$;
