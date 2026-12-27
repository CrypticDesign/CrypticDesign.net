-- Local review only. Do not apply to shared systems without migration approval.
-- Prepared posts for X and Facebook: words, order, timing and approval.
-- Robert asked for this on December 25, 2026. Nothing here can post. A person posts by hand,
-- then saves the link, which marks the plan as posted in the same transaction.
create table public.editorial_post_plans (
  id uuid primary key,
  item_id uuid references public.editorial_items(id),
  release_slug text check (release_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  property text,
  title text not null check (char_length(title) between 1 and 200),
  channel text not null check (channel in ('x','facebook')),
  -- The post itself, then its replies on X or its first comment on Facebook.
  parts text[] not null check (cardinality(parts) between 1 and case channel when 'x' then 10 else 2 end
    and char_length(array_to_string(parts,'','')) <= 20000),
  link_last boolean not null default false,
  tracked boolean not null default false,
  planned_at timestamptz,
  status text not null default 'draft' check (status in ('draft','approved','posted','discarded')),
  version int not null default 1 check (version >= 1),
  -- The story revision the words were approved against.
  revision int,
  approved_by uuid references public.operator_principals(account_id),
  approved_at timestamptz,
  post_id uuid unique references public.editorial_posts(id),
  created_by uuid not null references public.operator_principals(account_id),
  created_at timestamptz not null default clock_timestamp(),
  updated_by uuid not null references public.operator_principals(account_id),
  updated_at timestamptz not null default clock_timestamp(),
  check ((item_id is null) <> (release_slug is null)),
  check ((status = 'posted') = (post_id is not null)),
  check (status not in ('approved','posted') or (approved_by is not null and approved_at is not null))
);
create index editorial_plan_order on public.editorial_post_plans(status, planned_at);
create index editorial_plan_item on public.editorial_post_plans(item_id);
alter table public.editorial_post_plans enable row level security;
revoke all on public.editorial_post_plans from public, anon, authenticated, service_role;

create function public.editorial_social_plan(p_actor uuid,p_session uuid,p_request jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp set timezone = 'UTC' as $$
declare
  op text := p_request->>'action';
  key uuid := (p_request->>'requestId')::uuid;
  target uuid := (p_request->>'id')::uuid;
  permissions jsonb;
  plan public.editorial_post_plans;
  needed text;
  doc jsonb;
  result jsonb;
  words text[];
  note text;
begin
  perform 1 from public.operator_access_sessions s
    join public.operator_principals o on o.account_id = s.operator_account_id
    where s.id = p_session and o.account_id = p_actor and o.status = 'active'
      and 'account:inspect' = any(o.capabilities) and s.revoked_at is null
      and s.issued_at <= clock_timestamp() and s.expires_at > clock_timestamp()
    for share of o,s;
  if not found then return jsonb_build_object('error','Operator session required.','code',403); end if;
  select coalesce(jsonb_object_agg(property,capabilities),'{}') into permissions from (
    select property,capabilities from public.editorial_grants
    where operator_account_id = p_actor and 'read' = any(capabilities) for share
  ) g;
  if permissions = '{}' then return jsonb_build_object('error','Editorial access required.','code',403); end if;

  if op in ('plan_save','plan_time','plan_approve','plan_reopen','plan_discard','plan_posted') then
    if key is null or target is null then return jsonb_build_object('error','A request ID is required.','code',400); end if;
    perform pg_advisory_xact_lock(hashtextextended(target::text, 4233));
    select * into plan from public.editorial_post_plans where id = target for update;
    if not found then
      if op <> 'plan_save' or (p_request->>'version')::int <> 0 then
        return jsonb_build_object('error','This post is unavailable. Load posts again.','code',404);
      end if;
      plan.item_id := (p_request->>'item')::uuid;
      plan.release_slug := p_request->>'release';
      plan.channel := p_request->>'channel';
      if plan.item_id is not null then
        select property into plan.property from public.editorial_items
          where id = plan.item_id and in_studio and permissions ? property;
        if not found then return jsonb_build_object('error','Content unavailable.','code',404); end if;
        plan.title := public.editorial_live_public(plan.item_id)->>'title';
        if plan.title is null then
          return jsonb_build_object('error','Only a published story with a Public section can be posted.','code',409);
        end if;
      else
        plan.property := p_request->>'property';
        plan.title := p_request->>'title';
      end if;
    elsif plan.property is not null and not permissions ? plan.property then
      return jsonb_build_object('error','This post is unavailable. Load posts again.','code',404);
    end if;
    -- Anyone who writes can prepare words. Only a publisher can approve, reopen or record a post.
    needed := case when op in ('plan_save','plan_time','plan_discard') and coalesce(plan.status,'draft') = 'draft' then 'author' else 'publish' end;
    if not (case when plan.property is not null then coalesce(permissions->plan.property ?| array[needed,'publish'],false)
      else exists (select 1 from jsonb_each(permissions) g where g.value ?| array[needed,'publish']) end) then
      return jsonb_build_object('error','Editorial permission denied.','code',403);
    end if;
    -- A retry after a lost reply finds its own post already recorded.
    if op = 'plan_posted' and plan.status = 'posted' and plan.post_id = key then
      return public.editorial_social_plan(p_actor,p_session,'{"action":"plans"}');
    end if;
    if plan.id is not null and plan.version is distinct from (p_request->>'version')::int then
      return jsonb_build_object('error','This post changed in another tab. Load posts again to see the newest words.','code',409);
    end if;

    if op = 'plan_save' then
      if coalesce(plan.status,'draft') <> 'draft' then
        return jsonb_build_object('error','These words are approved. Choose Edit again to change them.','code',409);
      end if;
      select array_agg(value order by ordinality) into words
        from jsonb_array_elements_text(p_request->'parts') with ordinality;
      begin
        if plan.id is null then
          insert into public.editorial_post_plans(id,item_id,release_slug,property,title,channel,parts,link_last,tracked,planned_at,created_by,updated_by)
            values (target,plan.item_id,plan.release_slug,plan.property,plan.title,plan.channel,words,
              coalesce((p_request->>'linkLast')::boolean,false),coalesce((p_request->>'tracked')::boolean,false),
              (p_request->>'plannedAt')::timestamptz,p_actor,p_actor);
        else
          update public.editorial_post_plans set parts = words,link_last = coalesce((p_request->>'linkLast')::boolean,false),
            tracked = coalesce((p_request->>'tracked')::boolean,false),planned_at = (p_request->>'plannedAt')::timestamptz,
            version = version+1,updated_by = p_actor,updated_at = clock_timestamp() where id = target;
        end if;
      exception when check_violation or not_null_violation then
        return jsonb_build_object('error','Check the words and try again.','code',422);
      end;
    elsif plan.status in ('posted','discarded') then
      return jsonb_build_object('error','This post is finished. Load posts again.','code',409);
    elsif op = 'plan_time' then
      update public.editorial_post_plans set planned_at = (p_request->>'plannedAt')::timestamptz,
        version = version+1,updated_by = p_actor,updated_at = clock_timestamp() where id = target;
    elsif op = 'plan_approve' then
      if plan.item_id is not null then
        perform 1 from public.editorial_items where id = plan.item_id for share;
        doc := public.editorial_live_public(plan.item_id);
        if doc is null then
          return jsonb_build_object('error','Publish the story again before approving its post.','code',409);
        end if;
      end if;
      update public.editorial_post_plans set status = 'approved',approved_by = p_actor,approved_at = clock_timestamp(),
        title = coalesce(doc->>'title',title),
        revision = (select live_revision from public.editorial_items where id = plan.item_id),
        version = version+1,updated_by = p_actor,updated_at = clock_timestamp() where id = target;
      note := 'Approved words for ';
    elsif op = 'plan_reopen' then
      update public.editorial_post_plans set status = 'draft',approved_by = null,approved_at = null,revision = null,
        version = version+1,updated_by = p_actor,updated_at = clock_timestamp() where id = target;
      note := 'Reopened words for ';
    elsif op = 'plan_discard' then
      update public.editorial_post_plans set status = 'discarded',approved_by = null,approved_at = null,revision = null,
        version = version+1,updated_by = p_actor,updated_at = clock_timestamp() where id = target;
      note := 'Discarded the post for ';
    elsif op = 'plan_posted' then
      if plan.status <> 'approved' then
        return jsonb_build_object('error','Approve the words before saving the post link.','code',409);
      end if;
      -- The same checks and record as any posted link, in this transaction.
      result := public.editorial_social(p_actor,p_session,jsonb_strip_nulls(jsonb_build_object('action','post','requestId',key,
        'id',plan.item_id,'release',plan.release_slug,'title',plan.title,'property',plan.property,
        'channel',plan.channel,'url',p_request->>'url')));
      if result ? 'error' then return result; end if;
      update public.editorial_post_plans set status = 'posted',post_id = key,
        version = version+1,updated_by = p_actor,updated_at = clock_timestamp() where id = target;
    end if;
    if note is not null then
      begin
        insert into public.editorial_events(actor,session_id,item_id,property,title,action,result,reason,revision,request_id,code)
          values (p_actor,p_session,plan.item_id,plan.property,plan.title,op,'success',
            note || case plan.channel when 'x' then 'X' else 'Facebook' end,null,key,200);
      exception when unique_violation then
        raise exception using errcode = 'data_exception', message = 'Request ID was already used';
      end;
    end if;
  elsif op <> 'plans' then
    return jsonb_build_object('error','Unknown command.','code',400);
  end if;

  -- Open work first, then the newest posts. Discarded words are kept but not listed.
  select jsonb_agg(jsonb_build_object('id',p.id,'itemId',p.item_id,'release',p.release_slug,'property',p.property,
      'title',p.title,'channel',p.channel,'parts',p.parts,'linkLast',p.link_last,'tracked',p.tracked,
      'plannedAt',p.planned_at,'status',p.status,'version',p.version,'approvedAt',p.approved_at,
      'updatedAt',p.updated_at,'postId',p.post_id,'postUrl',(select url from public.editorial_posts where id = p.post_id),
      'postedAt',(select posted_at from public.editorial_posts where id = p.post_id),
      'live',case when p.item_id is not null then public.editorial_live_public(p.item_id) is not null end,
      'changed',p.status = 'approved' and p.item_id is not null
        and p.revision is distinct from (select live_revision from public.editorial_items where id = p.item_id))
      order by p.status = 'posted',p.planned_at nulls last,p.updated_at desc,p.id)
    into result from (select * from public.editorial_post_plans
      where status <> 'discarded' and (property is null or permissions ? property)
      order by status = 'posted',updated_at desc,id limit 300) p;
  return jsonb_build_object('plans',coalesce(result,'[]'),
    -- Only pictures the Public section already shows.
    'pictures',(select coalesce(jsonb_object_agg(i.id,m.media),'{}') from (select id from public.editorial_items
        where in_studio and live_revision is not null and permissions ? property order by published_at desc,id limit 50) i
      cross join lateral (select jsonb_agg(jsonb_build_object('id',x->>'id','alt',x->>'alt','credit',x->>'credit')) media
        from jsonb_array_elements(public.editorial_live_public(i.id)->'media') x where x->>'audience' = 'public') m
      where m.media is not null));
exception when data_exception then
  return jsonb_build_object('error','Invalid command parameters.','code',400);
end $$;
revoke all on function public.editorial_social_plan(uuid,uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.editorial_social_plan(uuid,uuid,jsonb) to service_role;
