import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { migrationSql } from "./helpers/migration-db";

it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "increments return source versions on every canonical document input change",
  () => {
    const sql = (name: string) =>
      readFileSync(`supabase/migrations/${name}.sql`, "utf8");
    const output = migrationSql(`BEGIN;
    ${sql("20261007170000_shared_document_inventory")}
    ${sql("20261008160000_paid_return_revisions")}
    ${sql("20261014090000_canonical_return_revision_sources")}
    INSERT INTO public.leads(id,product,source,name,email,mobile,consent,tax_year)
      VALUES ('aaaaaaaa-3333-4333-8333-000000000001','other','fixture','Version fixture','version@example.invalid','+447700900333',true,'2025/26');
    CREATE TEMP TABLE versions AS SELECT public.return_revision_source_version('aaaaaaaa-3333-4333-8333-000000000001') AS n;
    INSERT INTO public.upload_links(lead_id,upload_token,token_expires_at)
      VALUES ('aaaaaaaa-3333-4333-8333-000000000001','revision-fixture-token',now()+interval '1 day');
    SELECT public.return_revision_source_version('aaaaaaaa-3333-4333-8333-000000000001')>(SELECT n FROM versions);
    UPDATE versions SET n=public.return_revision_source_version('aaaaaaaa-3333-4333-8333-000000000001');
    INSERT INTO public.document_batches(id,lead_id,intake_kind)
      VALUES ('bbbbbbbb-3333-4333-8333-000000000001','aaaaaaaa-3333-4333-8333-000000000001','cis');
    SELECT public.return_revision_source_version('aaaaaaaa-3333-4333-8333-000000000001')>(SELECT n FROM versions);
    UPDATE versions SET n=public.return_revision_source_version('aaaaaaaa-3333-4333-8333-000000000001');
    INSERT INTO public.documents(id,lead_id,batch_id,document_type,file_index,storage_bucket,storage_path,name)
      VALUES ('cccccccc-3333-4333-8333-000000000001','aaaaaaaa-3333-4333-8333-000000000001','bbbbbbbb-3333-4333-8333-000000000001','cis',0,'cis-statements','version/cis.pdf','CIS.pdf');
    SELECT public.return_revision_source_version('aaaaaaaa-3333-4333-8333-000000000001')>(SELECT n FROM versions);
    UPDATE versions SET n=public.return_revision_source_version('aaaaaaaa-3333-4333-8333-000000000001');
    INSERT INTO public.document_parse_attempts(document_id,document_type,lead_id,outcome,model)
      VALUES ('cccccccc-3333-4333-8333-000000000001','cis','aaaaaaaa-3333-4333-8333-000000000001','failed','fixture');
    SELECT public.return_revision_source_version('aaaaaaaa-3333-4333-8333-000000000001')>(SELECT n FROM versions);
    UPDATE versions SET n=public.return_revision_source_version('aaaaaaaa-3333-4333-8333-000000000001');
    UPDATE public.documents SET removed_at=now() WHERE id='cccccccc-3333-4333-8333-000000000001';
    SELECT public.return_revision_source_version('aaaaaaaa-3333-4333-8333-000000000001')>(SELECT n FROM versions);
    ROLLBACK;`);
    expect(output.match(/^t$/gm)).toHaveLength(5);
  },
);

it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "purges only deleting test cases after storage is empty and preserves minimal evidence",
  () => {
    const sql = (name: string) =>
      readFileSync(`supabase/migrations/${name}.sql`, "utf8");
    const output = migrationSql(`BEGIN;
      ${sql("20261007170000_shared_document_inventory")}
      ${sql("20261008160000_paid_return_revisions")}
      ${sql("20261014090000_canonical_return_revision_sources")}
      ${sql("20261013180000_ai_testing_foundations")}
      ${sql("20261013160000_canonical_document_pipeline")}
      ${sql("20261013190000_admin_test_document_upload")}
      ${sql("20261013210000_ai_test_run_execution")}
      ${sql("20261013234500_ai_test_case_deletion")}
      ${sql("20261013235930_ai_test_derived_cleanup")}
      INSERT INTO public.leads(id,product,source,name,email,mobile,consent,consent_method,tax_year,is_test)
      VALUES ('aaaaaaaa-0000-4000-8000-000000000001','other','admin_test','Fixture','test@example.invalid','test-only',false,'admin_test','2025/26',true),
        ('aaaaaaaa-0000-4000-8000-000000000002','other','fixture','Customer','real@example.invalid','real-only',true,'web_form','2025/26',false);
      INSERT INTO public.document_batches(id,lead_id,intake_kind)
      VALUES ('bbbbbbbb-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000001','statement'),
        ('bbbbbbbb-0000-4000-8000-000000000002','aaaaaaaa-0000-4000-8000-000000000002','statement');
      INSERT INTO public.documents(id,lead_id,batch_id,document_type,file_index,storage_bucket,storage_path,name)
      VALUES ('cccccccc-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000001',
        'bbbbbbbb-0000-4000-8000-000000000001','bank',0,'bank-statements','test/aaaaaaaa-0000-4000-8000-000000000001/one.pdf','Sensitive.pdf'),
        ('cccccccc-0000-4000-8000-000000000002','aaaaaaaa-0000-4000-8000-000000000002',
        'bbbbbbbb-0000-4000-8000-000000000002','bank',0,'bank-statements','customer/one.pdf','Customer.pdf');
      INSERT INTO public.ai_test_runs(id,test_lead_id,status,manifest,prompt_version_ids,settings_snapshot,schema_hashes,created_by)
      VALUES ('dddddddd-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000001',
        'running','[{"documentId":"cccccccc-0000-4000-8000-000000000001","batchId":"bbbbbbbb-0000-4000-8000-000000000001"}]','{}','{}','{}','admin');
      INSERT INTO public.document_parse_attempts(document_id,document_type,outcome,model,parsed,test_run_id)
      VALUES ('cccccccc-0000-4000-8000-000000000001','bank','reconciled','fixture','{"private":"merchant examples"}','dddddddd-0000-4000-8000-000000000001'),
        ('cccccccc-0000-4000-8000-000000000002','bank','reconciled','fixture','{"private":"customer"}',null);
      INSERT INTO public.categorize_proposals(batch_id,lead_id,tax_year,merchant_key,outcome,model,test_run_id)
      VALUES ('bbbbbbbb-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000001','2025/26','private merchant','proposed','fixture','dddddddd-0000-4000-8000-000000000001'),
        ('bbbbbbbb-0000-4000-8000-000000000002','aaaaaaaa-0000-4000-8000-000000000002','2025/26','customer merchant','proposed','fixture',null);
      INSERT INTO public.ai_review_labels(lead_id,source_kind,source_row_id,field_path,error_type,review_note,reviewed_by)
      VALUES ('aaaaaaaa-0000-4000-8000-000000000001','bank_parse','cccccccc-0000-4000-8000-000000000001','private','confirmed','Sensitive note','admin');
      INSERT INTO public.ai_prompt_versions(kind,version,status,prompt_text,content_sha256,created_by,publication_evidence)
      VALUES ('bank_parse',1,'published','Instructions',repeat('a',64),'admin',
        '[{"action":"published","draftRunId":"dddddddd-0000-4000-8000-000000000001","draftHash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]');
      INSERT INTO public.document_fingerprints(lead_id,sha256,bucket,path,name,received_at)
      VALUES ('aaaaaaaa-0000-4000-8000-000000000001',repeat('b',64),'bank-statements','test/aaaaaaaa-0000-4000-8000-000000000001/one.pdf','Sensitive.pdf',now()),
        ('aaaaaaaa-0000-4000-8000-000000000002',repeat('b',64),'bank-statements','customer/real.pdf','Customer.pdf',now());
      SELECT public.claim_admin_ai_test_upload('aaaaaaaa-0000-4000-8000-000000000001','eeeeeeee-0000-4000-8000-000000000001');
      DO $probe$ BEGIN
        BEGIN
          PERFORM public.begin_admin_ai_test_case_deletion('aaaaaaaa-0000-4000-8000-000000000001');
          RAISE EXCEPTION 'active upload deletion accepted';
        EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
        BEGIN
          PERFORM public.begin_admin_ai_test_case_deletion('aaaaaaaa-0000-4000-8000-000000000002');
          RAISE EXCEPTION 'customer deletion accepted';
        EXCEPTION WHEN SQLSTATE 'PT404' THEN NULL; END;
      END $probe$;
      SELECT public.release_admin_ai_test_upload('aaaaaaaa-0000-4000-8000-000000000001','eeeeeeee-0000-4000-8000-000000000001');
      UPDATE public.ai_test_runs SET worker_lease_until=now()+interval '1 minute';
      DO $probe$ BEGIN
        BEGIN
          PERFORM public.begin_admin_ai_test_case_deletion('aaaaaaaa-0000-4000-8000-000000000001');
          RAISE EXCEPTION 'active worker deletion accepted';
        EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
      END $probe$;
      UPDATE public.ai_test_runs SET worker_lease_until=null;
      SELECT jsonb_array_length(public.begin_admin_ai_test_case_deletion('aaaaaaaa-0000-4000-8000-000000000001')->'documents')=1;
      SELECT NOT public.claim_admin_ai_test_upload('aaaaaaaa-0000-4000-8000-000000000001','eeeeeeee-0000-4000-8000-000000000001');
      INSERT INTO storage.buckets(id,name) VALUES ('bank-statements','bank-statements') ON CONFLICT DO NOTHING;
      INSERT INTO storage.objects(bucket_id,name) VALUES ('bank-statements','test/aaaaaaaa-0000-4000-8000-000000000001/orphan.pdf');
      DO $probe$ BEGIN
        BEGIN
          PERFORM public.purge_admin_ai_test_case('aaaaaaaa-0000-4000-8000-000000000001','ffffffff-0000-4000-8000-000000000001','admin@example.invalid');
          RAISE EXCEPTION 'private object purge accepted';
        EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
        BEGIN
          INSERT INTO public.document_batches(lead_id,intake_kind)
          VALUES ('aaaaaaaa-0000-4000-8000-000000000001','statement');
          RAISE EXCEPTION 'upload into deleting case accepted';
        EXCEPTION WHEN check_violation THEN NULL; END;
        BEGIN
          INSERT INTO public.ai_test_runs(test_lead_id,status,manifest,prompt_version_ids,settings_snapshot,schema_hashes,created_by)
          VALUES ('aaaaaaaa-0000-4000-8000-000000000001','queued','[]','{}','{}','{}','admin');
          RAISE EXCEPTION 'run into deleting case accepted';
        EXCEPTION WHEN check_violation THEN NULL; END;
        BEGIN
          UPDATE public.ai_prompt_versions SET publication_evidence=publication_evidence||
            '[{"action":"view","draftRunId":"dddddddd-0000-4000-8000-000000000001"}]'::jsonb;
          RAISE EXCEPTION 'deleting comparison accepted';
        EXCEPTION WHEN check_violation THEN NULL; END;
        PERFORM set_config('quibo.ai_test_purge','aaaaaaaa-0000-4000-8000-000000000002',true);
        BEGIN
          DELETE FROM public.document_parse_attempts WHERE document_id='cccccccc-0000-4000-8000-000000000002';
          RAISE EXCEPTION 'customer parse deleted';
        EXCEPTION WHEN raise_exception THEN IF SQLERRM='customer parse deleted' THEN RAISE; END IF; END;
        BEGIN
          DELETE FROM public.categorize_proposals WHERE lead_id='aaaaaaaa-0000-4000-8000-000000000002';
          RAISE EXCEPTION 'customer proposals deleted';
        EXCEPTION WHEN raise_exception THEN IF SQLERRM='customer proposals deleted' THEN RAISE; END IF; END;
      END $probe$;
      SELECT count(*)=1 FROM public.leads WHERE id='aaaaaaaa-0000-4000-8000-000000000001';
      -- Fixture-only metadata removal models the Storage API, which owns this setting.
      DO $fixture$ BEGIN PERFORM set_config('storage.allow_delete_query','true',true); END $fixture$;
      DELETE FROM storage.objects WHERE name='test/aaaaaaaa-0000-4000-8000-000000000001/orphan.pdf';
      CREATE FUNCTION public.reject_test_delete_audit() RETURNS trigger LANGUAGE plpgsql AS $audit$
      BEGIN IF new.action='ai_test_case_deleted' THEN RAISE EXCEPTION 'audit unavailable'; END IF; RETURN new; END $audit$;
      CREATE TRIGGER reject_test_delete_audit BEFORE INSERT ON public.admin_audit_log
        FOR EACH ROW EXECUTE FUNCTION public.reject_test_delete_audit();
      DO $probe$ BEGIN
        BEGIN
          PERFORM public.purge_admin_ai_test_case('aaaaaaaa-0000-4000-8000-000000000001','ffffffff-0000-4000-8000-000000000001','admin@example.invalid');
          RAISE EXCEPTION 'purge survived missing audit';
        EXCEPTION WHEN raise_exception THEN IF SQLERRM='purge survived missing audit' THEN RAISE; END IF; END;
      END $probe$;
      SELECT count(*)=1 FROM public.leads WHERE id='aaaaaaaa-0000-4000-8000-000000000001';
      DROP TRIGGER reject_test_delete_audit ON public.admin_audit_log;
      DROP FUNCTION public.reject_test_delete_audit();
      SELECT public.purge_admin_ai_test_case('aaaaaaaa-0000-4000-8000-000000000001','ffffffff-0000-4000-8000-000000000001','admin@example.invalid');
      SELECT NOT EXISTS(SELECT 1 FROM public.leads WHERE id='aaaaaaaa-0000-4000-8000-000000000001')
        AND NOT EXISTS(SELECT 1 FROM public.ai_test_runs)
        AND NOT EXISTS(SELECT 1 FROM public.ai_review_labels WHERE lead_id='aaaaaaaa-0000-4000-8000-000000000001');
      SELECT NOT EXISTS(SELECT 1 FROM public.return_revision_sources WHERE lead_id='aaaaaaaa-0000-4000-8000-000000000001')
        AND EXISTS(SELECT 1 FROM public.return_revision_sources WHERE lead_id='aaaaaaaa-0000-4000-8000-000000000002');
      SELECT NOT EXISTS(SELECT 1 FROM public.document_fingerprints WHERE lead_id='aaaaaaaa-0000-4000-8000-000000000001')
        AND EXISTS(SELECT 1 FROM public.document_fingerprints WHERE lead_id='aaaaaaaa-0000-4000-8000-000000000002');
      SELECT count(*)=1 FROM public.document_parse_attempts;
      SELECT count(*)=1 FROM public.categorize_proposals WHERE lead_id='aaaaaaaa-0000-4000-8000-000000000002';
      SELECT count(*)=1 FROM public.admin_audit_log WHERE action='ai_test_case_deleted'
        AND metadata::text NOT LIKE '%Sensitive%' AND metadata::text NOT LIKE '%one.pdf%';
      SELECT publication_evidence @> '[{"action":"test_runs_deleted"}]' FROM public.ai_prompt_versions;
      SELECT NOT has_function_privilege('anon','public.purge_admin_ai_test_case(uuid,uuid,text)','execute');
      SELECT public.begin_admin_ai_test_case_deletion('aaaaaaaa-0000-4000-8000-000000000001')->>'alreadyDeleted'='true';
      ROLLBACK;`);
    expect(output.match(/^t$/gm)).toHaveLength(16);
  },
);
