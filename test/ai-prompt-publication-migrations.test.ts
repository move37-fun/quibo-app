import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { migrationSql } from "./helpers/migration-db";

it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "requires viewed and acknowledged matching runs, then swaps and audits atomically",
  () => {
    const sql = (name: string) =>
      readFileSync(`supabase/migrations/${name}.sql`, "utf8");
    const output = migrationSql(`BEGIN;
      ${sql("20261007170000_shared_document_inventory")}
      ${sql("20261013180000_ai_testing_foundations")}
      ${sql("20261013210000_ai_test_run_execution")}
      ${sql("20261013230000_ai_prompt_publication")}
      INSERT INTO public.leads(id,product,source,name,email,mobile,consent,consent_method,tax_year,is_test)
      VALUES ('aaaaaaaa-0000-4000-8000-000000000001','other','admin_test','Fixture',
        'test@example.invalid','test-only',false,'admin_test','2025/26',true);
      INSERT INTO public.document_batches(id,lead_id,intake_kind)
      VALUES ('bbbbbbbb-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000001','statement');
      INSERT INTO public.documents(id,lead_id,batch_id,document_type,file_index,storage_bucket,
        storage_path,name,mime_type,size_bytes,sha256)
      VALUES ('cccccccc-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000001',
        'bbbbbbbb-0000-4000-8000-000000000001','bank',0,'bank-statements',
        'test/aaaaaaaa-0000-4000-8000-000000000001/one.pdf','One.pdf','application/pdf',10,
        repeat('a',64));
      INSERT INTO public.ai_prompt_versions(id,kind,version,status,is_active,prompt_text,
        content_sha256,change_note,created_by)
      VALUES
        ('dddddddd-0000-4000-8000-000000000001','bank_parse',1,'published',true,'old',repeat('1',64),'Seed version','admin'),
        ('dddddddd-0000-4000-8000-000000000002','card_parse',1,'published',true,'card',repeat('2',64),'Seed version','admin'),
        ('dddddddd-0000-4000-8000-000000000003','cis_parse',1,'published',true,'cis',repeat('3',64),'Seed version','admin'),
        ('dddddddd-0000-4000-8000-000000000004','merchant_category',1,'published',true,'category',repeat('4',64),'Seed version','admin'),
        ('dddddddd-0000-4000-8000-000000000005','bank_parse',2,'draft',false,'new',repeat('5',64),'Clarify extraction','admin'),
        ('dddddddd-0000-4000-8000-000000000007','merchant_category',2,'draft',false,'new category',repeat('7',64),'Clarify categories','admin');
      CREATE TEMP TABLE fixture AS SELECT
        jsonb_build_array(jsonb_build_object('documentId',d.id,'batchId',d.batch_id,
          'documentType',d.document_type,'fileIndex',d.file_index,'sha256',d.sha256,
          'storageBucket',d.storage_bucket,'storagePath',d.storage_path)) manifest,
        jsonb_build_object('bank_parse','dddddddd-0000-4000-8000-000000000001',
          'card_parse','dddddddd-0000-4000-8000-000000000002',
          'cis_parse','dddddddd-0000-4000-8000-000000000003',
          'merchant_category','dddddddd-0000-4000-8000-000000000004') prompts
        FROM public.documents d WHERE d.id='cccccccc-0000-4000-8000-000000000001';
      INSERT INTO public.ai_test_runs(id,test_lead_id,status,manifest,prompt_version_ids,
        settings_snapshot,schema_hashes,step_results,created_by)
      SELECT 'eeeeeeee-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000001',
        'running',manifest,prompts,'{"taxYear":"2025/26","bank_parse":{"model":"fixture"}}',
        '{"bank_parse":"schema-1"}',
        '[{"kind":"parse","documentId":"cccccccc-0000-4000-8000-000000000001","outcome":"reconciled"}]','admin'
        FROM fixture;
      INSERT INTO public.document_parse_attempts(document_id,document_type,outcome,model,
        prompt_sha256,schema_sha256,test_run_id)
      VALUES ('cccccccc-0000-4000-8000-000000000001','bank','reconciled','fixture',
        repeat('1',64),'schema-1','eeeeeeee-0000-4000-8000-000000000001');
      INSERT INTO public.categorize_proposals(batch_id,lead_id,tax_year,merchant_key,outcome,model,test_run_id)
      VALUES ('bbbbbbbb-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000001',
        '2025/26','merchant','proposed','fixture','eeeeeeee-0000-4000-8000-000000000001');
      UPDATE public.ai_test_runs SET step_results=step_results||
        '[{"kind":"categorize","batchId":"bbbbbbbb-0000-4000-8000-000000000001","outcome":"proposed"}]'::jsonb
        WHERE id='eeeeeeee-0000-4000-8000-000000000001';
      UPDATE public.ai_test_runs SET status='completed' WHERE id='eeeeeeee-0000-4000-8000-000000000001';
      INSERT INTO public.ai_test_runs(id,test_lead_id,status,manifest,prompt_version_ids,
        settings_snapshot,schema_hashes,step_results,created_by)
      SELECT 'eeeeeeee-0000-4000-8000-000000000002','aaaaaaaa-0000-4000-8000-000000000001',
        'running',manifest,jsonb_set(prompts,'{bank_parse}',
          '"dddddddd-0000-4000-8000-000000000005"'),
        '{"taxYear":"2025/26","bank_parse":{"model":"fixture"}}',
        '{"bank_parse":"schema-1"}',
        '[{"kind":"parse","documentId":"cccccccc-0000-4000-8000-000000000001","outcome":"reconciled"}]','admin'
        FROM fixture;
      INSERT INTO public.document_parse_attempts(document_id,document_type,outcome,model,
        prompt_sha256,schema_sha256,test_run_id)
      VALUES ('cccccccc-0000-4000-8000-000000000001','bank','reconciled','fixture',
        repeat('5',64),'schema-1','eeeeeeee-0000-4000-8000-000000000002');
      UPDATE public.ai_test_runs SET status='completed' WHERE id='eeeeeeee-0000-4000-8000-000000000002';
      INSERT INTO public.ai_test_runs(id,test_lead_id,status,manifest,prompt_version_ids,
        settings_snapshot,schema_hashes,step_results,created_by)
      SELECT 'eeeeeeee-0000-4000-8000-000000000003','aaaaaaaa-0000-4000-8000-000000000001',
        'running',manifest,jsonb_set(prompts,'{merchant_category}',
          '"dddddddd-0000-4000-8000-000000000007"'),
        '{"taxYear":"2025/26","bank_parse":{"model":"fixture"}}',
        '{"bank_parse":"schema-1"}',
        '[{"kind":"parse","documentId":"cccccccc-0000-4000-8000-000000000001","outcome":"reconciled"}]','admin'
        FROM fixture;
      INSERT INTO public.document_parse_attempts(document_id,document_type,outcome,model,
        prompt_sha256,schema_sha256,test_run_id)
      VALUES ('cccccccc-0000-4000-8000-000000000001','bank','reconciled','fixture',
        repeat('1',64),'schema-1','eeeeeeee-0000-4000-8000-000000000003');
      INSERT INTO public.categorize_proposals(batch_id,lead_id,tax_year,merchant_key,outcome,model,test_run_id)
      VALUES ('bbbbbbbb-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000001',
        '2025/26','merchant','proposed','fixture','eeeeeeee-0000-4000-8000-000000000003');
      UPDATE public.ai_test_runs SET status='completed' WHERE id='eeeeeeee-0000-4000-8000-000000000003';
      DO $probe$ BEGIN
        BEGIN
          PERFORM public.ai_prompt_comparison_contract('dddddddd-0000-4000-8000-000000000007',
            'eeeeeeee-0000-4000-8000-000000000003','eeeeeeee-0000-4000-8000-000000000001');
          RAISE EXCEPTION 'unreconciled categorization compared';
        EXCEPTION WHEN check_violation THEN NULL; END;
      END $probe$;
      UPDATE public.ai_test_runs SET step_results=step_results||
        '[{"kind":"categorize","batchId":"bbbbbbbb-0000-4000-8000-000000000001","outcome":"proposed"}]'::jsonb
        WHERE id='eeeeeeee-0000-4000-8000-000000000003';
      SELECT public.ai_prompt_comparison_contract('dddddddd-0000-4000-8000-000000000007',
        'eeeeeeee-0000-4000-8000-000000000003','eeeeeeee-0000-4000-8000-000000000001')->>'kind'='merchant_category';
      DO $probe$ BEGIN
        BEGIN
          PERFORM public.record_ai_prompt_comparison('dddddddd-0000-4000-8000-000000000005',
            'eeeeeeee-0000-4000-8000-000000000002','eeeeeeee-0000-4000-8000-000000000001',
            'ffffffff-0000-4000-8000-000000000001','acknowledge');
          RAISE EXCEPTION 'unviewed comparison acknowledged';
        EXCEPTION WHEN check_violation THEN NULL; END;
        BEGIN
          PERFORM public.publish_ai_prompt_version('dddddddd-0000-4000-8000-000000000005',
            'eeeeeeee-0000-4000-8000-000000000002','eeeeeeee-0000-4000-8000-000000000001',
            'ffffffff-0000-4000-8000-000000000001','admin@example.invalid');
          RAISE EXCEPTION 'unacknowledged comparison published';
        EXCEPTION WHEN check_violation THEN NULL; END;
      END $probe$;
      SELECT count(*)=0 FROM public.admin_audit_log WHERE action='ai_prompt_published';
      SELECT public.record_ai_prompt_comparison('dddddddd-0000-4000-8000-000000000005',
        'eeeeeeee-0000-4000-8000-000000000002','eeeeeeee-0000-4000-8000-000000000001',
        'ffffffff-0000-4000-8000-000000000001','view')->>'action'='view';
      SELECT public.record_ai_prompt_comparison('dddddddd-0000-4000-8000-000000000005',
        'eeeeeeee-0000-4000-8000-000000000002','eeeeeeee-0000-4000-8000-000000000001',
        'ffffffff-0000-4000-8000-000000000001','acknowledge')->>'action'='acknowledge';
      DO $probe$ BEGIN
        BEGIN
          UPDATE public.ai_test_runs SET settings_snapshot=jsonb_set(settings_snapshot,
            '{taxYear}','"2024/25"') WHERE id='eeeeeeee-0000-4000-8000-000000000002';
          PERFORM public.publish_ai_prompt_version('dddddddd-0000-4000-8000-000000000005',
            'eeeeeeee-0000-4000-8000-000000000002','eeeeeeee-0000-4000-8000-000000000001',
            'ffffffff-0000-4000-8000-000000000001','admin@example.invalid');
          RAISE EXCEPTION 'tax year mismatch published';
        EXCEPTION WHEN check_violation THEN NULL; END;
        BEGIN
          UPDATE public.ai_test_runs SET schema_hashes=jsonb_set(schema_hashes,
            '{bank_parse}','"schema-2"') WHERE id='eeeeeeee-0000-4000-8000-000000000002';
          PERFORM public.publish_ai_prompt_version('dddddddd-0000-4000-8000-000000000005',
            'eeeeeeee-0000-4000-8000-000000000002','eeeeeeee-0000-4000-8000-000000000001',
            'ffffffff-0000-4000-8000-000000000001','admin@example.invalid');
          RAISE EXCEPTION 'schema mismatch published';
        EXCEPTION WHEN check_violation THEN NULL; END;
        BEGIN
          UPDATE public.ai_test_runs SET prompt_version_ids=jsonb_set(prompt_version_ids,
            '{cis_parse}','"different"') WHERE id='eeeeeeee-0000-4000-8000-000000000002';
          PERFORM public.publish_ai_prompt_version('dddddddd-0000-4000-8000-000000000005',
            'eeeeeeee-0000-4000-8000-000000000002','eeeeeeee-0000-4000-8000-000000000001',
            'ffffffff-0000-4000-8000-000000000001','admin@example.invalid');
          RAISE EXCEPTION 'other prompt mismatch published';
        EXCEPTION WHEN check_violation THEN NULL; END;
        BEGIN
          UPDATE public.ai_test_runs SET manifest='[]' WHERE id='eeeeeeee-0000-4000-8000-000000000002';
          PERFORM public.publish_ai_prompt_version('dddddddd-0000-4000-8000-000000000005',
            'eeeeeeee-0000-4000-8000-000000000002','eeeeeeee-0000-4000-8000-000000000001',
            'ffffffff-0000-4000-8000-000000000001','admin@example.invalid');
          RAISE EXCEPTION 'manifest mismatch published';
        EXCEPTION WHEN check_violation THEN NULL; END;
        BEGIN
          UPDATE public.documents SET sha256=repeat('b',64)
            WHERE id='cccccccc-0000-4000-8000-000000000001';
          PERFORM public.publish_ai_prompt_version('dddddddd-0000-4000-8000-000000000005',
            'eeeeeeee-0000-4000-8000-000000000002','eeeeeeee-0000-4000-8000-000000000001',
            'ffffffff-0000-4000-8000-000000000001','admin@example.invalid');
          RAISE EXCEPTION 'changed document published';
        EXCEPTION WHEN check_violation THEN NULL; END;
        BEGIN
          UPDATE public.ai_test_runs SET status='running'
            WHERE id='eeeeeeee-0000-4000-8000-000000000002';
          INSERT INTO public.document_parse_attempts(document_id,document_type,outcome,model,
            prompt_sha256,schema_sha256,test_run_id,parsed_at)
          VALUES ('cccccccc-0000-4000-8000-000000000001','bank','failed','fixture',
            repeat('5',64),'schema-1','eeeeeeee-0000-4000-8000-000000000002',now()+interval '1 second');
          UPDATE public.ai_test_runs SET status='failed'
            WHERE id='eeeeeeee-0000-4000-8000-000000000002';
          PERFORM public.publish_ai_prompt_version('dddddddd-0000-4000-8000-000000000005',
            'eeeeeeee-0000-4000-8000-000000000002','eeeeeeee-0000-4000-8000-000000000001',
            'ffffffff-0000-4000-8000-000000000001','admin@example.invalid');
          RAISE EXCEPTION 'failed latest parse published';
        EXCEPTION WHEN check_violation THEN NULL; END;
        BEGIN
          UPDATE public.ai_prompt_versions SET is_active=false
            WHERE id='dddddddd-0000-4000-8000-000000000001';
          INSERT INTO public.ai_prompt_versions(id,kind,version,status,is_active,prompt_text,
            content_sha256,change_note,created_by)
          VALUES ('dddddddd-0000-4000-8000-000000000006','bank_parse',3,'published',true,
            'concurrent',repeat('6',64),'Other publish','admin');
          PERFORM public.publish_ai_prompt_version('dddddddd-0000-4000-8000-000000000005',
            'eeeeeeee-0000-4000-8000-000000000002','eeeeeeee-0000-4000-8000-000000000001',
            'ffffffff-0000-4000-8000-000000000001','admin@example.invalid');
          RAISE EXCEPTION 'stale baseline published';
        EXCEPTION WHEN check_violation THEN NULL; END;
        BEGIN
          UPDATE public.document_parse_attempts SET outcome='failed'
            WHERE test_run_id='eeeeeeee-0000-4000-8000-000000000002';
          RAISE EXCEPTION 'append-only attempt modified';
        EXCEPTION WHEN raise_exception THEN
          IF SQLERRM='append-only attempt modified' THEN RAISE; END IF;
        END;
      END $probe$;
      DO $probe$ BEGIN
        BEGIN
          PERFORM public.publish_ai_prompt_version('dddddddd-0000-4000-8000-000000000005',
            'eeeeeeee-0000-4000-8000-000000000002','eeeeeeee-0000-4000-8000-000000000001',
            'ffffffff-0000-4000-8000-000000000002','other@example.invalid');
          RAISE EXCEPTION 'other actor published';
        EXCEPTION WHEN check_violation THEN NULL; END;
      END $probe$;
      CREATE FUNCTION public.reject_fixture_publication_audit() RETURNS trigger
      LANGUAGE plpgsql AS $audit$ BEGIN
        IF new.action='ai_prompt_published' THEN RAISE EXCEPTION 'audit unavailable'; END IF;
        RETURN new;
      END $audit$;
      CREATE TRIGGER reject_fixture_publication_audit BEFORE INSERT ON public.admin_audit_log
        FOR EACH ROW EXECUTE FUNCTION public.reject_fixture_publication_audit();
      DO $probe$ BEGIN
        BEGIN
          PERFORM public.publish_ai_prompt_version('dddddddd-0000-4000-8000-000000000005',
            'eeeeeeee-0000-4000-8000-000000000002','eeeeeeee-0000-4000-8000-000000000001',
            'ffffffff-0000-4000-8000-000000000001','admin@example.invalid');
          RAISE EXCEPTION 'publish survived failed audit';
        EXCEPTION WHEN raise_exception THEN
          IF SQLERRM='publish survived failed audit' THEN RAISE; END IF;
        END;
      END $probe$;
      DROP TRIGGER reject_fixture_publication_audit ON public.admin_audit_log;
      DROP FUNCTION public.reject_fixture_publication_audit();
      SELECT count(*)=0 FROM public.ai_prompt_versions WHERE kind='bank_parse'
        AND id='dddddddd-0000-4000-8000-000000000005' AND is_active=true;
      SELECT public.publish_ai_prompt_version('dddddddd-0000-4000-8000-000000000005',
        'eeeeeeee-0000-4000-8000-000000000002','eeeeeeee-0000-4000-8000-000000000001',
        'ffffffff-0000-4000-8000-000000000001','admin@example.invalid')->>'action'='published';
      SELECT count(*)=1 FROM public.ai_prompt_versions WHERE kind='bank_parse' AND is_active=true
        AND id='dddddddd-0000-4000-8000-000000000005';
      SELECT count(*)=1 FROM public.admin_audit_log WHERE action='ai_prompt_published'
        AND metadata->>'draftRunId'='eeeeeeee-0000-4000-8000-000000000002';
      DO $probe$ BEGIN
        BEGIN
          PERFORM public.publish_ai_prompt_version('dddddddd-0000-4000-8000-000000000005',
            'eeeeeeee-0000-4000-8000-000000000002','eeeeeeee-0000-4000-8000-000000000001',
            'ffffffff-0000-4000-8000-000000000001','admin@example.invalid');
          RAISE EXCEPTION 'duplicate publication';
        EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
      END $probe$;
      ROLLBACK;`);
    expect(output.match(/^t$/gm)).toHaveLength(8);
  },
);
