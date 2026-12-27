\set ON_ERROR_STOP on
-- Run only in the isolated database, after every editorial migration.
begin;
do $$
declare
  actor uuid := gen_random_uuid();
  session_key uuid := gen_random_uuid();
  content uuid := gen_random_uuid();
  key uuid := gen_random_uuid();
  plan uuid := gen_random_uuid();
  n int := 0;
  op text;
  r jsonb;
  save jsonb;
begin
  if has_function_privilege('anon','public.editorial_social_plan(uuid,uuid,jsonb)','execute')
    or has_function_privilege('authenticated','public.editorial_social_plan(uuid,uuid,jsonb)','execute')
    or has_table_privilege('service_role','public.editorial_post_plans','select')
  then raise exception 'Unexpected plan privileges'; end if;
  insert into auth.users(id) values (actor);
  insert into public.operator_principals(account_id,status,capabilities,added_by) values (actor,'active',array['account:inspect'],actor);
  perform public.create_operator_access_session(session_key,repeat('2',64),actor,repeat('3',64),
    statement_timestamp(),statement_timestamp(),statement_timestamp()+interval '10 minutes','account:inspect');
  assert public.editorial_social_plan(actor,session_key,'{"action":"plans"}')->>'code' = '403';
  insert into public.editorial_grants values (actor,'singularis',array['read','author','review','approve','publish']);
  save := jsonb_build_object('action','plan_save','id',plan,'item',content,'channel','x','version',0,'parts',jsonb_build_array('First','Second'));
  foreach op in array array['save','submit','approve','commit','publish'] loop
    if op = 'publish' then
      assert public.editorial_social_plan(actor,session_key,save || jsonb_build_object('requestId',gen_random_uuid()))->>'code' = '409', 'Planned an unpublished story';
    end if;
    r := public.editorial_command(actor,session_key,jsonb_build_object('id',content,'requestId',gen_random_uuid(),'action',op,'version',n,'reason','Plan test')
      || case op when 'publish' then '{"revision":1,"confirmed":true}'::jsonb when 'save' then jsonb_build_object('document',
        jsonb_build_object('property','singularis','slug',content::text,'author','Studio','title','Planned story','summary','Summary','type','diary',
        'rights','owned','disclosure','cleared','provenance','Private provenance','classifications',array['Production'],'destinations',array['community'],
        'media','[]'::jsonb,'variants',jsonb_build_object('public','Public copy','member','Member copy'))) else '{}' end);
    assert r->>'error' is null, r::text;
    n := n+1;
  end loop;
  r := public.editorial_social_plan(actor,session_key,save || jsonb_build_object('requestId',gen_random_uuid()));
  assert r#>>'{plans,0,status}' = 'draft' and r#>>'{plans,0,parts,1}' = 'Second' and r#>>'{plans,0,live}' = 'true', r::text;
  assert r::text not like '%Member copy%' and r::text not like '%Private provenance%', 'Private copy leaked';
  assert public.editorial_social_plan(actor,session_key,save || jsonb_build_object('requestId',gen_random_uuid()))->>'code' = '409', 'Overwrote newer words';
  assert public.editorial_social_plan(actor,session_key,save || jsonb_build_object('requestId',gen_random_uuid(),'id',gen_random_uuid(),'channel','facebook',
    'parts',jsonb_build_array('1','2','3')))->>'code' = '422', 'Facebook took a thread';
  assert public.editorial_social_plan(actor,session_key,jsonb_build_object('action','plan_posted','id',plan,'version',1,'requestId',gen_random_uuid(),
    'url','https://x.com/a/status/12345'))->>'code' = '409', 'Recorded words nobody approved';
  r := public.editorial_social_plan(actor,session_key,jsonb_build_object('action','plan_approve','id',plan,'version',1,'requestId',gen_random_uuid()));
  assert r#>>'{plans,0,status}' = 'approved' and r#>>'{plans,0,changed}' = 'false', r::text;
  assert public.editorial_social_plan(actor,session_key,save || jsonb_build_object('version',2,'requestId',gen_random_uuid()))->>'code' = '409', 'Changed approved words';
  r := public.editorial_social_plan(actor,session_key,jsonb_build_object('action','plan_time','id',plan,'version',2,'requestId',gen_random_uuid(),'plannedAt','2026-12-28T16:00:00Z'));
  assert r#>>'{plans,0,status}' = 'approved' and r#>>'{plans,0,plannedAt}' like '2026-12-28T16:00:00%', r::text;
  -- A failed link leaves the plan alone. A saved one finishes it, and a retry changes nothing.
  assert public.editorial_social_plan(actor,session_key,jsonb_build_object('action','plan_posted','id',plan,'version',3,'requestId',gen_random_uuid(),
    'url','https://example.com/1'))->>'code' = '422';
  for i in 1..2 loop
    r := public.editorial_social_plan(actor,session_key,jsonb_build_object('action','plan_posted','id',plan,'version',3,'requestId',key,'url','https://x.com/a/status/12345'));
    assert r#>>'{plans,0,status}' = 'posted' and r#>>'{plans,0,postUrl}' = 'https://x.com/a/status/12345' and jsonb_array_length(r->'plans') = 1, r::text;
  end loop;
  assert jsonb_array_length(public.editorial_social(actor,session_key,'{"action":"list"}')->'posts') = 1;
  assert public.editorial_social_plan(actor,session_key,jsonb_build_object('action','plan_reopen','id',plan,'version',4,'requestId',gen_random_uuid()))->>'code' = '409';
  -- Another property stays out of reach, and a writer without publish permission cannot approve.
  assert public.editorial_social_plan(actor,session_key,jsonb_build_object('action','plan_save','id',gen_random_uuid(),'version',0,'requestId',gen_random_uuid(),
    'release','lifa-one','property','lifa','title','Lifa','channel','x','parts',jsonb_build_array('x')))->>'code' = '403';
  update public.editorial_grants set capabilities = array['read','author'] where operator_account_id = actor;
  plan := gen_random_uuid();
  assert public.editorial_social_plan(actor,session_key,save || jsonb_build_object('id',plan,'requestId',gen_random_uuid()))->>'error' is null;
  assert public.editorial_social_plan(actor,session_key,jsonb_build_object('action','plan_approve','id',plan,'version',1,'requestId',gen_random_uuid()))->>'code' = '403';
  r := public.editorial_social_plan(actor,session_key,jsonb_build_object('action','plan_discard','id',plan,'version',1,'requestId',gen_random_uuid()));
  assert jsonb_array_length(r->'plans') = 1, r::text;
end $$;
rollback;
