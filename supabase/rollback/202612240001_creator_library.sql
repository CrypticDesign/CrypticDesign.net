-- Refuses once anyone has saved work. Turn the feature off and preserve the records instead.
begin;
lock table public.creator_projects, public.creator_assets, public.creator_collections, public.creator_library_events in access exclusive mode;
do $$
begin
  if exists(select from public.creator_projects) or exists(select from public.creator_assets)
     or exists(select from public.creator_collections) or exists(select from public.creator_library_events) then
    raise exception 'Creator library contains records. Preserve them and plan a recovery migration';
  end if;
end $$;
create or replace function public.editorial_creator_media_ok(p_member uuid,doc jsonb) returns boolean
language sql stable set search_path = pg_catalog as $$ select doc->'media' = '[]'::jsonb $$;
create or replace function public.editorial_submit_media(p_member uuid,p_actor uuid,doc jsonb) returns text
language sql set search_path = pg_catalog as $$ select null::text $$;
create or replace function public.editorial_ready_document(doc jsonb) returns jsonb
language sql stable set search_path = pg_catalog as $$ select doc $$;
create or replace function public.editorial_assets_waiting(p_permissions jsonb) returns bigint
language sql stable set search_path = pg_catalog as $$ select 0::bigint $$;
drop function public.creator_library_command(uuid,jsonb), public.creator_library_review(uuid,uuid,jsonb),
  public.creator_library_media(text), public.creator_asset_json(public.creator_assets),
  public.creator_version_json(public.creator_asset_versions), public.creator_asset_issue(text,jsonb),
  public.creator_media_version(text);
alter table public.creator_assets drop constraint creator_assets_parent_id_parent_number_fkey;
drop table public.creator_library_events, public.creator_project_stories, public.creator_collection_assets,
  public.creator_collections, public.creator_asset_versions, public.creator_assets, public.creator_projects;
drop function public.creator_library_guard();
commit;
