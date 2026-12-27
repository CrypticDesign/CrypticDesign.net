-- Empty environment rollback only. Disable the feature first. If populated,
-- leave the schema intact, revoke the RPC grants and verify a full backup
-- including immutable events and revisions before any further recovery work.
begin;
lock table public.editorial_grants, public.editorial_items, public.editorial_revisions,
  public.editorial_events, public.editorial_posts in access exclusive mode;
do $$
begin
  if exists(select from public.editorial_items) or exists(select from public.editorial_revisions)
     or exists(select from public.editorial_posts) or exists(select from public.editorial_events) or exists(select from public.editorial_grants) then
    raise exception 'Preserve editorial data. Only empty installations can be rolled back.';
  end if;
end $$;
drop function public.editorial_command(uuid,uuid,jsonb), public.editorial_social(uuid,uuid,jsonb),
  public.editorial_live_public(uuid), public.editorial_creator_media_ok(uuid,jsonb),
  public.editorial_submit_media(uuid,uuid,jsonb), public.editorial_ready_document(jsonb),
  public.editorial_assets_waiting(jsonb), public.editorial_delivery(text,text),
  public.editorial_creator_command(uuid,jsonb),
  public.editorial_read(jsonb,jsonb), public.editorial_summary(public.editorial_items),
  public.editorial_creator_status(public.editorial_items), public.editorial_event_matches(public.editorial_events,jsonb),
  public.editorial_audiences(jsonb);
drop table public.editorial_posts, public.editorial_items, public.editorial_revisions, public.editorial_events, public.editorial_grants;
drop function public.editorial_immutable();
commit;
