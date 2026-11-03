-- Minimal surrounding schema; the request/hold/admission/recovery migrations run unchanged.
create role anon;
create role authenticated;
create role service_role bypassrls;
create table profiles(id uuid primary key,email text,role text);
create table leads(id uuid primary key,is_test boolean default false);
create table upload_links(id uuid primary key,lead_id uuid);
create table document_batches(id uuid primary key,lead_id uuid,intake_kind text default 'statement',
  upload_link_id uuid,superseded_at timestamptz,prompt_version_ids jsonb);
create table documents(id uuid primary key,batch_id uuid,lead_id uuid,document_type text default 'bank',
  file_index integer default 0,sha256 text,removed_at timestamptz,uploaded_at timestamptz default now(),storage_path text);
create table document_parse_attempts(id uuid primary key default gen_random_uuid(),document_id uuid,
  document_type text default 'bank',lead_id uuid,outcome text,recon_code text,parsed jsonb,
  prompt_sha256 text,test_run_id uuid,parsed_at timestamptz default clock_timestamp());
create table payments(lead_id uuid,status text);
create table return_authorizations(lead_id uuid);
create table categorize_proposals(batch_id uuid,proposed_at timestamptz,test_run_id uuid);
create table admin_audit_log(id uuid primary key default gen_random_uuid(),actor_id uuid,actor_email text,
  action text not null,subject_type text,subject_id text,lead_id uuid,outcome text,metadata jsonb);
create table ai_prompt_versions(id uuid primary key,kind text,version integer,status text,is_active boolean,
  content_sha256 text,template text);
create function pin_live_prompt_versions(p_batch_id uuid) returns jsonb language plpgsql as $$
declare pins jsonb;
begin
 select prompt_version_ids into pins from public.document_batches where id=p_batch_id for update;
 if pins is null then
  select jsonb_object_agg(kind,id) into pins from public.ai_prompt_versions where is_active;
  update public.document_batches set prompt_version_ids=pins where id=p_batch_id;
 end if;
 return pins;
end $$;
