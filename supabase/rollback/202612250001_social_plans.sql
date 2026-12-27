-- Refuses once anyone has prepared a post. Preserve the words and approvals instead.
begin;
lock table public.editorial_post_plans in access exclusive mode;
do $$
begin
  if exists(select from public.editorial_post_plans) then
    raise exception 'Prepared posts exist. Preserve them and plan a recovery migration';
  end if;
end $$;
drop function public.editorial_social_plan(uuid,uuid,jsonb);
drop table public.editorial_post_plans;
commit;
