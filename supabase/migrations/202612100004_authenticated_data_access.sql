-- Allow the operations covered by the existing owner-scoped RLS policies.
grant select, update on public.profiles to authenticated;
grant select on public.model_versions to authenticated;
grant select, insert, delete on public.analyses, public.reports to authenticated;
grant select, insert on public.analysis_predictions, public.reference_matches, public.analysis_tombstones to authenticated;
grant select, insert, update, delete on public.reference_datasets to authenticated;

-- PostgREST upserts infer a full unique index for this column pair.
create unique index if not exists reference_datasets_owner_content_key
  on public.reference_datasets (user_id, content_sha256);
