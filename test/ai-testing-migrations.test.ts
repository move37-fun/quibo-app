import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { migrationSql } from "./helpers/migration-db";

const foundation =
  "supabase/migrations/20261013180000_ai_testing_foundations.sql";

it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "isolates test leads and enforces prompt/run integrity without exposing tables",
  () => {
    const output = migrationSql(`BEGIN;
      INSERT INTO public.leads(id,product,source,name,email,mobile,consent,tax_year)
      VALUES ('aaaaaaaa-0000-4000-8000-000000000001','other','fixture','Customer','customer@example.invalid','+447700900001',true,'2025/26');
      ${readFileSync("supabase/migrations/20261007170000_shared_document_inventory.sql", "utf8")}
      ${readFileSync(foundation, "utf8")}
      SELECT is_test=false FROM public.leads WHERE id='aaaaaaaa-0000-4000-8000-000000000001';
      SELECT bool_and(relrowsecurity) FROM pg_class WHERE oid IN
        ('public.ai_test_runs'::regclass,'public.ai_prompt_versions'::regclass);
      SELECT bool_and(NOT has_table_privilege(role, 'public.' || tab, 'SELECT,INSERT,UPDATE,DELETE'))
      FROM (VALUES ('anon'),('authenticated')) roles(role)
      CROSS JOIN (VALUES ('ai_test_runs'),('ai_prompt_versions')) tables(tab);
      SELECT has_table_privilege('service_role','public.ai_test_runs','SELECT,INSERT,UPDATE,DELETE')
        AND has_table_privilege('service_role','public.ai_prompt_versions','SELECT,INSERT,UPDATE,DELETE');
      INSERT INTO public.leads(id,product,source,name,email,mobile,consent,consent_method,tax_year,is_test)
      VALUES ('bbbbbbbb-0000-4000-8000-000000000001','other','admin_test','Fixture','test@example.invalid','+447700900002',false,'admin_test','2025/26',true);
      INSERT INTO public.ai_prompt_versions(id,kind,version,status,is_active,prompt_text,content_sha256,created_by)
      VALUES ('cccccccc-0000-4000-8000-000000000001','bank_parse',1,'published',true,'Parse this statement','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','admin');
      INSERT INTO public.ai_test_runs(id,test_lead_id,status,manifest,prompt_version_ids,settings_snapshot,schema_hashes,created_by)
      VALUES ('dddddddd-0000-4000-8000-000000000001','bbbbbbbb-0000-4000-8000-000000000001','running','[]','{}','{}','{}','admin');
      INSERT INTO public.document_batches(id,lead_id,intake_kind)
      VALUES ('eeeeeeee-0000-4000-8000-000000000001','bbbbbbbb-0000-4000-8000-000000000001','statement');
      INSERT INTO public.documents(id,lead_id,batch_id,document_type,file_index,storage_bucket,storage_path,name)
      VALUES ('ffffffff-0000-4000-8000-000000000001','bbbbbbbb-0000-4000-8000-000000000001',
        'eeeeeeee-0000-4000-8000-000000000001','bank',0,'bank-statements','test/one.pdf','One.pdf');
      INSERT INTO public.document_parse_attempts(document_id,document_type,outcome,model,test_run_id)
      VALUES ('ffffffff-0000-4000-8000-000000000001','bank','failed','fixture','dddddddd-0000-4000-8000-000000000001');
      INSERT INTO public.categorize_proposals(batch_id,lead_id,tax_year,merchant_key,outcome,model,test_run_id)
      VALUES ('eeeeeeee-0000-4000-8000-000000000001','bbbbbbbb-0000-4000-8000-000000000001',
        '2025/26','fixture','unplaceable','fixture','dddddddd-0000-4000-8000-000000000001');
      DO $$ BEGIN
        BEGIN
          INSERT INTO public.leads(product,source,name,email,mobile,consent,consent_method,tax_year,is_test)
          VALUES ('other','fixture','Bad test','bad-test@example.invalid','+447700900004',true,'admin_test','2025/26',true);
          RAISE EXCEPTION 'consented test lead accepted';
        EXCEPTION WHEN check_violation THEN NULL; END;
        BEGIN
          INSERT INTO public.leads(product,source,name,email,mobile,consent,consent_method,tax_year,is_test)
          VALUES ('other','fixture','Bad customer','bad-customer@example.invalid','+447700900005',false,'admin_test','2025/26',false);
          RAISE EXCEPTION 'unflagged admin test accepted';
        EXCEPTION WHEN check_violation THEN NULL; END;
        BEGIN
          INSERT INTO public.ai_test_runs(test_lead_id,status,manifest,prompt_version_ids,settings_snapshot,schema_hashes,created_by)
          VALUES ('aaaaaaaa-0000-4000-8000-000000000001','queued','[]','{}','{}','{}','admin');
          RAISE EXCEPTION 'customer run accepted';
        EXCEPTION WHEN check_violation THEN NULL; END;
        BEGIN
          INSERT INTO public.ai_test_runs(test_lead_id,status,manifest,prompt_version_ids,settings_snapshot,schema_hashes,created_by)
          VALUES ('bbbbbbbb-0000-4000-8000-000000000001','queued','[]','{}','{}','{}','admin');
          RAISE EXCEPTION 'second active run accepted';
        EXCEPTION WHEN unique_violation THEN NULL; END;
        BEGIN
          INSERT INTO public.ai_prompt_versions(kind,version,status,prompt_text,content_sha256,created_by)
          VALUES ('bank_parse',1,'draft','Other','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','admin');
          RAISE EXCEPTION 'duplicate version accepted';
        EXCEPTION WHEN unique_violation THEN NULL; END;
        BEGIN
          INSERT INTO public.ai_prompt_versions(kind,version,status,is_active,prompt_text,content_sha256,created_by)
          VALUES ('bank_parse',2,'published',true,'Other','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','admin');
          RAISE EXCEPTION 'second active publication accepted';
        EXCEPTION WHEN unique_violation THEN NULL; END;
        BEGIN
          UPDATE public.ai_prompt_versions SET prompt_text='rewritten' WHERE id='cccccccc-0000-4000-8000-000000000001';
          RAISE EXCEPTION 'published text rewritten';
        EXCEPTION WHEN check_violation THEN NULL; END;
        BEGIN
          INSERT INTO public.document_parse_attempts(document_id,document_type,outcome,model,test_run_id)
          VALUES ('ffffffff-0000-4000-8000-000000000001','bank','failed','fixture','dddddddd-0000-4000-8000-000000000099');
          RAISE EXCEPTION 'attempt with unknown run accepted';
        EXCEPTION WHEN foreign_key_violation THEN NULL; END;
        BEGIN
          INSERT INTO public.categorize_proposals(batch_id,lead_id,tax_year,merchant_key,outcome,model,test_run_id)
          VALUES ('eeeeeeee-0000-4000-8000-000000000001','bbbbbbbb-0000-4000-8000-000000000001',
            '2025/26','fixture','unplaceable','fixture','dddddddd-0000-4000-8000-000000000099');
          RAISE EXCEPTION 'proposal with unknown run accepted';
        EXCEPTION WHEN foreign_key_violation THEN NULL; END;
      END $$;
      SELECT count(*)=1 FROM public.ai_test_runs;
      SELECT count(*)=1 FROM public.ai_prompt_versions;
      SELECT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='document_parse_attempts_test_run_id_fkey')
        AND EXISTS(SELECT 1 FROM pg_constraint WHERE conname='categorize_proposals_test_run_id_fkey');
      ROLLBACK;`);
    expect(output.match(/^t$/gm)).toHaveLength(7);
  },
);
