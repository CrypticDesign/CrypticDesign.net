-- Local review only. Do not apply to shared systems without migration approval.
-- CRY-400 operator sessions are a prerequisite. Nothing grants access by default.
-- Only the server application may call the RPCs. It authenticates the session,
-- validates the complete document, and projects authorized delivery variants.
create table public.editorial_grants (
  operator_account_id uuid not null references public.operator_principals(account_id),
  property text not null check (property ~ '^[a-z][a-z0-9-]{0,79}$'),
  capabilities text[] not null check (capabilities <@ array['read','author','review','approve','publish','media']),
  primary key (operator_account_id, property)
);

-- Changes to the working copy do not affect delivery. An atomic live pointer
-- selects one complete, approved snapshot for all placements.
create table public.editorial_items (
  id uuid primary key,
  document jsonb not null,
  property text generated always as (document->>'property') stored not null,
  slug text generated always as (nullif(document->>'slug','')) stored,
  owner_member_id uuid references public.member_profiles(id),
  submitted_at timestamptz,
  submitted_title text,
  submitted_version int,
  -- The creator's own words, kept so sending a story back never reveals studio edits.
  submitted_document jsonb,
  studio_decision text check (studio_decision in ('changes','declined')),
  studio_note text,
  decided_at timestamptz,
  in_studio boolean generated always as (owner_member_id is null or submitted_at is not null) stored,
  version int not null check (version >= 1),
  status text not null check (status in ('draft','review','approved','committed','published','unpublished','archived')),
  revision int not null default 0 check (revision >= 0),
  live_revision int,
  approved_by uuid references public.operator_principals(account_id),
  approved_at timestamptz,
  published_at timestamptz,
  updated_at timestamptz not null,
  check ((submitted_at is null and submitted_title is null and submitted_version is null and submitted_document is null)
    or (owner_member_id is not null and submitted_at is not null and submitted_title is not null
        and submitted_document is not null and submitted_version is not null and submitted_version between 1 and version)),
  check (in_studio or (status = 'draft' and revision = 0 and live_revision is null and approved_by is null)),
  check ((studio_decision is null) = (studio_note is null) and (studio_decision is null) = (decided_at is null)),
  check (studio_decision is null or owner_member_id is not null),
  check (studio_decision is distinct from 'changes' or submitted_at is null),
  check (studio_decision is distinct from 'declined' or status = 'archived'),
  check ((approved_by is null) = (approved_at is null)),
  check ((live_revision is null) = (published_at is null)),
  check (status <> 'archived' or live_revision is null),
  check (status <> 'published' or (live_revision is not null and live_revision = revision)),
  check (live_revision <= revision),
  check (revision = 0 or slug is not null),
  check (jsonb_typeof(document) = 'object' and octet_length(document::text) <= 524288)
);
-- Private drafts cannot claim a slug. Submission competes atomically with
-- studio saves, while the creator keeps a receipt independent of later edits.
create unique index editorial_slug on public.editorial_items(slug) where in_studio;
create index editorial_creator_library on public.editorial_items(owner_member_id, (coalesce(submitted_at,updated_at)) desc, id)
  where owner_member_id is not null;
create index editorial_library on public.editorial_items(property, updated_at desc, id) where in_studio;
create index editorial_queue on public.editorial_items(property, status) where in_studio;
create index editorial_live on public.editorial_items(published_at desc) where live_revision is not null;

create table public.editorial_revisions (
  item_id uuid not null references public.editorial_items(id),
  revision int not null check (revision > 0),
  document jsonb not null,
  actor uuid not null references public.operator_principals(account_id),
  reason text not null,
  approved_by uuid not null references public.operator_principals(account_id),
  approved_at timestamptz not null,
  created_at timestamptz not null,
  primary key (item_id, revision)
);
alter table public.editorial_items add constraint editorial_live_reference
  foreign key (id, live_revision) references public.editorial_revisions(item_id, revision);
create index editorial_placements on public.editorial_revisions using gin ((document->'destinations'));

-- Failures can target IDs that do not yet exist. No draft body goes in the log.
create table public.editorial_events (
  seq bigint generated always as identity primary key,
  actor uuid not null,
  session_id uuid,
  item_id uuid,
  property text,
  title text,
  action text not null,
  result text not null check (result in ('success','failure')),
  reason text not null,
  revision int,
  occurred_at timestamptz not null default clock_timestamp(),
  request_id uuid,
  fingerprint bytea,
  code int not null,
  check ((session_id is null) = (action in ('creator_save','creator_submit'))),
  check (session_id is not null or (property is null and title is null)
    or (action = 'creator_submit' and result = 'success')),
  unique (actor, request_id)
);
create index editorial_event_history on public.editorial_events(property, seq desc);
create index editorial_item_history on public.editorial_events(item_id, seq desc);
create index editorial_rate on public.editorial_events(actor, occurred_at desc);

-- Links to posts the studio made by hand on other sites. Those sites are never the source of a story.
-- The ID is the request ID, so a retry cannot save a post twice.
create table public.editorial_posts (
  id uuid primary key,
  item_id uuid references public.editorial_items(id),
  release_slug text check (release_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  property text,
  title text not null check (char_length(title) between 1 and 200),
  revision int,
  channel text not null check (channel in ('x','facebook')),
  url text not null unique check (char_length(url) <= 500 and case channel
    when 'x' then url ~ '^https://x\.com/[A-Za-z0-9_]{1,15}/status/[0-9]{5,25}$'
    else url ~ '^https://www\.facebook\.com/[^[:space:]]+$' end),
  posted_by uuid not null references public.operator_principals(account_id),
  posted_at timestamptz not null,
  removed_by uuid references public.operator_principals(account_id),
  removed_at timestamptz,
  check ((item_id is null) <> (release_slug is null)),
  check ((item_id is null) = (revision is null)),
  check (item_id is null or property is not null),
  check ((removed_at is null) = (removed_by is null))
);
create index editorial_post_items on public.editorial_posts(item_id) where removed_at is null;

create function public.editorial_immutable() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  raise exception 'Editorial revisions and events are immutable';
end $$;
create trigger editorial_revision_immutable before update or delete on public.editorial_revisions
  for each row execute function public.editorial_immutable();
create trigger editorial_event_immutable before update or delete on public.editorial_events
  for each row execute function public.editorial_immutable();

alter table public.editorial_grants enable row level security;
alter table public.editorial_items enable row level security;
alter table public.editorial_revisions enable row level security;
alter table public.editorial_events enable row level security;
alter table public.editorial_posts enable row level security;
revoke all on public.editorial_grants, public.editorial_items, public.editorial_revisions, public.editorial_events,
  public.editorial_posts from public, anon, authenticated, service_role;
revoke all on sequence public.editorial_events_seq_seq from public, anon, authenticated, service_role;

create function public.editorial_summary(i public.editorial_items) returns jsonb
language sql stable set search_path = pg_catalog as $$
  select jsonb_build_object(
    'id',i.id,'version',i.version,'status',i.status,'title',i.document->>'title',
    'property',i.property,'slug',coalesce(i.slug,''),'type',i.document->>'type',
    'author',i.document->>'author','updatedAt',i.updated_at,'publishedAt',i.published_at,
    'liveRevision',i.live_revision,'revision',i.revision,
    'fromCreator',i.owner_member_id is not null,'submittedAt',i.submitted_at,'decision',i.studio_decision
  )
$$;

-- What a creator may know about their story. Never the studio's version, edits or workflow state.
create function public.editorial_creator_status(i public.editorial_items) returns text
language sql immutable set search_path = pg_catalog as $$
  select case
    when not i.in_studio then coalesce(i.studio_decision,'draft')
    when i.live_revision is not null then 'published'
    when i.studio_decision = 'declined' then 'declined'
    else 'submitted'
  end
$$;

create function public.editorial_audiences(doc jsonb) returns text[]
language sql immutable set search_path = pg_catalog as $$
  select array(select key from jsonb_each_text(doc->'variants') where btrim(value) <> '' order by key)
$$;

-- Creator assets arrive in the next migration, which replaces these four functions.
-- Until then a creator story carries no media, and studio media needs no asset review.
create function public.editorial_creator_media_ok(p_member uuid,doc jsonb) returns boolean
language sql stable set search_path = pg_catalog as $$ select doc->'media' = '[]'::jsonb $$;
create function public.editorial_submit_media(p_member uuid,p_actor uuid,doc jsonb) returns text
language sql set search_path = pg_catalog as $$ select null::text $$;
create function public.editorial_ready_document(doc jsonb) returns jsonb
language sql stable set search_path = pg_catalog as $$ select doc $$;
create function public.editorial_assets_waiting(p_permissions jsonb) returns bigint
language sql stable set search_path = pg_catalog as $$ select 0::bigint $$;

create function public.editorial_event_matches(e public.editorial_events,f jsonb) returns boolean
language sql immutable set search_path = pg_catalog as $$
  select (nullif(f->>'q','') is null or strpos(lower(coalesce(e.title,'')),lower(f->>'q')) > 0)
    and (nullif(f->>'event','') is null or e.action = f->>'event')
    and (nullif(f->>'result','') is null or e.result = f->>'result')
$$;

-- A story can be posted elsewhere only while it is live and has something everyone can read.
create function public.editorial_live_public(p_item uuid) returns jsonb
language sql stable set search_path = pg_catalog as $$
  select public.editorial_ready_document(r.document) from public.editorial_items i
    join public.editorial_revisions r on (r.item_id,r.revision) = (i.id,i.live_revision)
    where i.id = p_item and i.in_studio and btrim(coalesce(r.document#>>'{variants,public}','')) <> ''
$$;

-- Internal helper. Only editorial_command supplies the locked, server-resolved grants.
create function public.editorial_read(req jsonb, permissions jsonb) returns jsonb
language plpgsql set search_path = pg_catalog, public, pg_temp set timezone = 'UTC' as $$
declare
  op text := req->>'action';
  target uuid := (req->>'id')::uuid;
  requested int := (req->>'revision')::int;
  skip_rows int := 20 * (greatest(1,least(coalesce((req->>'page')::int,1),1000000))-1);
  f jsonb := coalesce(req->'filters','{}');
  item public.editorial_items;
  rows_json jsonb;
  events_json jsonb;
  counts jsonb;
  distribution jsonb;
  recent jsonb;
  submissions jsonb;
  waiting bigint;
  total bigint;
  failures bigint;
  live_count bigint;
begin
  if op = 'get' then
    select i.* into item from public.editorial_items i where i.in_studio and i.id = target and permissions ? i.property;
    if not found then return jsonb_build_object('code',404,'error','Content unavailable.'); end if;
    if requested is not null then
      select r.document into item.document from public.editorial_revisions r
        where r.item_id = target and r.revision = requested;
      if not found then return jsonb_build_object('code',404,'error','Revision unavailable.'); end if;
    end if;
    select jsonb_agg(jsonb_build_object(
      'revision',r.revision,'actor',r.actor,'createdAt',r.created_at,'reason',r.reason,
      'destinations',r.document->'destinations','audiences',public.editorial_audiences(r.document),
      'approvedBy',r.approved_by,'approvedAt',r.approved_at
    ) order by r.revision desc) into rows_json from (
      select * from public.editorial_revisions where item_id = target
      order by revision desc limit 20 offset skip_rows
    ) r;
    return jsonb_build_object('item',public.editorial_summary(item) || jsonb_build_object('document',item.document),
      'revisions',coalesce(rows_json,'[]'));
  end if;

  select jsonb_agg(jsonb_build_object(
    'id',e.item_id,'actor',e.actor,'action',e.action,'at',e.occurred_at,
    'result',e.result,'reason',e.reason,'revision',e.revision,'title',coalesce(e.title,'Untitled')
  ) order by e.seq desc) into events_json from (
    select * from public.editorial_events
    where (permissions ? property or (property is null and action in ('post','remove_post')))
      and (op <> 'failures' or result = 'failure')
      and (target is null or item_id = target)
      and (op = 'list' or public.editorial_event_matches(editorial_events,f))
    order by seq desc limit 20 offset (case when op = 'list' then 0 else skip_rows end)
  ) e;
  if op in ('history','failures') then
    select count(*) into total from public.editorial_events
      where (permissions ? property or (property is null and action in ('post','remove_post')))
      and (op <> 'failures' or result = 'failure')
        and (target is null or item_id = target) and public.editorial_event_matches(editorial_events,f);
    return jsonb_build_object('events',coalesce(events_json,'[]'),'total',total);
  end if;

  -- Materialize only matching IDs and sort keys. Never aggregate all bodies.
  with matching as materialized (
    select i.id, i.updated_at from public.editorial_items i
    where i.in_studio and permissions ? i.property
      and (nullif(f->>'q','') is null or strpos(lower(concat_ws(' ',i.document->>'title',i.slug,
        i.document->>'summary',i.document->>'author')),lower(f->>'q')) > 0)
      and (nullif(f->>'property','') is null or i.property = f->>'property')
      and (nullif(f->>'type','') is null or i.document->>'type' = f->>'type')
      and (nullif(f->>'status','') is null or i.status = f->>'status'
        or (f->>'status' = 'live' and i.live_revision is not null))
      and (nullif(f->>'origin','') is null or (f->>'origin' = 'creator') = (i.owner_member_id is not null))
      and (nullif(f->>'author','') is null or strpos(lower(i.document->>'author'),lower(f->>'author')) > 0)
      and (nullif(f->>'classification','') is null or i.document->'classifications' ? (f->>'classification'))
      and (nullif(f->>'destination','') is null or i.document->'destinations' ? (f->>'destination'))
      and (nullif(f->>'audience','') is null or f->>'audience' = any(public.editorial_audiences(i.document)))
      and (nullif(f->>'published','') is null or i.published_at::date = nullif(f->>'published','')::date)
      and (nullif(f->>'modified','') is null or i.updated_at::date = nullif(f->>'modified','')::date)
  ), page_rows as (
    select id from matching order by updated_at desc,id limit 20 offset skip_rows
  )
  select (select count(*) from matching),jsonb_agg(public.editorial_summary(i) order by i.updated_at desc,i.id)
    into total,rows_json from page_rows join public.editorial_items i using(id);

  select jsonb_object_agg(status,n) into counts from (
    select status,count(*) n from public.editorial_items where in_studio and permissions ? property group by status
  ) c;
  select count(*) into failures from public.editorial_events where permissions ? property and result = 'failure';
  select jsonb_object_agg(property,n),coalesce(sum(n),0) into distribution,live_count from (
    select property,count(*) n from public.editorial_items
      where in_studio and permissions ? property and live_revision is not null group by property
  ) d;
  -- Show the active title even if an editor is already preparing its replacement.
  select jsonb_agg(public.editorial_summary(i) || jsonb_build_object(
    'title',r.document->>'title','type',r.document->>'type','author',r.document->>'author'
  ) order by i.published_at desc,i.id) into recent from public.editorial_items i
    join public.editorial_revisions r on (r.item_id,r.revision) = (i.id,i.live_revision)
    where i.id in (select id from public.editorial_items
      where in_studio and live_revision is not null and permissions ? property order by published_at desc,id limit 5);
  -- Longest wait first. A submission waits until the studio moves it out of draft.
  select count(*) into waiting from public.editorial_items
    where in_studio and owner_member_id is not null and status = 'draft' and permissions ? property;
  select jsonb_agg(public.editorial_summary(i) order by i.submitted_at,i.id) into submissions
    from public.editorial_items i where i.id in (select id from public.editorial_items
      where in_studio and owner_member_id is not null and status = 'draft' and permissions ? property
      order by submitted_at,id limit 5);
  return jsonb_build_object(
    'submissions',coalesce(submissions,'[]'),
    'items',coalesce(rows_json,'[]'),'total',total,'grants',permissions,
    'counts',coalesce(counts,'{}') || jsonb_build_object('live',live_count,'failures',failures,'creator',waiting,'assets',public.editorial_assets_waiting(permissions),
      'posts',(select count(*) from public.editorial_posts p where p.removed_at is null and p.item_id is not null
        and permissions ? p.property and public.editorial_live_public(p.item_id) is null)),
    'distribution',coalesce(distribution,'{}'),'recent',coalesce(recent,'[]'),'events',coalesce(events_json,'[]')
  );
end $$;

create function public.editorial_command(p_actor uuid,p_session uuid,p_request jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp set timezone = 'UTC' as $$
declare
  op text := p_request->>'action';
  reason text := btrim(p_request->>'reason');
  requested int;
  request_key uuid;
  request_hash bytea;
  previous public.editorial_events;
  target uuid;
  item public.editorial_items;
  doc jsonb;
  scope text;
  permissions jsonb;
  required text;
  expires timestamptz;
  occurred timestamptz;
  event_revision int;
  failure text;
  status_code int := 200;
  new_item boolean;
begin
  -- Share locks prevent revocation races with a command in progress.
  select s.expires_at into expires from public.operator_access_sessions s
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
  if op in ('list','get','history','failures') then
    if permissions = '{}' then return jsonb_build_object('error','Editorial access required.','code',403); end if;
    return public.editorial_read(p_request,permissions);
  end if;
  required := case op
    when 'save' then 'author' when 'revise' then 'author' when 'restore' then 'author'
    when 'submit' then 'review' when 'return' then 'review' when 'decline' then 'review' when 'approve' then 'approve' when 'commit' then 'approve'
    when 'publish' then 'publish' when 'unpublish' then 'publish' when 'archive' then 'publish'
  end;
  if required is null then return jsonb_build_object('error','Unknown command.','code',400); end if;

  -- Serialize retries/rate checks per actor, then serialize editors per item.
  perform pg_advisory_xact_lock(hashtextextended(p_actor::text, 4231));
  target := (p_request->>'id')::uuid;
  request_key := (p_request->>'requestId')::uuid;
  requested := (p_request->>'revision')::int;
  if target is null or request_key is null then
    return jsonb_build_object('error','Content and request IDs are required.','code',400);
  end if;
  request_hash := sha256(convert_to(p_request::text,'UTF8'));
  select * into item from public.editorial_items where id = target and in_studio for update;
  new_item := not found;
  if new_item and (op <> 'save' or exists (select from public.editorial_items where id = target)) then
    return jsonb_build_object('code',404,'error','Content unavailable.');
  end if;
  scope := case when new_item then p_request->'document'->>'property' else item.property end;
  select * into previous from public.editorial_events where actor = p_actor and request_id = request_key;
  if found then
    if previous.fingerprint is distinct from request_hash then
      return jsonb_build_object('error','Request ID was already used.','code',409);
    end if;
    if expires <= clock_timestamp() or not coalesce(permissions ? scope,false) then
      return jsonb_build_object('error','Editorial access required.','code',403);
    end if;
    if previous.result = 'failure' then return jsonb_build_object('error',previous.reason,'code',previous.code); end if;
    return jsonb_build_object('item',public.editorial_summary(item) || jsonb_build_object('document',item.document));
  end if;

  -- Roll back a rejected operation before appending its failure event. The server
  -- supplies only sanitized validation messages, never private document bodies.
  begin
    if (select count(*) from public.editorial_events where actor = p_actor and session_id is not null
        and occurred_at >= clock_timestamp() - interval '1 minute') >= 60 then
      raise sqlstate 'P0429' using message = 'Too many changes. Wait a minute before trying again.';
    end if;
    if not coalesce(permissions->scope ? required,false) then
      raise sqlstate 'P0403' using message = 'Editorial permission denied.';
    end if;
    -- A reply is read by the creator, so it can be longer than an internal reason.
    if op in ('return','decline') and coalesce(char_length(reason),0) not between 5 and 1000 then
      raise sqlstate 'P0422' using message = 'Write a note to the creator between 5 and 1000 characters.';
    elsif op not in ('return','decline') and coalesce(char_length(reason),0) not between 5 and 300 then
      raise sqlstate 'P0422' using message = 'Provide a reason between 5 and 300 characters.';
    end if;
    if (p_request->>'version')::int is distinct from coalesce(item.version,0) then
      raise sqlstate 'P0409' using message = 'Content changed. Reopen it before trying again.';
    end if;
    if op in ('publish','unpublish','archive','restore','return','decline') and p_request->'confirmed' is distinct from 'true'::jsonb then
      raise sqlstate 'P0422' using message = 'Explicit confirmation is required.';
    end if;
    if nullif(p_request->>'validationError','') is not null then
      raise sqlstate 'P0422' using message = left(p_request->>'validationError',500);
    end if;
    if op <> 'save' and p_request ? 'document' then
      raise sqlstate 'P0422' using message = 'Only saving a draft may change its contents.';
    end if;
    doc := item.document;
    if op in ('approve','commit','publish') and public.editorial_ready_document(doc) is distinct from doc then
      raise sqlstate 'P0422' using message = 'Approve and clear every creator asset in this story first.';
    end if;
    if op = 'save' then
      doc := p_request->'document';
      if doc->>'property' is distinct from scope or jsonb_typeof(doc->'variants') is distinct from 'object'
        or jsonb_typeof(doc->'media') is distinct from 'array'
        or jsonb_typeof(doc->'destinations') is distinct from 'array'
        or jsonb_typeof(doc->'classifications') is distinct from 'array' then
        raise sqlstate 'P0422' using message = 'Invalid document or property.';
      end if;
      if item.revision > 0 and item.slug is distinct from doc->>'slug' then
        raise sqlstate 'P0422' using message = 'The canonical slug is locked after the first commit.';
      end if;
    elsif op = 'restore' then
      if requested is not null then
        select r.document into doc from public.editorial_revisions r
          where r.item_id = target and r.revision = requested;
        if not found then raise sqlstate 'P0404' using message = 'Revision unavailable.'; end if;
        event_revision := requested;
      elsif item.status <> 'archived' then
        raise sqlstate 'P0422' using message = 'Choose a revision to restore.';
      end if;
    end if;
    if coalesce(item.document->'media','[]') is distinct from doc->'media' and not (permissions->scope ? 'media') then
      raise sqlstate 'P0403' using message = 'Changing media requires media permission.';
    end if;
    if op in ('submit','approve','commit','publish') and not coalesce((
      doc->>'rights' = 'owned' and doc->>'disclosure' = 'cleared'
      and btrim(doc->>'provenance') <> '' and btrim(doc->>'summary') <> ''
      and btrim(doc->>'title') <> '' and btrim(doc->>'author') <> ''
      and doc->>'slug' ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
      and jsonb_array_length(doc->'destinations') > 0 and jsonb_array_length(doc->'classifications') > 0
      and cardinality(public.editorial_audiences(doc)) > 0
      and public.editorial_audiences(doc) <@ array['public','member','insider','creator']
    ),false) then
      raise sqlstate 'P0422' using message = 'Resolve content, placement, rights and disclosure requirements.';
    end if;

    occurred := clock_timestamp();
    if expires <= occurred then raise sqlstate 'P0403' using message = 'Operator session expired.'; end if;
    if new_item then
      insert into public.editorial_items (id,document,version,status,updated_at)
        values(target,doc,1,'draft',occurred) returning * into item;
    else
      case
        when (op = 'save' and item.status = 'draft')
          or (op = 'revise' and item.status not in ('draft','archived'))
          or op = 'restore' then
          item.status := 'draft';
          item.approved_by := null;
          item.approved_at := null;
          item.studio_decision := null;
          item.studio_note := null;
          item.decided_at := null;
        when op = 'submit' and item.status = 'draft' then
          item.status := 'review';
        when op = 'approve' and item.status = 'review' then
          item.status := 'approved';
          item.approved_by := p_actor;
          item.approved_at := occurred;
        when op = 'commit' and item.status = 'approved' then
          item.status := 'committed';
          item.revision := item.revision + 1;
          event_revision := item.revision;
          insert into public.editorial_revisions(item_id,revision,document,actor,reason,approved_by,approved_at,created_at)
            values (target,item.revision,doc,p_actor,reason,item.approved_by,item.approved_at,occurred);
        when op = 'publish' and item.status in ('committed','unpublished') and requested = item.revision then
          if not exists (select 1 from public.editorial_revisions r where r.item_id = target
            and r.revision = requested and r.document = doc and r.approved_by = item.approved_by) then
            raise sqlstate 'P0409' using message = 'Approved revision no longer matches.';
          end if;
          item.status := 'published';
          item.live_revision := requested;
          item.published_at := occurred;
          event_revision := requested;
        when op = 'unpublish' and item.live_revision is not null then
          event_revision := item.live_revision;
          item.live_revision := null;
          item.published_at := null;
          if item.status = 'published' then item.status := 'unpublished'; end if;
        -- Before the first commit only. The creator gets back exactly what they sent.
        when op = 'return' and item.owner_member_id is not null and item.revision = 0
          and item.status in ('draft','review','approved') then
          doc := item.submitted_document;
          item.status := 'draft';
          item.approved_by := null;
          item.approved_at := null;
          item.submitted_at := null;
          item.submitted_title := null;
          item.submitted_version := null;
          item.submitted_document := null;
          item.studio_decision := 'changes';
          item.studio_note := reason;
          item.decided_at := occurred;
        when op = 'decline' and item.owner_member_id is not null
          and item.live_revision is null and item.status <> 'archived' then
          item.status := 'archived';
          item.studio_decision := 'declined';
          item.studio_note := reason;
          item.decided_at := occurred;
        when op = 'archive' and item.live_revision is null and item.status <> 'archived' then
          item.status := 'archived';
        else
          raise sqlstate 'P0409' using message = 'Action unavailable for this state or revision.';
      end case;
      update public.editorial_items set document = doc,version = item.version + 1,status = item.status,
        approved_at = item.approved_at,approved_by = item.approved_by,revision = item.revision,
        live_revision = item.live_revision,published_at = item.published_at,updated_at = occurred,
        submitted_at = item.submitted_at,submitted_title = item.submitted_title,
        submitted_version = item.submitted_version,submitted_document = item.submitted_document,
        studio_decision = item.studio_decision,studio_note = item.studio_note,decided_at = item.decided_at
        where id = target returning * into item;
    end if;
  exception
    when sqlstate 'P0403' or sqlstate 'P0404' or sqlstate 'P0409' or sqlstate 'P0422' or sqlstate 'P0429' then
      status_code := right(sqlstate,3)::int;
      failure := sqlerrm;
    when unique_violation then
      status_code := 409;
      failure := 'This slug or content ID is already in use.';
    when check_violation or data_exception then
      status_code := 422;
      failure := 'Invalid editorial content.';
  end;

  insert into public.editorial_events(actor,session_id,item_id,property,title,action,result,reason,
    revision,request_id,fingerprint,code)
  values(p_actor,p_session,target,scope,case when permissions ? scope then coalesce(item.document->>'title',
    doc->>'title') end,op,case when failure is null then 'success' else 'failure' end,
    coalesce(failure,reason),event_revision,request_key,request_hash,status_code);
  if failure is not null then return jsonb_build_object('error',failure,'code',status_code); end if;
  return jsonb_build_object('item',public.editorial_summary(item) || jsonb_build_object('document',item.document));
exception when data_exception then
  return jsonb_build_object('error','Invalid command parameters.','code',400);
end $$;

-- Records posts made by hand. It never contacts another site. The BFF supplies release titles and
-- properties from the site's own release list, and a normalized post address.
create function public.editorial_social(p_actor uuid,p_session uuid,p_request jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp set timezone = 'UTC' as $$
declare
  op text := p_request->>'action';
  key uuid := (p_request->>'requestId')::uuid;
  target uuid := (p_request->>'id')::uuid;
  permissions jsonb;
  doc jsonb;
  post public.editorial_posts;
  items_json jsonb;
  posts_json jsonb;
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

  if op in ('export','unexport') then
    -- The server writes the public file only after this check and record.
    if key is null then return jsonb_build_object('error','A request ID is required.','code',400); end if;
    select id,property,live_revision into post.item_id,post.property,post.revision
      from public.editorial_items where in_studio and permissions ? property
        and case op when 'export' then id = target else slug = p_request->>'slug' end for share;
    target := post.item_id;
    if not found then return jsonb_build_object('error','Content unavailable.','code',404); end if;
    if not coalesce(permissions->post.property ? 'publish',false) then
      return jsonb_build_object('error','Editorial permission denied.','code',403);
    end if;
    doc := public.editorial_live_public(target);
    if op = 'export' and doc is null then
      return jsonb_build_object('error','Only a published story with a Public section can go to the live site.','code',409);
    end if;
    begin
      insert into public.editorial_events(actor,session_id,item_id,property,title,action,result,reason,revision,request_id,code)
        select p_actor,p_session,target,post.property,coalesce(doc,document)->>'title',op,'success',
          case op when 'export' then 'Added to the next site release' else 'Removed from the next site release' end,
          post.revision,key,200 from public.editorial_items where id = target;
    exception when unique_violation then
      return jsonb_build_object('error','Request ID was already used.','code',409);
    end;
    return (select jsonb_build_object('slug',slug,'document',doc,'revision',live_revision,'publishedAt',published_at)
      from public.editorial_items where id = target);
  end if;

  if op in ('post','remove_post') then
    perform pg_advisory_xact_lock(hashtextextended(p_actor::text, 4231));
    if key is null then return jsonb_build_object('error','A request ID is required.','code',400); end if;
    if (select count(*) from public.editorial_events where actor = p_actor and session_id is not null
        and occurred_at >= clock_timestamp() - interval '1 minute') >= 60 then
      return jsonb_build_object('error','Too many changes. Wait a minute before trying again.','code',429);
    end if;
    if op = 'post' then
      select * into post from public.editorial_posts where id = key;
      if found then
        if post.posted_by <> p_actor or post.url is distinct from p_request->>'url' then
          return jsonb_build_object('error','Request ID was already used.','code',409);
        end if;
      else
        post.id := key;
        post.channel := p_request->>'channel';
        post.url := p_request->>'url';
        post.posted_by := p_actor;
        post.posted_at := clock_timestamp();
        if target is not null then
          -- Lock the item so it cannot be unpublished while the post is recorded.
          select id,property,live_revision into post.item_id,post.property,post.revision
            from public.editorial_items where id = target and in_studio and permissions ? property for update;
          if not found then return jsonb_build_object('error','Content unavailable.','code',404); end if;
          doc := public.editorial_live_public(target);
          post.title := doc->>'title';
        else
          post.release_slug := p_request->>'release';
          post.property := p_request->>'property';
          post.title := p_request->>'title';
        end if;
        -- A release outside every property needs publish access to at least one.
        if not (case when post.property is not null then coalesce(permissions->post.property ? 'publish',false)
          else exists (select 1 from jsonb_each(permissions) g where g.value ? 'publish') end) then
          return jsonb_build_object('error','Editorial permission denied.','code',403);
        end if;
        if target is not null and doc is null then
          return jsonb_build_object('error','Only a published story with a Public section can be posted.','code',409);
        end if;
        begin
          insert into public.editorial_posts select post.*;
        exception
          when unique_violation then return jsonb_build_object('error','That post link is already saved.','code',409);
          when check_violation or not_null_violation then
            return jsonb_build_object('error','Check the post link and try again.','code',422);
        end;
        insert into public.editorial_events(actor,session_id,item_id,property,title,action,result,reason,revision,request_id,code)
          values (p_actor,p_session,post.item_id,post.property,post.title,'post','success',
            'Posted to ' || case post.channel when 'x' then 'X' else 'Facebook' end || ': ' || post.url,post.revision,key,200);
      end if;
    else
      select * into post from public.editorial_posts where id = target for update;
      if not found or (post.property is not null and not permissions ? post.property) then
        return jsonb_build_object('error','Post unavailable.','code',404);
      end if;
      if not (case when post.property is not null then permissions->post.property ? 'publish'
        else exists (select 1 from jsonb_each(permissions) g where g.value ? 'publish') end) then
        return jsonb_build_object('error','Editorial permission denied.','code',403);
      end if;
      if post.removed_at is null then
        update public.editorial_posts set removed_at = clock_timestamp(),removed_by = p_actor where id = target;
        insert into public.editorial_events(actor,session_id,item_id,property,title,action,result,reason,revision,request_id,code)
          values (p_actor,p_session,post.item_id,post.property,post.title,'remove_post','success',
            'Marked as removed from ' || case post.channel when 'x' then 'X' else 'Facebook' end || ': ' || post.url,
            post.revision,key,200);
      end if;
    end if;
  elsif op <> 'list' then
    return jsonb_build_object('error','Unknown command.','code',400);
  end if;

  -- Public copy only. Protected sections and studio fields never leave the database here.
  select jsonb_agg(jsonb_build_object('id',i.id,'slug',i.slug,'property',i.property,'revision',i.live_revision,
      'title',d->>'title','summary',d->>'summary','publicText',d#>>'{variants,public}',
      'media',(select coalesce(jsonb_agg(m->>'id'),'[]') from jsonb_array_elements(d->'media') m
        where m->>'audience' = 'public')) order by i.published_at desc,i.id)
    into items_json from (select * from public.editorial_items where in_studio and live_revision is not null
      and permissions ? property order by published_at desc,id limit 50) i
    cross join lateral (select public.editorial_live_public(i.id) d) live where d is not null;
  -- Active posts first, so one that needs removing is never cut off by old records.
  select jsonb_agg(jsonb_build_object('id',p.id,'itemId',p.item_id,'release',p.release_slug,'title',p.title,
      'channel',p.channel,'url',p.url,'revision',p.revision,'postedAt',p.posted_at,'removedAt',p.removed_at,
      'live',case when p.item_id is not null then public.editorial_live_public(p.item_id) is not null end)
      order by p.removed_at is not null,p.posted_at desc,p.id)
    into posts_json from (select * from public.editorial_posts where property is null or permissions ? property
      order by removed_at is not null,posted_at desc,id limit 200) p;
  return jsonb_build_object('items',coalesce(items_json,'[]'),'posts',coalesce(posts_json,'[]'));
exception when data_exception then
  return jsonb_build_object('error','Invalid command parameters.','code',400);
end $$;

-- The member BFF passes the verified account ID. Creator grants apply only
-- to this principal's own drafts, never to the operator command path.
create function public.editorial_creator_command(p_actor uuid,p_request jsonb) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp set timezone = 'UTC' as $$
declare
  op text := p_request->>'action';
  member_key uuid;
  required text[] := array['creator.studio.access'];
  granted text[];
  target uuid;
  expected int;
  skip_rows int;
  item public.editorial_items;
  doc jsonb;
  result_rows jsonb;
  submitted boolean := false;
  failure text;
  status_code int := 200;
begin
  if op is null or op not in ('list','get','save','submit') then
    return jsonb_build_object('code',403,'error','Creator command unavailable.');
  end if;
  if op = 'submit' then required := array_append(required,'creator.review.submit'); end if;
  if op in ('save','submit') then
    perform pg_advisory_xact_lock(hashtextextended(p_actor::text,4232));
  end if;
  select id into member_key from public.member_profiles where account_id = p_actor for share;
  select array_agg(resource) into granted from (
    select resource,effective_at,expires_at from public.entitlement_grants
    where member_id = member_key and resource = any(required) and action = 'read'
      and revoked_at is null for share
  ) g where effective_at <= clock_timestamp() and (expires_at is null or expires_at > clock_timestamp());
  if not coalesce(granted @> required,false) then
    return jsonb_build_object('code',403,'error','Creator permission required.');
  end if;

  if op = 'list' then
    skip_rows := 20 * (greatest(1,least(coalesce((p_request->>'page')::int,1),1000000))-1);
    -- Submitted rows are receipts. Expose the studio's decision and note, and the public address
    -- once live. Never use the operator's version, dates, title, state, or editorial body.
    with mine as materialized (
      select i.id,coalesce(i.submitted_title,i.document->>'title') as title,
        coalesce(i.submitted_version,i.version) as version,coalesce(i.submitted_at,i.updated_at) as at,
        public.editorial_creator_status(i) as status,i.studio_note as note,i.decided_at as decided,
        case when i.live_revision is not null then i.slug end as slug
      from public.editorial_items i where i.owner_member_id = member_key
    ), matching as (
      select * from mine where case p_request->>'status'
          when 'reviews' then status <> 'draft'
          when 'open' then status in ('draft','changes')
          else coalesce(nullif(p_request->>'status',''),status) = status end
        and (nullif(p_request->>'q','') is null or strpos(lower(title),lower(p_request->>'q')) > 0)
    )
    select jsonb_build_object(
      'items',coalesce((select jsonb_agg(jsonb_build_object('id',id,'title',title,'version',version,'updatedAt',at,
          'status',status,'note',note,'decidedAt',decided,'slug',slug) order by at desc,id)
        from (select * from matching order by at desc,id limit 20 offset skip_rows) page),'[]'),
      'total',(select count(*) from matching),
      'counts',coalesce((select jsonb_object_agg(status,n) from (select status,count(*) n from mine group by status) c),'{}')
    ) into result_rows;
    return result_rows;
  end if;
  target := (p_request->>'id')::uuid;
  if target is null then return jsonb_build_object('code',400,'error','Content ID required.'); end if;
  if op = 'get' then
    select * into item from public.editorial_items
      where id = target and owner_member_id = member_key and not in_studio;
    if not found then return jsonb_build_object('code',404,'error','Draft unavailable.'); end if;
    return jsonb_build_object('item',public.editorial_summary(item)
      || jsonb_build_object('document',item.document,'note',item.studio_note));
  end if;

  if (select count(*) from public.editorial_events where actor = p_actor and session_id is null
      and occurred_at >= clock_timestamp() - interval '1 minute') >= 60 then
    return jsonb_build_object('code',429,'error','Wait a minute before trying again.');
  end if;
  expected := (p_request->>'version')::int;
  begin
    if op = 'save' and expected = 0 then
      if (select count(*) from public.editorial_items where owner_member_id = member_key and not in_studio) >= 100 then
        raise sqlstate 'P0429' using message = 'Private draft limit reached.';
      end if;
    else
      select * into item from public.editorial_items
        where id = target and owner_member_id = member_key and not in_studio for update;
      if not found then raise sqlstate 'P0404' using message = 'Draft unavailable.'; end if;
      if expected is distinct from item.version then
        raise sqlstate 'P0409' using message = 'Draft changed. Reopen it before trying again.';
      end if;
    end if;
    doc := case when op = 'save' then p_request->'document' else item.document end;
    if not coalesce((
      doc->>'property' = 'singularis' and doc->>'canon' = 'WORKING'
      and doc->>'rights' = 'pending' and doc->>'disclosure' = 'pending'
      and doc->'featured' = 'false'::jsonb and public.editorial_creator_media_ok(member_key,doc)
      and btrim(doc->>'title') <> '' and doc->>'slug' ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
      and jsonb_typeof(doc->'variants') = 'object' and jsonb_typeof(doc->'destinations') = 'array'
      and jsonb_typeof(doc->'classifications') = 'array'
    ),false) then raise sqlstate 'P0422' using message = 'Invalid creator draft.'; end if;

    if op = 'submit' then
      if p_request ? 'document' or not coalesce((
        btrim(doc->>'summary') <> '' and btrim(doc->>'author') <> ''
        and jsonb_array_length(doc->'destinations') > 0 and jsonb_array_length(doc->'classifications') > 0
        and cardinality(public.editorial_audiences(doc)) > 0
      ),false) then raise sqlstate 'P0422' using message = 'Resolve draft requirements before submitting.'; end if;
      failure := public.editorial_submit_media(member_key,p_actor,doc);
      if failure is not null then raise sqlstate 'P0422' using message = failure; end if;
      update public.editorial_items set submitted_at = statement_timestamp(),submitted_title = doc->>'title',submitted_document = doc,
        studio_decision = null,studio_note = null,decided_at = null,submitted_version = version + 1,version = version + 1,updated_at = statement_timestamp()
        where id = target;
      submitted := true;
    elsif expected = 0 then
      insert into public.editorial_items(id,owner_member_id,document,version,status,updated_at)
        values(target,member_key,doc,1,'draft',statement_timestamp()) returning * into item;
    else
      update public.editorial_items set document = doc,version = version + 1,updated_at = statement_timestamp()
        where id = target returning * into item;
    end if;
  exception
    when sqlstate 'P0404' or sqlstate 'P0409' or sqlstate 'P0422' or sqlstate 'P0429' then
      status_code := right(sqlstate,3)::int;
      failure := sqlerrm;
    when unique_violation then
      status_code := 409;
      failure := 'This slug or content ID is already in use.';
    when check_violation or data_exception then
      status_code := 422;
      failure := 'Invalid creator content.';
  end;
  -- Private activity has no operator property and cannot enter studio history.
  insert into public.editorial_events(actor,item_id,property,title,action,result,reason,code)
    values(p_actor,target,case when submitted then doc->>'property' end,case when submitted then doc->>'title' end,
      'creator_' || op,case when failure is null then 'success' else 'failure' end,
      coalesce(failure,case when submitted then 'Creator submitted for studio review' else 'Private draft saved' end),
      status_code);
  if failure is not null then return jsonb_build_object('error',failure,'code',status_code); end if;
  if submitted then return jsonb_build_object('submitted',true); end if;
  return jsonb_build_object('item',public.editorial_summary(item) || jsonb_build_object('document',item.document));
exception when data_exception then
  return jsonb_build_object('error','Invalid creator command parameters.','code',400);
end $$;

-- Internal projection only. Never pass these full snapshots to a browser.
create function public.editorial_delivery(p_destination text,p_slug text) returns jsonb
language sql stable security definer set search_path = pg_catalog, public, pg_temp set timezone = 'UTC' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'document',public.editorial_ready_document(document),
    'revision',revision,'publishedAt',published_at) order by published_at desc,id),'[]')
  from (
    select i.id,r.document,r.revision,i.published_at
    from public.editorial_items i join public.editorial_revisions r
      on (r.item_id,r.revision) = (i.id,i.live_revision)
    where i.in_studio and ((nullif(p_destination,'') is null and i.slug = nullif(p_slug,''))
      or (nullif(p_slug,'') is null and r.document->'destinations' ? nullif(p_destination,'')))
    order by i.published_at desc,i.id limit 20
  ) snapshots
$$;

revoke all on function public.editorial_read(jsonb,jsonb), public.editorial_summary(public.editorial_items),
  public.editorial_creator_status(public.editorial_items),
  public.editorial_event_matches(public.editorial_events,jsonb),
  public.editorial_creator_media_ok(uuid,jsonb), public.editorial_submit_media(uuid,uuid,jsonb),
  public.editorial_ready_document(jsonb), public.editorial_assets_waiting(jsonb),
  public.editorial_live_public(uuid), public.editorial_social(uuid,uuid,jsonb),
  public.editorial_audiences(jsonb), public.editorial_immutable(), public.editorial_command(uuid,uuid,jsonb),
  public.editorial_creator_command(uuid,jsonb), public.editorial_delivery(text,text)
  from public, anon, authenticated, service_role;
grant execute on function public.editorial_command(uuid,uuid,jsonb), public.editorial_creator_command(uuid,jsonb),
  public.editorial_delivery(text,text), public.editorial_social(uuid,uuid,jsonb) to service_role;
