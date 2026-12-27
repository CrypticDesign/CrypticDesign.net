-- Creator projects, assets, versions, rights and studio decisions. Leaves no records.
begin;
do $$
declare
  account uuid := gen_random_uuid(); member uuid := gen_random_uuid();
  other uuid := gen_random_uuid(); other_member uuid := gen_random_uuid();
  actor uuid := gen_random_uuid(); session_key uuid := gen_random_uuid();
  project uuid := gen_random_uuid(); asset uuid := gen_random_uuid(); child uuid := gen_random_uuid();
  collection uuid := gen_random_uuid(); story uuid := gen_random_uuid();
  hash text := repeat('a',64); media text; doc jsonb; details jsonb; file jsonb; r jsonb; op text; n int;
begin
  insert into auth.users(id) values (account),(other),(actor);
  insert into public.member_profiles(id,account_id,display_name) values (member,account,'One'),(other_member,other,'Two');
  insert into public.entitlement_grants(member_id,resource,action,source,source_id,effective_at)
    select m,g,'read','administration'::public.entitlement_source,g,now() - interval '1 minute'
    from unnest(array[member,other_member]) m, unnest(array['creator.studio.access','creator.review.submit']) g;
  insert into public.operator_principals(account_id,status,capabilities,added_by) values (actor,'active',array['account:inspect'],actor);
  perform public.create_operator_access_session(session_key,repeat('2',64),actor,repeat('3',64),
    statement_timestamp(),statement_timestamp(),statement_timestamp()+interval '10 minutes','account:inspect');
  insert into public.editorial_grants values (actor,'singularis',array['read','author','review','approve','publish']);
  file := jsonb_build_object('hash',hash,'name','ship.png','mime','image/png','bytes',1000);
  details := '{"title":"Ship","description":"A ship","credit":"One","origin":"ai-assisted","tools":"","sources":"Own sketch",
    "transcript":"","rightsOwner":"One","rightsLicense":"All rights reserved","rightsProof":"Signed layered file"}';

  r := public.creator_library_command(account,jsonb_build_object('action','save_project','id',project,'version',0,'name','Halcyon','summary',''));
  assert r->>'error' is null, r::text;
  r := public.creator_library_command(account,jsonb_build_object('action','add_asset','id',asset,'project',project,'kind','image','file',file,'details',details));
  assert r#>>'{asset,current,review}' = 'private' and r#>>'{asset,current,rights}' = 'pending', r::text;
  r := public.creator_library_command(account,jsonb_build_object('action','add_asset','id',child,'parent',asset,'kind','image','file',file,'details',details));
  assert r#>>'{asset,source}' = 'Ship' and r#>>'{asset,parent,number}' = '1', r::text;

  -- Private by default: other creators and the studio see nothing, and cannot attach or reuse it.
  assert public.creator_library_command(other,'{"action":"list"}')->'assets' = '[]';
  foreach op in array array['asset','file','add_version','save_asset','submit_asset'] loop
    assert public.creator_library_command(other,jsonb_build_object('action',op,'id',asset,'version',1,'number',1))->>'code' = '404', op;
  end loop;
  assert public.creator_library_command(other,jsonb_build_object('action','add_asset','id',gen_random_uuid(),'project',project,
    'kind','image','file',file,'details',details))->>'code' = '404', 'Used another project';
  assert public.creator_library_review(actor,session_key,'{"action":"list"}')->>'total' = '0';
  assert public.creator_library_review(actor,session_key,jsonb_build_object('action','file','id',asset,'number',1))->>'code' = '404';
  media := 'image:' || asset || ':1';
  assert not public.editorial_creator_media_ok(other_member,jsonb_build_object('media',jsonb_build_array(jsonb_build_object('id',media))));
  assert not public.editorial_creator_media_ok(member,jsonb_build_object('media',jsonb_build_array(jsonb_build_object('id','audio:' || asset || ':1'))));

  -- Submitting the story submits its asset, or neither.
  doc := jsonb_build_object('property','singularis','canon','WORKING','featured',false,'slug',story::text,'author','One','title','Story',
    'summary','Notes','type','Development Diary','rights','pending','disclosure','pending','provenance','Mine',
    'classifications',array['Production'],'destinations',array['community'],
    'media',jsonb_build_array(jsonb_build_object('id',media,'audience','public','alt','A ship','credit','One','transcript','')),
    'variants',jsonb_build_object('public','Public copy'));
  r := public.editorial_creator_command(account,jsonb_build_object('action','save','id',story,'version',0,'document',doc));
  assert r->>'error' is null, r::text;
  assert public.editorial_creator_command(other,jsonb_build_object('action','save','id',gen_random_uuid(),'version',0,'document',doc))->>'code' = '422';
  r := public.editorial_creator_command(account,jsonb_build_object('action','submit','id',story,'version',1));
  assert r->>'error' like '%Name the tools%', r::text;
  assert (select submitted_at is null from public.editorial_items where id = story), 'Story went without its asset';
  r := public.creator_library_command(account,jsonb_build_object('action','save_asset','id',asset,'version',1,'project',project,
    'details',details || '{"tools":"Example model 2"}'));
  assert r->>'error' is null, r::text;
  assert public.creator_library_command(account,jsonb_build_object('action','save_asset','id',asset,'version',1,'details',details))->>'code' = '409';
  r := public.editorial_creator_command(account,jsonb_build_object('action','submit','id',story,'version',1));
  assert r->>'error' is null, r::text;
  r := public.creator_library_review(actor,session_key,'{"action":"list","status":"submitted"}');
  assert r->>'total' = '1' and r#>>'{items,0,rights}' = 'pending', r::text;
  assert public.editorial_command(actor,session_key,'{"action":"list"}')#>>'{counts,assets}' = '1';
  assert public.creator_library_command(account,jsonb_build_object('action','add_version','id',asset,'version',3))->>'code' = '409', 'Changed during review';

  -- Four separate decisions. The story waits for all that readers need.
  assert public.creator_library_review(actor,session_key,jsonb_build_object('action','decide','id',asset,'number',1,'field','publication',
    'was','none','value','cleared','reason','Too early','requestId',gen_random_uuid()))->>'code' = '409';
  n := 2;
  r := public.editorial_command(actor,session_key,jsonb_build_object('action','save','id',story,'version',n,'requestId',gen_random_uuid(),
    'reason','Clearance','document',doc || '{"rights":"owned","disclosure":"cleared"}'));
  assert r->>'error' is null, r::text;
  r := public.editorial_command(actor,session_key,jsonb_build_object('action','submit','id',story,'version',3,'requestId',gen_random_uuid(),'reason','Review it'));
  assert r->>'error' is null, r::text;
  assert public.editorial_command(actor,session_key,jsonb_build_object('action','approve','id',story,'version',4,'requestId',gen_random_uuid(),
    'reason','Too early'))->>'error' like 'Approve and clear every%';
  r := public.creator_library_review(actor,session_key,jsonb_build_object('action','decide','id',asset,'number',1,'field','review',
    'was','submitted','value','approved','reason','Looks right','requestId',gen_random_uuid()));
  assert r#>>'{asset,current,review}' = 'approved' and r#>>'{asset,current,rights}' = 'pending'
    and r#>>'{asset,current,canon}' = 'working' and r#>>'{asset,current,publication}' = 'none', 'One decision made another: ' || r;
  r := public.creator_library_review(actor,session_key,jsonb_build_object('action','decide','id',asset,'number',1,'field','rights',
    'was','pending','value','verified','reason','Saw the proof','requestId',gen_random_uuid()));
  r := public.creator_library_review(actor,session_key,jsonb_build_object('action','decide','id',asset,'number',1,'field','publication',
    'was','none','value','cleared','reason','Cleared for readers','requestId',gen_random_uuid()));
  assert r#>>'{asset,current,publication}' = 'cleared' and r#>>'{asset,usedIn,0,title}' = 'Story', r::text;
  n := 4;
  foreach op in array array['approve','commit','publish'] loop
    r := public.editorial_command(actor,session_key,jsonb_build_object('action',op,'id',story,'version',n,'requestId',gen_random_uuid(),
      'reason','Ready now') || case op when 'publish' then '{"revision":1,"confirmed":true}'::jsonb else '{}' end);
    assert r->>'error' is null, r::text; n := n+1;
  end loop;
  assert public.editorial_delivery(null,story::text)#>>'{0,document,media,0,id}' = media;
  assert public.creator_library_media(media)->>'hash' = hash;
  r := public.editorial_social(actor,session_key,jsonb_build_object('action','export','id',story,'requestId',gen_random_uuid()));
  assert r->>'revision' = '1' and r#>>'{document,title}' = 'Story', r::text;

  -- Withdrawing takes effect at once. The creator sees outcomes, never the studio's reasons.
  r := public.creator_library_review(actor,session_key,jsonb_build_object('action','decide','id',asset,'number',1,'field','publication',
    'was','cleared','value','withdrawn','reason','Secret reason','requestId',gen_random_uuid()));
  assert public.editorial_delivery(null,story::text)#>'{0,document,media}' = '[]' and public.creator_library_media(media) is null;
  r := public.creator_library_command(account,jsonb_build_object('action','asset','id',asset));
  assert r::text not like '%Secret reason%' and r#>>'{asset,history,0,studio}' = 'true' and r#>>'{asset,usedIn,0}' = 'Story', r::text;

  -- A new version keeps the old one and none of its approvals.
  r := public.creator_library_command(account,jsonb_build_object('action','add_version','id',asset,'version',(r#>>'{asset,version}')::int,
    'kind','image','file',file || jsonb_build_object('hash',repeat('b',64))));
  assert r#>>'{asset,current,number}' = '2' and r#>>'{asset,current,review}' = 'private' and r#>>'{asset,current,rights}' = 'pending'
    and r#>>'{asset,versions,1,review}' = 'approved', r::text;
  assert public.creator_library_review(actor,session_key,jsonb_build_object('action','get','id',asset,'number',2))->>'code' = '404';
  r := public.creator_library_command(account,jsonb_build_object('action','save_collection','id',collection,'version',0,'name','Set','summary','',
    'assets',jsonb_build_array(child,asset)));
  assert public.creator_library_command(account,'{"action":"list"}')#>>'{collections,0,assets,0}' = child::text, r::text;

  -- Nothing can be erased or rewritten, and lost access only locks.
  begin delete from public.creator_assets where id = asset; assert false; exception when raise_exception then null; end;
  begin update public.creator_asset_versions set file_hash = repeat('c',64) where asset_id = asset; assert false; exception when raise_exception then null; end;
  begin update public.creator_asset_versions set details = '{}' where asset_id = asset and number = 1; assert false; exception when raise_exception then null; end;
  begin update public.creator_library_events set detail = ''; assert false; exception when raise_exception then null; end;
  update public.entitlement_grants set revoked_at = clock_timestamp(),revocation_reason = 'Test' where member_id = member;
  assert public.creator_library_command(account,'{"action":"list"}')->>'code' = '403';
  assert (select count(*) from public.creator_assets where owner_member_id = member) = 2;
end $$;
rollback;
select 'Creator library checks passed' as result;
