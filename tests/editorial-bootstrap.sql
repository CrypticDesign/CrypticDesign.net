-- Only in the disposable loopback cluster created by qa-editorial.ps1.
\set ON_ERROR_STOP on
begin;
do $$
begin
  if current_database() <> 'editorial_test' or inet_server_port() <> 56432 or
     inet_server_addr() <> '127.0.0.1' or to_regnamespace('auth') is not null then
    raise exception 'An empty local test database is required';
  end if;
end $$;
create role service_role bypassrls;
create role anon;
create role authenticated;
create schema auth;
create table auth.users(id uuid primary key);
-- The real membership policies reference auth.uid(). This provider never
-- authenticates database clients directly, so ordinary roles have no identity.
create function auth.uid() returns uuid language sql stable as 'select null::uuid';
\ir ../supabase/migrations/202607130001_membership_foundation.sql
\ir ../supabase/migrations/202607130002_entitlement_foundation.sql
create type public.character_status as enum ('active', 'suspended', 'retired');
create table public.characters(id uuid primary key);
create table public.editorial_test_only(id int);
\ir ../supabase/migrations/202609270001_account_administration_foundation.sql
\ir ../supabase/migrations/202609290001_operator_access_sessions.sql
\ir ../supabase/migrations/202612220001_editorial.sql
\ir ../supabase/migrations/202612240001_creator_library.sql
\ir ../supabase/migrations/202612250001_social_plans.sql
commit;
\ir ../supabase/tests/editorial.sql
\ir ../supabase/tests/creator_library.sql
\ir ../supabase/tests/social_plans.sql
\ir ../supabase/rollback/202612250001_social_plans.sql
\ir ../supabase/rollback/202612240001_creator_library.sql
\ir ../supabase/tests/editorial.sql
\ir ../supabase/rollback/202612220001_editorial.sql
\ir ../supabase/migrations/202612220001_editorial.sql
\ir ../supabase/migrations/202612240001_creator_library.sql
\ir ../supabase/migrations/202612250001_social_plans.sql
\ir ../supabase/tests/editorial.sql
\ir ../supabase/tests/creator_library.sql
\ir ../supabase/tests/social_plans.sql
