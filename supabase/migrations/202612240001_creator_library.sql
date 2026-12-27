-- Local review only. Do not apply to shared systems without migration approval.
-- Projects, assets, versions and collections for Creator Studio (CRY-535).
-- Robert approved this storage design on December 24, 2026. Rights, canon, review and
-- publication are separate decisions. Work is private until its creator submits it.
-- Nothing here is ever deleted, including when a membership ends.
create table public.creator_projects (
  id uuid primary key,
  owner_member_id uuid not null references public.member_profiles(id),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  summary text not null default '' check (char_length(summary) <= 1200),
  archived_at timestamptz,
  version int not null default 1 check (version >= 1),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (id, owner_member_id)
);
create index creator_project_owner on public.creator_projects(owner_member_id, updated_at desc);

-- The ID belongs to the asset, never to the tool, provider or file that made it.
create table public.creator_assets (
  id uuid primary key,
  owner_member_id uuid not null references public.member_profiles(id),
  project_id uuid,
  kind text not null check (kind in ('image','video','audio','3d','document','game')),
  parent_id uuid,
  parent_number int,
  current_number int not null default 1 check (current_number >= 1),
  version int not null default 1 check (version >= 1),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (id, owner_member_id),
  foreign key (project_id, owner_member_id) references public.creator_projects(id, owner_member_id),
  check ((parent_id is null) = (parent_number is null) and parent_id is distinct from id)
);
create index creator_asset_owner on public.creator_assets(owner_member_id, updated_at desc);

create table public.creator_asset_versions (
  asset_id uuid not null references public.creator_assets(id),
  number int not null check (number >= 1),
  file_hash text not null check (file_hash ~ '^[0-9a-f]{64}$'),
  file_name text not null check (char_length(file_name) between 1 and 200),
  mime text not null,
  bytes bigint not null check (bytes between 1 and 52428800),
  details jsonb not null check (jsonb_typeof(details) = 'object' and octet_length(details::text) <= 40000),
  rights_status text not null default 'pending' check (rights_status in ('pending','verified','rejected')),
  canon_status text not null default 'working' check (canon_status in ('working','candidate','canon','excluded')),
  review_status text not null default 'private' check (review_status in ('private','submitted','changes','approved','declined')),
  publication_status text not null default 'none' check (publication_status in ('none','cleared','withdrawn')),
  note text,
  submitted_at timestamptz,
  decided_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  primary key (asset_id, number),
  check (review_status = 'private' or submitted_at is not null),
  check (review_status not in ('changes','declined') or note is not null),
  -- Clearing for readers needs both earlier decisions. It never makes them.
  check (publication_status <> 'cleared' or (rights_status = 'verified' and review_status = 'approved'))
);
create index creator_asset_queue on public.creator_asset_versions(review_status, submitted_at);
alter table public.creator_assets add foreign key (parent_id, parent_number)
  references public.creator_asset_versions(asset_id, number);

create table public.creator_collections (
  id uuid primary key,
  owner_member_id uuid not null references public.member_profiles(id),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  summary text not null default '' check (char_length(summary) <= 1200),
  archived_at timestamptz,
  version int not null default 1 check (version >= 1),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (id, owner_member_id)
);
create table public.creator_collection_assets (
  collection_id uuid not null,
  asset_id uuid not null,
  owner_member_id uuid not null,
  position int not null,
  primary key (collection_id, asset_id),
  foreign key (collection_id, owner_member_id) references public.creator_collections(id, owner_member_id),
  foreign key (asset_id, owner_member_id) references public.creator_assets(id, owner_member_id)
);
create table public.creator_project_stories (
  item_id uuid primary key references public.editorial_items(id),
  project_id uuid not null,
  owner_member_id uuid not null,
  foreign key (project_id, owner_member_id) references public.creator_projects(id, owner_member_id)
);

-- Append-only record. Studio reasons stay in editorial_events. Creators see only the outcome and note.
create table public.creator_library_events (
  seq bigint generated always as identity primary key,
  member_id uuid not null,
  actor uuid not null,
  by_studio boolean not null default false,
  subject text not null check (subject in ('project','asset','collection')),
  subject_id uuid not null,
  number int,
  action text not null,
  detail text not null default '',
  occurred_at timestamptz not null default clock_timestamp()
);
create index creator_library_history on public.creator_library_events(subject_id, seq desc);
create index creator_library_rate on public.creator_library_events(actor, occurred_at desc);

create function public.creator_library_guard() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  if tg_op = 'DELETE' then raise exception 'Creator work is never deleted'; end if;
  if tg_table_name = 'creator_library_events' then raise exception 'Creator history is immutable'; end if;
  if tg_table_name = 'creator_asset_versions' then
    if (new.asset_id,new.number,new.file_hash,new.file_name,new.mime,new.bytes,new.created_at)
        is distinct from (old.asset_id,old.number,old.file_hash,old.file_name,old.mime,old.bytes,old.created_at) then
      raise exception 'A saved version keeps its file';
    end if;
    if new.details is distinct from old.details and old.review_status not in ('private','changes') then
      raise exception 'Reviewed details cannot change. Add a version';
    end if;
  elsif (new.id,new.owner_member_id,new.kind,new.created_at,new.parent_id,new.parent_number)
      is distinct from (old.id,old.owner_member_id,old.kind,old.created_at,old.parent_id,old.parent_number) then
    raise exception 'Asset identity and sources are permanent';
  end if;
  return new;
end $$;
create trigger creator_asset_guard before update or delete on public.creator_assets
  for each row execute function public.creator_library_guard();
create trigger creator_version_guard before update or delete on public.creator_asset_versions
  for each row execute function public.creator_library_guard();
create trigger creator_event_guard before update or delete on public.creator_library_events
  for each row execute function public.creator_library_guard();

alter table public.creator_projects enable row level security;
alter table public.creator_assets enable row level security;
alter table public.creator_asset_versions enable row level security;
alter table public.creator_collections enable row level security;
alter table public.creator_collection_assets enable row level security;
alter table public.creator_project_stories enable row level security;
alter table public.creator_library_events enable row level security;
revoke all on public.creator_projects, public.creator_assets, public.creator_asset_versions, public.creator_collections,
  public.creator_collection_assets, public.creator_project_stories, public.creator_library_events
  from public, anon, authenticated, service_role;
revoke all on sequence public.creator_library_events_seq_seq from public, anon, authenticated, service_role;

-- A story refers to one exact version: kind:asset:number.
create function public.creator_media_version(p_media text) returns public.creator_asset_versions
language sql stable set search_path = pg_catalog as $$
  select v from public.creator_asset_versions v join public.creator_assets a on a.id = v.asset_id
  where p_media ~ '^(image|audio|video):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}:[1-9][0-9]{0,5}$'
    and v.asset_id = split_part(p_media,':',2)::uuid and v.number = split_part(p_media,':',3)::int
    and a.kind = split_part(p_media,':',1)
$$;

create function public.creator_asset_issue(p_kind text,d jsonb) returns text
language sql immutable set search_path = pg_catalog as $$
  select case
    when btrim(coalesce(d->>'title','')) = '' then 'Add a title.'
    when btrim(coalesce(d->>'description','')) = '' then 'Describe the asset for people who can’t see or hear it.'
    when p_kind in ('audio','video') and btrim(coalesce(d->>'transcript','')) = '' then 'Add a transcript.'
    when btrim(coalesce(d->>'credit','')) = '' then 'Add the credit line.'
    when coalesce(d->>'origin','') not in ('human','ai-assisted','generated','imported') then 'Say how it was made.'
    when d->>'origin' in ('ai-assisted','generated') and btrim(coalesce(d->>'tools','')) = '' then 'Name the tools or models you used.'
    when d->>'origin' <> 'human' and btrim(coalesce(d->>'sources','')) = '' then 'Record the source material.'
    when btrim(coalesce(d->>'rightsOwner','')) = '' then 'Name the rights owner.'
    when btrim(coalesce(d->>'rightsLicense','')) = '' then 'Record the license or permission.'
    when btrim(coalesce(d->>'rightsProof','')) = '' then 'Describe your proof of rights.'
  end
$$;

create function public.creator_version_json(v public.creator_asset_versions) returns jsonb
language sql immutable set search_path = pg_catalog as $$
  select jsonb_build_object('number',v.number,'fileName',v.file_name,'mime',v.mime,'bytes',v.bytes,'details',v.details,
    'rights',v.rights_status,'canon',v.canon_status,'review',v.review_status,'publication',v.publication_status,
    'note',v.note,'submittedAt',v.submitted_at,'decidedAt',v.decided_at,'createdAt',v.created_at)
$$;

create function public.creator_asset_json(a public.creator_assets) returns jsonb
language sql stable set search_path = pg_catalog as $$
  select jsonb_build_object('id',a.id,'version',a.version,'kind',a.kind,'project',a.project_id,'updatedAt',a.updated_at,
    'parent',case when a.parent_id is not null then jsonb_build_object('id',a.parent_id,'number',a.parent_number) end,
    'current',public.creator_version_json(v))
  from public.creator_asset_versions v where (v.asset_id,v.number) = (a.id,a.current_number)
$$;

create or replace function public.editorial_creator_media_ok(p_member uuid,doc jsonb) returns boolean
language sql stable set search_path = pg_catalog as $$
  select jsonb_typeof(doc->'media') = 'array' and not exists (
    select 1 from jsonb_array_elements(doc->'media') m where not exists (
      select 1 from public.creator_assets a
      where a.id = (public.creator_media_version(m->>'id')).asset_id and a.owner_member_id = p_member))
$$;

-- Submitting a story submits its private assets too, in the same transaction.
create or replace function public.editorial_submit_media(p_member uuid,p_actor uuid,doc jsonb) returns text
language plpgsql set search_path = pg_catalog as $$
declare
  media text;
  v public.creator_asset_versions;
  problem text;
begin
  for media in select m->>'id' from jsonb_array_elements(doc->'media') m order by 1 loop
    v := public.creator_media_version(media);
    perform 1 from public.creator_assets where id = v.asset_id and owner_member_id = p_member for update;
    if not found then return 'Remove an asset that is no longer available.'; end if;
    select * into v from public.creator_asset_versions where (asset_id,number) = (v.asset_id,v.number) for update;
    if v.review_status = 'declined' then
      return 'Replace “' || (v.details->>'title') || '”. The studio didn’t accept it.';
    end if;
    if v.review_status in ('private','changes') then
      problem := public.creator_asset_issue(split_part(media,':',1),v.details);
      if problem is not null then return '“' || coalesce(nullif(v.details->>'title',''),v.file_name) || '”: ' || problem; end if;
      update public.creator_asset_versions set review_status = 'submitted',submitted_at = statement_timestamp(),
        note = null,decided_at = null where (asset_id,number) = (v.asset_id,v.number);
      update public.creator_assets set version = version + 1,updated_at = statement_timestamp() where id = v.asset_id;
      insert into public.creator_library_events(member_id,actor,subject,subject_id,number,action,detail)
        values (p_member,p_actor,'asset',v.asset_id,v.number,'submit','With the story “' || (doc->>'title') || '”');
    end if;
  end loop;
  return null;
end $$;

-- Readers get an asset only while it is approved, its rights are verified and it is cleared.
create or replace function public.editorial_ready_document(doc jsonb) returns jsonb
language sql stable set search_path = pg_catalog as $$
  select case when jsonb_typeof(doc->'media') is distinct from 'array' then doc
    else jsonb_set(doc,'{media}',coalesce((
      select jsonb_agg(m order by n) from jsonb_array_elements(doc->'media') with ordinality x(m,n)
      where m->>'id' !~ '^(image|audio|video):' or (public.creator_media_version(m->>'id')).publication_status = 'cleared'
    ),'[]')) end
$$;

create or replace function public.editorial_assets_waiting(p_permissions jsonb) returns bigint
language sql stable set search_path = pg_catalog as $$
  select case when p_permissions ? 'singularis' then
    (select count(*) from public.creator_asset_versions where review_status = 'submitted') else 0 end
$$;

create function public.creator_library_command(p_actor uuid,p_request jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp set timezone = 'UTC' as $$
declare
  op text := p_request->>'action';
  target uuid := (p_request->>'id')::uuid;
  expected int := (p_request->>'version')::int;
  member_key uuid;
  required text[] := array['creator.studio.access'];
  granted text[];
  asset public.creator_assets;
  v public.creator_asset_versions;
  file jsonb := p_request->'file';
  found_version int;
  problem text;
  result jsonb;
begin
  if op is null or op not in ('list','asset','file','save_project','save_collection','story_project',
      'add_asset','add_version','save_asset','submit_asset') then
    return jsonb_build_object('code',400,'error','Unknown command.');
  end if;
  if op = 'submit_asset' then required := array_append(required,'creator.review.submit'); end if;
  if op not in ('list','asset','file') then
    perform pg_advisory_xact_lock(hashtextextended(p_actor::text,4233));
  end if;
  select id into member_key from public.member_profiles where account_id = p_actor for share;
  select array_agg(resource) into granted from (
    select resource,effective_at,expires_at from public.entitlement_grants
    where member_id = member_key and resource = any(required) and action = 'read' and revoked_at is null for share
  ) g where effective_at <= clock_timestamp() and (expires_at is null or expires_at > clock_timestamp());
  if not coalesce(granted @> required,false) then
    return jsonb_build_object('code',403,'error','Creator permission required.');
  end if;

  if op = 'file' then
    select x.* into v from public.creator_asset_versions x join public.creator_assets a on a.id = x.asset_id
      where a.id = target and a.owner_member_id = member_key and x.number = (p_request->>'number')::int;
    if not found then return jsonb_build_object('code',404,'error','File unavailable.'); end if;
    return jsonb_build_object('hash',v.file_hash,'mime',v.mime,'name',v.file_name,'bytes',v.bytes);
  end if;
  if op = 'list' then
    return jsonb_build_object(
      'projects',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'version',p.version,'name',p.name,
          'summary',p.summary,'archived',p.archived_at is not null,'updatedAt',p.updated_at,
          'stories',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'title',coalesce(i.submitted_title,i.document->>'title'),
              'status',public.editorial_creator_status(i)) order by i.updated_at desc)
            from public.creator_project_stories s join public.editorial_items i on i.id = s.item_id where s.project_id = p.id),'[]'))
          order by p.archived_at is not null,p.updated_at desc)
        from public.creator_projects p where p.owner_member_id = member_key),'[]'),
      'assets',coalesce((select jsonb_agg(public.creator_asset_json(a) order by a.updated_at desc,a.id)
        from public.creator_assets a where a.owner_member_id = member_key),'[]'),
      'collections',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'version',c.version,'name',c.name,
          'summary',c.summary,'archived',c.archived_at is not null,'updatedAt',c.updated_at,
          'assets',coalesce((select jsonb_agg(x.asset_id order by x.position) from public.creator_collection_assets x
            where x.collection_id = c.id),'[]')) order by c.archived_at is not null,c.updated_at desc)
        from public.creator_collections c where c.owner_member_id = member_key),'[]'),
      'stories',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'title',coalesce(i.submitted_title,i.document->>'title'),
          'project',s.project_id) order by i.updated_at desc)
        from public.editorial_items i left join public.creator_project_stories s on s.item_id = i.id
        where i.owner_member_id = member_key),'[]'),
      'bytes',(select coalesce(sum(x.bytes),0) from public.creator_asset_versions x
        join public.creator_assets a on a.id = x.asset_id where a.owner_member_id = member_key));
  end if;

  if op in ('asset','add_version','save_asset','submit_asset') then
    if op = 'asset' then
      select * into asset from public.creator_assets where id = target and owner_member_id = member_key;
    else
      select * into asset from public.creator_assets where id = target and owner_member_id = member_key for update;
    end if;
    if not found then return jsonb_build_object('code',404,'error','Asset unavailable.'); end if;
    select * into v from public.creator_asset_versions where (asset_id,number) = (asset.id,asset.current_number);
  end if;
  if op <> 'asset' then
    if (select count(*) from public.creator_library_events where actor = p_actor and not by_studio
        and occurred_at >= clock_timestamp() - interval '1 minute') >= 120 then
      return jsonb_build_object('code',429,'error','Wait a minute before trying again.');
    end if;
    if op in ('add_version','save_asset','submit_asset') and expected is distinct from asset.version then
      return jsonb_build_object('code',409,'error','This asset changed. Reopen it before trying again.');
    end if;
    if op in ('add_asset','add_version') and (select coalesce(sum(x.bytes),0) from public.creator_asset_versions x
        join public.creator_assets a on a.id = x.asset_id where a.owner_member_id = member_key)
        + coalesce((file->>'bytes')::bigint,0) > 1073741824 then
      return jsonb_build_object('code',429,'error','Your library is full. It holds 1 GB.');
    end if;
  end if;

  if op = 'save_project' or op = 'save_collection' then
    if expected = 0 then
      if (select count(*) from public.creator_projects where owner_member_id = member_key and op = 'save_project')
        + (select count(*) from public.creator_collections where owner_member_id = member_key and op = 'save_collection') >= 100 then
        return jsonb_build_object('code',429,'error','You can keep up to 100 of these.');
      end if;
      if op = 'save_project' then
        insert into public.creator_projects(id,owner_member_id,name,summary)
          values (target,member_key,btrim(p_request->>'name'),p_request->>'summary');
      else
        insert into public.creator_collections(id,owner_member_id,name,summary)
          values (target,member_key,btrim(p_request->>'name'),p_request->>'summary');
      end if;
    elsif op = 'save_project' then
      update public.creator_projects set name = btrim(p_request->>'name'),summary = p_request->>'summary',
        archived_at = case when (p_request->>'archived')::boolean then coalesce(archived_at,clock_timestamp()) end,
        version = version + 1,updated_at = clock_timestamp()
        where id = target and owner_member_id = member_key and version = expected returning version into found_version;
    else
      update public.creator_collections set name = btrim(p_request->>'name'),summary = p_request->>'summary',
        archived_at = case when (p_request->>'archived')::boolean then coalesce(archived_at,clock_timestamp()) end,
        version = version + 1,updated_at = clock_timestamp()
        where id = target and owner_member_id = member_key and version = expected returning version into found_version;
    end if;
    if expected <> 0 and found_version is null then
      return jsonb_build_object('code',409,'error','This changed in another tab. Reopen it before trying again.');
    end if;
    if op = 'save_collection' then
      delete from public.creator_collection_assets where collection_id = target and owner_member_id = member_key;
      insert into public.creator_collection_assets(collection_id,asset_id,owner_member_id,position)
        select target,a::uuid,member_key,n from jsonb_array_elements_text(p_request->'assets') with ordinality x(a,n);
    end if;
    insert into public.creator_library_events(member_id,actor,subject,subject_id,action,detail)
      values (member_key,p_actor,case op when 'save_project' then 'project' else 'collection' end,target,
        case when expected = 0 then 'create' when (p_request->>'archived')::boolean then 'archive' else 'save' end,p_request->>'name');
    return jsonb_build_object('id',target);
  end if;

  if op = 'story_project' then
    perform 1 from public.editorial_items where id = target and owner_member_id = member_key;
    if not found then return jsonb_build_object('code',404,'error','Story unavailable.'); end if;
    if p_request->>'project' is null then
      delete from public.creator_project_stories where item_id = target;
    else
      insert into public.creator_project_stories(item_id,project_id,owner_member_id)
        values (target,(p_request->>'project')::uuid,member_key)
        on conflict (item_id) do update set project_id = excluded.project_id;
    end if;
    return jsonb_build_object('id',target);
  end if;

  if op = 'add_asset' then
    if (select count(*) from public.creator_assets where owner_member_id = member_key) >= 500 then
      return jsonb_build_object('code',429,'error','You can keep up to 500 assets.');
    end if;
    if p_request ? 'parent' and not exists (select 1 from public.creator_assets
        where id = (p_request->>'parent')::uuid and owner_member_id = member_key) then
      return jsonb_build_object('code',404,'error','The source asset is unavailable.');
    end if;
    insert into public.creator_assets(id,owner_member_id,project_id,kind,parent_id,parent_number)
      select target,member_key,(p_request->>'project')::uuid,p_request->>'kind',s.id,s.current_number
      from (select 1) one left join public.creator_assets s on s.id = (p_request->>'parent')::uuid
      returning * into asset;
    insert into public.creator_asset_versions(asset_id,number,file_hash,file_name,mime,bytes,details)
      values (target,1,file->>'hash',file->>'name',file->>'mime',(file->>'bytes')::bigint,p_request->'details');
  elsif op = 'add_version' then
    if v.review_status = 'submitted' then
      return jsonb_build_object('code',409,'error','The studio is reviewing this asset. Wait for its reply before adding a version.');
    end if;
    if file is not null and p_request->>'kind' is distinct from asset.kind then
      return jsonb_build_object('code',422,'error','Choose the same kind of file as the earlier versions.');
    end if;
    -- Decisions belong to one version. A new one starts private with none of them.
    insert into public.creator_asset_versions(asset_id,number,file_hash,file_name,mime,bytes,details)
      values (target,asset.current_number+1,coalesce(file->>'hash',v.file_hash),coalesce(file->>'name',v.file_name),
        coalesce(file->>'mime',v.mime),coalesce((file->>'bytes')::bigint,v.bytes),v.details);
    update public.creator_assets set current_number = current_number + 1,version = version + 1,
      updated_at = clock_timestamp() where id = target returning * into asset;
  elsif op = 'save_asset' then
    if p_request->'details' is distinct from v.details then
      if v.review_status not in ('private','changes') then
        return jsonb_build_object('code',409,'error','These details were sent for review. Add a version to change them.');
      end if;
      update public.creator_asset_versions set details = p_request->'details' where (asset_id,number) = (target,v.number);
    end if;
    update public.creator_assets set project_id = (p_request->>'project')::uuid,version = version + 1,
      updated_at = clock_timestamp() where id = target returning * into asset;
  elsif op = 'submit_asset' then
    if v.review_status not in ('private','changes') then
      return jsonb_build_object('code',409,'error','This version was already submitted.');
    end if;
    problem := public.creator_asset_issue(asset.kind,v.details);
    if problem is not null then return jsonb_build_object('code',422,'error',problem); end if;
    update public.creator_asset_versions set review_status = 'submitted',submitted_at = clock_timestamp(),
      note = null,decided_at = null where (asset_id,number) = (target,v.number);
    update public.creator_assets set version = version + 1,updated_at = clock_timestamp() where id = target returning * into asset;
  end if;
  if op <> 'asset' then
    insert into public.creator_library_events(member_id,actor,subject,subject_id,number,action,detail)
      values (member_key,p_actor,'asset',target,asset.current_number,
        case op when 'add_asset' then 'create' when 'add_version' then 'version' when 'submit_asset' then 'submit' else 'save' end,
        coalesce(file->>'name',''));
  end if;

  select public.creator_asset_json(asset) || jsonb_build_object(
    'versions',(select jsonb_agg(public.creator_version_json(x) order by x.number desc)
      from public.creator_asset_versions x where x.asset_id = target),
    'source',(select x.details->>'title' from public.creator_asset_versions x
      where (x.asset_id,x.number) = (asset.parent_id,asset.parent_number)),
    'derived',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'title',x.details->>'title') order by a.created_at)
      from public.creator_assets a join public.creator_asset_versions x on (x.asset_id,x.number) = (a.id,a.current_number)
      where a.parent_id = target),'[]'),
    'usedIn',coalesce((select jsonb_agg(distinct coalesce(i.submitted_title,i.document->>'title')) from public.editorial_items i
      where i.owner_member_id = member_key and coalesce(i.submitted_document,i.document)->'media' @? ('$[*].id ? (@ like_regex ":' || target || ':")')::jsonpath),'[]'),
    'history',coalesce((select jsonb_agg(jsonb_build_object('id',e.seq,'at',e.occurred_at,'action',e.action,
        'detail',e.detail,'number',e.number,'studio',e.by_studio) order by e.seq desc)
      from (select * from public.creator_library_events where subject = 'asset' and subject_id = target
        order by seq desc limit 50) e),'[]')) into result;
  return jsonb_build_object('asset',result);
exception
  when foreign_key_violation then
    return jsonb_build_object('code',404,'error','A project or asset in this change is unavailable.');
  when unique_violation then return jsonb_build_object('code',409,'error','This was already saved.');
  when check_violation or not_null_violation or data_exception then
    return jsonb_build_object('code',422,'error','Check the names, lengths and file.');
end $$;

-- Studio decisions. Each call changes exactly one of the four fields on one version.
create function public.creator_library_review(p_actor uuid,p_session uuid,p_request jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp set timezone = 'UTC' as $$
declare
  op text := p_request->>'action';
  target uuid := (p_request->>'id')::uuid;
  num int := (p_request->>'number')::int;
  field text := p_request->>'field';
  choice text := p_request->>'value';
  reason text := btrim(p_request->>'reason');
  permissions jsonb;
  skip_rows int;
  asset public.creator_assets;
  v public.creator_asset_versions;
  before text;
  result jsonb;
begin
  perform 1 from public.operator_access_sessions s
    join public.operator_principals o on o.account_id = s.operator_account_id
    where s.id = p_session and o.account_id = p_actor and o.status = 'active'
      and 'account:inspect' = any(o.capabilities) and s.revoked_at is null
      and s.issued_at <= clock_timestamp() and s.expires_at > clock_timestamp()
    for share of o,s;
  if not found then return jsonb_build_object('error','Operator session required.','code',403); end if;
  select to_jsonb(capabilities) into permissions from public.editorial_grants
    where operator_account_id = p_actor and property = 'singularis' and 'read' = any(capabilities) for share;
  if permissions is null then return jsonb_build_object('error','Editorial access required.','code',403); end if;

  if op = 'list' then
    skip_rows := 20 * (greatest(1,least(coalesce((p_request->>'page')::int,1),1000000))-1);
    with sent as materialized (
      select x.*,a.kind from public.creator_asset_versions x join public.creator_assets a on a.id = x.asset_id
      where x.review_status not in ('private') and x.submitted_at is not null
    ), matching as (
      select * from sent where (nullif(p_request->>'status','') is null or review_status = p_request->>'status')
        and (nullif(p_request->>'q','') is null or strpos(lower(details->>'title'),lower(p_request->>'q')) > 0)
    )
    select jsonb_build_object('total',(select count(*) from matching),'capabilities',permissions,
      'counts',coalesce((select jsonb_object_agg(review_status,n) from
        (select review_status,count(*) n from sent group by review_status) c),'{}'),
      'items',coalesce((select jsonb_agg(jsonb_build_object('id',asset_id,'number',number,'kind',kind,
          'title',details->>'title','credit',details->>'credit','submittedAt',submitted_at,'rights',rights_status,
          'canon',canon_status,'review',review_status,'publication',publication_status)
          order by review_status <> 'submitted',submitted_at,asset_id)
        from (select * from matching order by review_status <> 'submitted',submitted_at,asset_id limit 20 offset skip_rows) p),'[]'))
      into result;
    return result;
  end if;

  if op = 'decide' then select * into asset from public.creator_assets where id = target for update;
  else select * into asset from public.creator_assets where id = target; end if;
  -- A version is the creator's own until it is submitted.
  select * into v from public.creator_asset_versions
    where asset_id = target and number = num and submitted_at is not null;
  if asset.id is null or v.asset_id is null then
    return jsonb_build_object('error','Asset unavailable.','code',404);
  end if;
  if op = 'file' then
    return jsonb_build_object('hash',v.file_hash,'mime',v.mime,'name',v.file_name,'bytes',v.bytes);
  end if;
  if op = 'decide' then
    if not permissions ? (case field when 'canon' then 'approve' when 'publication' then 'publish' else 'review' end) then
      return jsonb_build_object('error','Editorial permission denied.','code',403);
    end if;
    if coalesce(char_length(reason),0) not between 5 and (case when field = 'review' then 1000 else 300 end) then
      return jsonb_build_object('error','Write a reason of at least 5 characters.','code',422);
    end if;
    before := case field when 'rights' then v.rights_status when 'canon' then v.canon_status
      when 'review' then v.review_status when 'publication' then v.publication_status end;
    if before is null then return jsonb_build_object('error','Unknown decision.','code',400); end if;
    if before is distinct from p_request->>'was' then
      return jsonb_build_object('error','Another decision was made. Refresh and review it.','code',409);
    end if;
    if choice = before then return jsonb_build_object('error','That decision is already recorded.','code',409); end if;
    if field = 'review' and (choice not in ('approved','changes','declined') or v.review_status = 'changes') then
      return jsonb_build_object('error','This version is back with its creator.','code',409);
    end if;
    if v.publication_status = 'cleared' and field in ('review','rights') then
      return jsonb_build_object('error','Withdraw it from readers before changing this decision.','code',409);
    end if;
    if field = 'publication' and choice = 'cleared' and (v.rights_status <> 'verified' or v.review_status <> 'approved') then
      return jsonb_build_object('error','Verify the rights and approve the asset before clearing it for readers.','code',409);
    end if;
    begin
      update public.creator_asset_versions set
        rights_status = case field when 'rights' then choice else rights_status end,
        canon_status = case field when 'canon' then choice else canon_status end,
        review_status = case field when 'review' then choice else review_status end,
        publication_status = case field when 'publication' then choice else publication_status end,
        note = case when field <> 'review' then note when choice = 'approved' then null else reason end,
        decided_at = case field when 'review' then clock_timestamp() else decided_at end
        where asset_id = target and number = num returning * into v;
      insert into public.editorial_events(actor,session_id,property,title,action,result,reason,revision,request_id,code)
        values (p_actor,p_session,'singularis',v.details->>'title','asset_' || field,'success',
          initcap(choice) || ': ' || reason,num,(p_request->>'requestId')::uuid,200);
    exception
      when unique_violation then return jsonb_build_object('error','Request ID was already used.','code',409);
      when check_violation or not_null_violation then
        return jsonb_build_object('error','Choose an available decision.','code',422);
    end;
    update public.creator_assets set version = version + 1,updated_at = clock_timestamp() where id = target;
    insert into public.creator_library_events(member_id,actor,by_studio,subject,subject_id,number,action,detail)
      values (asset.owner_member_id,p_actor,true,'asset',target,num,field,choice);
  elsif op <> 'get' then
    return jsonb_build_object('error','Unknown command.','code',400);
  end if;
  return jsonb_build_object('capabilities',permissions,'asset',jsonb_build_object('id',asset.id,'kind',asset.kind,
    'current',public.creator_version_json(v),
    'source',(select x.details->>'title' from public.creator_asset_versions x
      where (x.asset_id,x.number) = (asset.parent_id,asset.parent_number) and x.submitted_at is not null),
    'hasSource',asset.parent_id is not null,
    'usedIn',coalesce((select jsonb_agg(jsonb_build_object('id',i.id,'title',i.document->>'title') order by i.updated_at desc)
      from public.editorial_items i where i.in_studio and i.document->'media' @> jsonb_build_array(
        jsonb_build_object('id',asset.kind || ':' || target || ':' || num))),'[]')));
exception when data_exception then
  return jsonb_build_object('error','Invalid command parameters.','code',400);
end $$;

-- Internal. The server calls this only for media in a story the reader may already open.
create function public.creator_library_media(p_media text) returns jsonb
language sql stable security definer set search_path = pg_catalog, public, pg_temp as $$
  select jsonb_build_object('hash',v.file_hash,'mime',v.mime,'name',v.file_name,'bytes',v.bytes)
  from public.creator_media_version(p_media) v where v.publication_status = 'cleared'
$$;

revoke all on function public.creator_library_guard(), public.creator_media_version(text),
  public.creator_asset_issue(text,jsonb), public.creator_version_json(public.creator_asset_versions),
  public.creator_asset_json(public.creator_assets), public.creator_library_command(uuid,jsonb),
  public.creator_library_review(uuid,uuid,jsonb), public.creator_library_media(text)
  from public, anon, authenticated, service_role;
grant execute on function public.creator_library_command(uuid,jsonb), public.creator_library_review(uuid,uuid,jsonb),
  public.creator_library_media(text) to service_role;
