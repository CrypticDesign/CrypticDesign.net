\set ON_ERROR_STOP on
-- Run only in the isolated database after the operator and editorial migrations.
begin;

do $$
declare
  actor uuid := gen_random_uuid();
  session_key uuid := gen_random_uuid();
  content uuid := gen_random_uuid();
  op text;
  request jsonb;
  response jsonb;
  n int := 0;
  doc jsonb := jsonb_build_object(
    'property','singularis','slug',content::text,'author','Test editor','title','Local diary',
    'summary','Development notes','type','diary','rights','owned','disclosure','cleared',
    'provenance','Internal test only','classifications',array['Production'],
    'destinations',array['test.arcade','test.community'],'media','[]'::jsonb,
    'variants',jsonb_build_object('member','Member copy'));
begin
  if has_function_privilege('anon','public.editorial_delivery(text,text)','execute')
    or has_function_privilege('authenticated','public.editorial_command(uuid,uuid,jsonb)','execute')
    or has_function_privilege('service_role','public.editorial_read(jsonb,jsonb)','execute')
    or has_table_privilege('service_role','public.editorial_grants','insert')
    or has_table_privilege('anon','public.editorial_revisions','select')
    or has_table_privilege('authenticated','public.editorial_items','select')
    or not has_function_privilege('service_role','public.editorial_command(uuid,uuid,jsonb)','execute')
  then raise exception 'Unexpected editorial privileges'; end if;

  insert into auth.users(id) values (actor);
  insert into public.operator_principals(account_id,status,capabilities,added_by)
    values (actor,'active',array['account:inspect'],actor);
  perform public.create_operator_access_session(session_key,repeat('8',64),actor,repeat('9',64),
    statement_timestamp(),statement_timestamp(),statement_timestamp()+interval '10 minutes','account:inspect');
  assert public.editorial_command(actor,session_key,'{"action":"list"}')->>'code' = '403';
  insert into public.editorial_grants values (actor,'singularis',array['read','author','review','approve','publish']);
  request := jsonb_build_object('id',content,'requestId',gen_random_uuid(),'action','save',
    'document',doc,'version',0,'reason','Save test draft');
  response := public.editorial_command(actor,session_key,request);
  assert response#>>'{item,version}' = '1', response::text;
  assert public.editorial_command(actor,session_key,request) = response, 'Retry was not idempotent';
  assert public.editorial_command(actor,session_key,request || jsonb_build_object('requestId',gen_random_uuid()))
    ->>'code' = '409', 'Stale draft was accepted';
  assert public.editorial_command(actor,session_key,request ||
    jsonb_build_object('requestId',gen_random_uuid(),'id',gen_random_uuid()))->>'code' = '409',
    'Duplicate slug was accepted';
  assert public.editorial_command(actor,session_key,jsonb_set(request,'{document,media}','[{}]') ||
    jsonb_build_object('requestId',gen_random_uuid(),'version',1))->>'code' = '403',
    'Media was changed without permission';
  assert public.editorial_command(actor,session_key,request - 'document' ||
    jsonb_build_object('requestId',gen_random_uuid(),'action','publish','confirmed',true,'version',1))
    ->>'code' = '409', 'Draft was published';
  assert public.editorial_delivery(null,content::text) = '[]';

  n := 1;
  foreach op in array array['submit','approve','commit','publish','revise','save','submit','approve',
      'commit','publish','unpublish','archive','restore'] loop
    request := jsonb_build_object('id',content,'requestId',gen_random_uuid(),'action',op,
      'version',n,'reason','Run local test','confirmed',true);
    if op = 'save' then
      request := request || jsonb_build_object('document',doc ||
        jsonb_build_object('title','Revised','destinations',array['test.arcade']));
    elsif op = 'publish' then
      request := request || jsonb_build_object('revision',case when n=4 then 1 else 2 end);
      assert public.editorial_command(actor,session_key,(request - 'confirmed') ||
        jsonb_build_object('requestId',gen_random_uuid()))->>'code' = '422', 'Implicit publication';
    elsif op = 'restore' then
      request := request || jsonb_build_object('revision',1);
    end if;
    response := public.editorial_command(actor,session_key,request);
    n := n+1;
    assert response#>>'{item,version}' = n::text, response::text;
    if n between 5 and 10 then
      assert public.editorial_delivery('test.community',null)#>>'{0,document,title}' = 'Local diary';
      assert public.editorial_delivery('test.arcade',null)#>>'{0,revision}' = '1';
    elsif n = 11 then
      assert public.editorial_delivery('test.community',null) = '[]';
      assert public.editorial_delivery('test.arcade',null)#>>'{0,revision}' = '2';
    else
      assert public.editorial_delivery(null,content::text) = '[]';
    end if;
  end loop;
  assert response#>>'{item,document,title}' = 'Local diary' and response#>>'{item,status}' = 'draft';
  assert public.editorial_command(actor,session_key,jsonb_build_object('action','get','id',content,'revision',2))
    #>>'{item,document,title}' = 'Revised';
  assert public.editorial_command(actor,session_key,jsonb_build_object('action','list','filters',
    jsonb_build_object('q',content,'status','draft','audience','member','destination','test.arcade')))
    ->>'total' = '1';
  -- This story has no Public section, so it can never be posted elsewhere.
  assert public.editorial_social(actor,session_key,'{"action":"list"}')->'items' = '[]';
  -- The slug collision belongs to a different item. The original's history
  -- contains stale save, media denial, draft publish and two missing confirmations.
  response := public.editorial_command(actor,session_key,jsonb_build_object('action','failures','id',content));
  assert response->>'total' = '5', response::text;
  begin
    update public.editorial_revisions set document = '{}' where item_id = content;
    raise exception 'Revisions were writable';
  exception when raise_exception then
    if sqlerrm <> 'Editorial revisions and events are immutable' then raise; end if;
  end;
  begin
    delete from public.editorial_events where item_id = content;
    raise exception 'Events were deletable';
  exception when raise_exception then
    if sqlerrm <> 'Editorial revisions and events are immutable' then raise; end if;
  end;
  perform public.revoke_operator_access_session(session_key,actor,clock_timestamp());
  assert public.editorial_command(actor,session_key,'{"action":"list"}')->>'code' = '403';
end $$;

-- A creator's story: submit, studio edits, return with a note, resubmit, decline and publish.
do $$
declare
  actor uuid := gen_random_uuid();
  session_key uuid := gen_random_uuid();
  account uuid := gen_random_uuid();
  member uuid := gen_random_uuid();
  content uuid := gen_random_uuid();
  note text := E'Tell us more about the shield.\nThen send it again.';
  doc jsonb;
  response jsonb;
  row_json jsonb;
begin
  doc := jsonb_build_object('property','singularis','canon','WORKING','featured',false,'slug',content::text,'author','Pilot','title','My story',
    'summary','Notes','type','diary','rights','pending','disclosure','pending','provenance','Mine',
    'classifications',array['Production'],'destinations',array['community'],'media','[]'::jsonb,
    'variants',jsonb_build_object('public','Public copy'));
  insert into auth.users(id) values (actor),(account);
  insert into public.member_profiles(id,account_id,display_name) values (member,account,'Pilot');
  insert into public.entitlement_grants(member_id,resource,action,source,source_id,effective_at)
    select member,r,'read','administration'::public.entitlement_source,r,now() - interval '1 minute'
    from unnest(array['creator.studio.access','creator.review.submit']) r;
  insert into public.operator_principals(account_id,status,capabilities,added_by)
    values (actor,'active',array['account:inspect'],actor);
  perform public.create_operator_access_session(session_key,repeat('6',64),actor,repeat('7',64),
    statement_timestamp(),statement_timestamp(),statement_timestamp()+interval '10 minutes','account:inspect');
  insert into public.editorial_grants values (actor,'singularis',array['read','author','review','approve','publish']);

  response := public.editorial_creator_command(account,jsonb_build_object('action','save','id',content,'version',0,'document',doc));
  assert response#>>'{item,version}' = '1', response::text;
  assert public.editorial_command(actor,session_key,jsonb_build_object('action','return','id',content,'version',1,
    'requestId',gen_random_uuid(),'reason',note,'confirmed',true))->>'code' = '404', 'Private draft was reachable';
  response := public.editorial_creator_command(account,jsonb_build_object('action','submit','id',content,'version',1));
  assert response->>'error' is null, response::text;
  response := public.editorial_command(actor,session_key,'{"action":"list","filters":{"origin":"creator"}}');
  assert response->>'total' = '1' and response#>>'{counts,creator}' = '1'
    and response#>>'{submissions,0,fromCreator}' = 'true', response::text;
  response := public.editorial_command(actor,session_key,jsonb_build_object('action','save','id',content,'version',2,
    'requestId',gen_random_uuid(),'reason','Studio wording','document',doc || '{"title":"Studio title"}'));
  assert response#>>'{item,version}' = '3', response::text;
  assert public.editorial_command(actor,session_key,jsonb_build_object('action','return','id',content,'version',3,
    'requestId',gen_random_uuid(),'reason',note))->>'code' = '422', 'Unconfirmed return';
  response := public.editorial_command(actor,session_key,jsonb_build_object('action','return','id',content,'version',3,
    'requestId',gen_random_uuid(),'reason',note,'confirmed',true));
  assert response->>'error' is null, response::text;
  assert public.editorial_command(actor,session_key,jsonb_build_object('action','get','id',content))->>'code' = '404';
  row_json := public.editorial_creator_command(account,'{"action":"list","status":"changes"}')#>'{items,0}';
  assert row_json->>'status' = 'changes' and row_json->>'note' = note, row_json::text;
  response := public.editorial_creator_command(account,jsonb_build_object('action','get','id',content));
  assert response#>'{item,document}' = doc, 'Studio edits reached the creator';
  assert response#>>'{item,note}' = note;

  -- Resubmission clears the note. Declining keeps the story out of the studio's active work.
  response := public.editorial_creator_command(account,jsonb_build_object('action','submit','id',content,'version',4));
  assert response->>'error' is null, response::text;
  row_json := public.editorial_creator_command(account,'{"action":"list","status":"reviews"}')#>'{items,0}';
  assert row_json->>'status' = 'submitted' and row_json->>'note' is null, row_json::text;
  response := public.editorial_command(actor,session_key,jsonb_build_object('action','decline','id',content,'version',5,
    'requestId',gen_random_uuid(),'reason','This does not fit the season.','confirmed',true));
  assert response#>>'{item,status}' = 'archived', response::text;
  response := public.editorial_creator_command(account,'{"action":"list","q":"MY STORY"}');
  assert response#>>'{items,0,status}' = 'declined' and response#>>'{counts,declined}' = '1', response::text;
  response := public.editorial_command(actor,session_key,jsonb_build_object('action','restore','id',content,'version',6,
    'requestId',gen_random_uuid(),'reason','Reconsidered','confirmed',true));
  assert response#>>'{item,decision}' is null, response::text;
  assert public.editorial_creator_command(account,'{"action":"list"}')#>>'{items,0,status}' = 'submitted';
  assert public.editorial_command(actor,session_key,
    '{"action":"history","filters":{"event":"return","result":"success"}}')->>'total' = '1';
end $$;

-- Posts on other sites: only live stories with public copy, no protected text, no duplicates, removal.
do $$
declare
  actor uuid := gen_random_uuid();
  session_key uuid := gen_random_uuid();
  content uuid := gen_random_uuid();
  key uuid := gen_random_uuid();
  address text := 'https://x.com/cryptic/status/1234567890';
  op text;
  request jsonb;
  response jsonb;
  n int := 0;
begin
  insert into auth.users(id) values (actor);
  insert into public.operator_principals(account_id,status,capabilities,added_by)
    values (actor,'active',array['account:inspect'],actor);
  perform public.create_operator_access_session(session_key,repeat('4',64),actor,repeat('5',64),
    statement_timestamp(),statement_timestamp(),statement_timestamp()+interval '10 minutes','account:inspect');
  assert public.editorial_social(actor,session_key,'{"action":"list"}')->>'code' = '403';
  insert into public.editorial_grants values (actor,'singularis',array['read','author','review','approve','publish']);
  request := jsonb_build_object('action','post','id',content,'requestId',key,'channel','x','url',address);
  foreach op in array array['save','submit','approve','commit','publish'] loop
    if op = 'publish' then
      assert public.editorial_social(actor,session_key,request)->>'code' = '409', 'Unpublished story was postable';
    end if;
    response := public.editorial_command(actor,session_key,jsonb_build_object('id',content,'requestId',gen_random_uuid(),
      'action',op,'version',n,'reason','Posting test') || case op when 'publish' then '{"revision":1,"confirmed":true}'::jsonb
      when 'save' then jsonb_build_object('document',jsonb_build_object('property','singularis','slug',content::text,
        'author','Studio','title','Posted story','summary','Summary','type','diary','rights','owned','disclosure','cleared',
        'provenance','Private provenance','classifications',array['Production'],'destinations',array['community'],
        'media','[]'::jsonb,'variants',jsonb_build_object('public','Public copy','member','Member copy'))) else '{}' end);
    assert response->>'error' is null, response::text;
    n := n+1;
  end loop;
  response := public.editorial_social(actor,session_key,request);
  assert response#>>'{posts,0,live}' = 'true' and response#>>'{items,0,publicText}' = 'Public copy', response::text;
  assert response::text not like '%Member copy%' and response::text not like '%Private provenance%', 'Private copy leaked';
  assert jsonb_array_length(public.editorial_social(actor,session_key,request)->'posts') = 1, 'Retry saved twice';
  assert public.editorial_social(actor,session_key,request || jsonb_build_object('requestId',gen_random_uuid()))->>'code' = '409';
  assert public.editorial_social(actor,session_key,request || jsonb_build_object('requestId',gen_random_uuid(),
    'url','https://example.com/1'))->>'code' = '422';
  assert public.editorial_social(actor,session_key,jsonb_build_object('action','post','requestId',gen_random_uuid(),
    'channel','facebook','url','https://www.facebook.com/cryptic/posts/1','release','a-release','title','A release'))->>'error' is null;
  assert public.editorial_social(actor,session_key,jsonb_build_object('action','post','requestId',gen_random_uuid(),
    'channel','facebook','url','https://www.facebook.com/cryptic/posts/2','release','lifa-one','title','Lifa','property','lifa'))
    ->>'code' = '403', 'Posted without access to the property';
  assert public.editorial_command(actor,session_key,'{"action":"list"}')#>>'{counts,posts}' = '0';
  response := public.editorial_command(actor,session_key,jsonb_build_object('id',content,'requestId',gen_random_uuid(),
    'action','unpublish','version',n,'reason','Posting test','confirmed',true));
  assert public.editorial_command(actor,session_key,'{"action":"list"}')#>>'{counts,posts}' = '1', 'No removal reminder';
  response := public.editorial_social(actor,session_key,jsonb_build_object('action','remove_post','id',key,'requestId',gen_random_uuid()));
  assert response->'items' = '[]' and response->'posts' @> jsonb_build_array(jsonb_build_object('id',key,'live',false))
    and public.editorial_command(actor,session_key,'{"action":"list"}')#>>'{counts,posts}' = '0', response::text;
  assert public.editorial_command(actor,session_key,'{"action":"history","filters":{"event":"post"}}')->>'total' = '2';
end $$;
rollback;
select 'Editorial checks passed' as result;
