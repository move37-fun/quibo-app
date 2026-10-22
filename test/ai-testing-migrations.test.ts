import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { seedPromptTemplate } from "@/lib/ai-testing/prompt-template";
import { PROMPT_KINDS } from "@/lib/ai-testing/types";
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

it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "seeds byte-equivalent prompts and pins a live batch across publication",
  () => {
    const hashes = PROMPT_KINDS.map(
      (kind) =>
        `('${kind}','${createHash("sha256").update(seedPromptTemplate(kind)).digest("hex")}')`,
    ).join(",");
    const output = migrationSql(`BEGIN;
      INSERT INTO public.leads(id,product,source,name,email,mobile,consent,tax_year)
      VALUES ('aaaaaaaa-0000-4000-8000-000000000001','other','fixture','Customer','customer@example.invalid','+447700900001',true,'2025/26');
      ${readFileSync("supabase/migrations/20261007170000_shared_document_inventory.sql", "utf8")}
      ${readFileSync(foundation, "utf8")}
      ${readFileSync("supabase/migrations/20261013200000_ai_prompt_seed_and_pin.sql", "utf8")}
      INSERT INTO public.document_batches(id,lead_id,intake_kind)
      VALUES ('bbbbbbbb-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000001','statement');
      SELECT count(*)=4 FROM public.ai_prompt_versions v JOIN (VALUES ${hashes}) expected(kind,hash)
        ON v.kind=expected.kind AND v.content_sha256=expected.hash
        WHERE v.version=1 AND v.is_active=true;
      CREATE TEMP TABLE first_pin AS SELECT public.pin_live_prompt_versions('bbbbbbbb-0000-4000-8000-000000000001') AS ids;
      UPDATE public.ai_prompt_versions SET is_active=false WHERE kind='bank_parse';
      INSERT INTO public.ai_prompt_versions(kind,version,status,is_active,prompt_text,content_sha256,created_by)
      VALUES ('bank_parse',2,'published',true,'Updated','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','admin');
      SELECT (SELECT ids FROM first_pin)=public.pin_live_prompt_versions('bbbbbbbb-0000-4000-8000-000000000001');
      SELECT prompt_version_ids=(SELECT ids FROM first_pin) FROM public.document_batches
        WHERE id='bbbbbbbb-0000-4000-8000-000000000001';
      UPDATE public.ai_prompt_versions SET is_active=false WHERE kind='cis_parse';
      INSERT INTO public.document_batches(id,lead_id,intake_kind)
      VALUES ('cccccccc-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000001','cis');
      DO $$ BEGIN
        BEGIN
          PERFORM public.pin_live_prompt_versions('cccccccc-0000-4000-8000-000000000001');
          RAISE EXCEPTION 'incomplete active set accepted';
        EXCEPTION WHEN raise_exception THEN
          IF SQLERRM='incomplete active set accepted' THEN RAISE; END IF;
        END;
      END $$;
      ROLLBACK;`);
    expect(output.match(/^t$/gm)).toHaveLength(3);
  },
);

it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "commits mixed test PDFs only for test leads, with no customer token or consent",
  () => {
    const output = migrationSql(`BEGIN;
      INSERT INTO public.leads(id,product,source,name,email,mobile,consent,tax_year)
      VALUES ('aaaaaaaa-0000-4000-8000-000000000001','other','fixture','Customer','customer@example.invalid','+447700900001',true,'2025/26');
      ${readFileSync("supabase/migrations/20261007170000_shared_document_inventory.sql", "utf8")}
      ${readFileSync(foundation, "utf8")}
      ${readFileSync("supabase/migrations/20261013160000_canonical_document_pipeline.sql", "utf8")}
      ${readFileSync("supabase/migrations/20261013190000_admin_test_document_upload.sql", "utf8")}
      INSERT INTO public.leads(id,product,source,name,email,mobile,consent,consent_method,tax_year,is_test)
      VALUES ('bbbbbbbb-0000-4000-8000-000000000001','other','admin_test','Fixture','test@example.invalid','test-bbb',false,'admin_test','2025/26',true);
      DO $$ BEGIN
        BEGIN
          INSERT INTO public.upload_links(lead_id,upload_token,token_expires_at)
          VALUES ('bbbbbbbb-0000-4000-8000-000000000001','forbidden',now()+interval '1 day');
          RAISE EXCEPTION 'test link accepted';
        EXCEPTION WHEN check_violation THEN NULL; END;
        BEGIN
          INSERT INTO public.payments(lead_id,stripe_customer_id)
          VALUES ('bbbbbbbb-0000-4000-8000-000000000001','cus_forbidden');
          RAISE EXCEPTION 'test payment accepted';
        EXCEPTION WHEN check_violation THEN NULL; END;
        BEGIN
          INSERT INTO public.document_batches(lead_id,intake_kind,consent,consent_at)
          VALUES ('bbbbbbbb-0000-4000-8000-000000000001','statement',true,now());
          RAISE EXCEPTION 'customer upload against test case accepted';
        EXCEPTION WHEN check_violation THEN NULL; END;
        BEGIN
          PERFORM public.commit_admin_test_document_upload('aaaaaaaa-0000-4000-8000-000000000001',
            'bank-statements','cccccccc-0000-4000-8000-000000000001',
            '[{"name":"Customer.pdf","path":"test/aaaaaaaa-0000-4000-8000-000000000001/customer.pdf","type":"application/pdf","size":42,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","sourceType":"bank"}]');
          RAISE EXCEPTION 'customer case accepted';
        EXCEPTION WHEN SQLSTATE 'PT404' THEN NULL; END;
      END $$;
      SELECT (public.commit_admin_test_document_upload('bbbbbbbb-0000-4000-8000-000000000001',
        'bank-statements','cccccccc-0000-4000-8000-000000000001',
        '[{"name":"Bank.pdf","path":"test/bbbbbbbb-0000-4000-8000-000000000001/one/bank.pdf","type":"application/pdf","size":42,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","sourceType":"bank"},
          {"name":"Card.pdf","path":"test/bbbbbbbb-0000-4000-8000-000000000001/one/card.pdf","type":"application/pdf","size":42,"sha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","sourceType":"credit_card"}]')->>'acceptedCount')::integer=2;
      SELECT (public.commit_admin_test_document_upload('bbbbbbbb-0000-4000-8000-000000000001',
        'cis-statements','dddddddd-0000-4000-8000-000000000001',
        '[{"name":"CIS.pdf","path":"test/bbbbbbbb-0000-4000-8000-000000000001/two/cis.pdf","type":"application/pdf","size":42,"sha256":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"}]')->>'acceptedCount')::integer=1;
      SELECT (public.commit_admin_test_document_upload('bbbbbbbb-0000-4000-8000-000000000001',
        'bank-statements','eeeeeeee-0000-4000-8000-000000000001',
        '[{"name":"Later.pdf","path":"test/bbbbbbbb-0000-4000-8000-000000000001/three/later.pdf","type":"application/pdf","size":42,"sha256":"dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd","sourceType":"bank"}]')->>'acceptedCount')::integer=1;
      SELECT (public.commit_admin_test_document_upload('bbbbbbbb-0000-4000-8000-000000000001',
        'bank-statements','ffffffff-0000-4000-8000-000000000001',
        '[{"name":"Duplicate.pdf","path":"test/bbbbbbbb-0000-4000-8000-000000000001/four/duplicate.pdf","type":"application/pdf","size":42,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","sourceType":"bank"}]')->>'acceptedCount')::integer=0;
      SELECT count(*)=4 FROM public.documents WHERE lead_id='bbbbbbbb-0000-4000-8000-000000000001';
      SELECT count(*)=3 AND bool_and(upload_link_id IS NULL AND consent IS NULL AND consent_at IS NULL
        AND bank_account_id IS NULL AND card_account_id IS NULL) FROM public.document_batches
        WHERE lead_id='bbbbbbbb-0000-4000-8000-000000000001';
      SELECT count(*)=0 FROM public.upload_links WHERE lead_id='bbbbbbbb-0000-4000-8000-000000000001';
      SELECT count(*)=0 FROM public.document_pipeline_queue WHERE batch_id IN
        (SELECT id FROM public.document_batches WHERE lead_id='bbbbbbbb-0000-4000-8000-000000000001');
      ROLLBACK;`);
    expect(output.match(/^t$/gm)).toHaveLength(8);
  },
);

it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "pins complete test manifests and rejects customer or concurrent runs",
  () => {
    const output = migrationSql(`BEGIN;
      INSERT INTO public.leads(id,product,source,name,email,mobile,consent,tax_year)
      VALUES ('aaaaaaaa-0000-4000-8000-000000000001','other','fixture','Customer','customer@example.invalid','+447700900001',true,'2025/26');
      ${readFileSync("supabase/migrations/20261007170000_shared_document_inventory.sql", "utf8")}
      ${readFileSync(foundation, "utf8")}
      ${readFileSync("supabase/migrations/20261013200000_ai_prompt_seed_and_pin.sql", "utf8")}
      ${readFileSync("supabase/migrations/20261013210000_ai_test_run_execution.sql", "utf8")}
      ${readFileSync("supabase/migrations/20261013220000_ai_test_results.sql", "utf8")}
      ${readFileSync("supabase/migrations/20261013235500_ai_test_full_year_runs.sql", "utf8")}
      INSERT INTO public.leads(id,product,source,name,email,mobile,consent,consent_method,tax_year,is_test)
      VALUES ('bbbbbbbb-0000-4000-8000-000000000001','other','admin_test','Fixture','test@example.invalid','+447700900002',false,'admin_test','2025/26',true);
      INSERT INTO public.document_batches(id,lead_id,intake_kind)
      VALUES ('cccccccc-0000-4000-8000-000000000001','bbbbbbbb-0000-4000-8000-000000000001','statement');
      INSERT INTO public.documents(id,lead_id,batch_id,document_type,file_index,storage_bucket,storage_path,name,mime_type,size_bytes,sha256)
      VALUES
      ('dddddddd-0000-4000-8000-000000000001','bbbbbbbb-0000-4000-8000-000000000001','cccccccc-0000-4000-8000-000000000001','bank',0,'bank-statements','test/bbbbbbbb-0000-4000-8000-000000000001/one.pdf','One.pdf','application/pdf',42,repeat('a',64)),
      ('eeeeeeee-0000-4000-8000-000000000001','bbbbbbbb-0000-4000-8000-000000000001','cccccccc-0000-4000-8000-000000000001','credit_card',1,'bank-statements','test/bbbbbbbb-0000-4000-8000-000000000001/two.pdf','Two.pdf','application/pdf',42,repeat('b',64));
      DO $$ BEGIN
        BEGIN
          PERFORM public.start_admin_ai_test_run('aaaaaaaa-0000-4000-8000-000000000001',
            array['dddddddd-0000-4000-8000-000000000001'::uuid,'eeeeeeee-0000-4000-8000-000000000001'::uuid],null,'admin','{}','{}');
          RAISE EXCEPTION 'customer case accepted';
        EXCEPTION WHEN SQLSTATE 'PT404' THEN NULL; END;
        BEGIN
          PERFORM public.start_admin_ai_test_run('bbbbbbbb-0000-4000-8000-000000000001',
            array['dddddddd-0000-4000-8000-000000000001'::uuid],null,'admin','{}','{}');
          RAISE EXCEPTION 'partial batch accepted';
        EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
      END $$;
      SELECT public.start_admin_ai_test_run('bbbbbbbb-0000-4000-8000-000000000001',
        array['dddddddd-0000-4000-8000-000000000001'::uuid,'eeeeeeee-0000-4000-8000-000000000001'::uuid],
        null,'admin','{}','{}') IS NOT NULL;
      SELECT jsonb_array_length(manifest)=2 AND settings_snapshot->>'taxYear'='2025/26'
        FROM public.ai_test_runs WHERE test_lead_id='bbbbbbbb-0000-4000-8000-000000000001';
      DO $$ BEGIN
        BEGIN
          PERFORM public.start_admin_ai_test_run('bbbbbbbb-0000-4000-8000-000000000001',
            array['dddddddd-0000-4000-8000-000000000001'::uuid,'eeeeeeee-0000-4000-8000-000000000001'::uuid],null,'admin','{}','{}');
          RAISE EXCEPTION 'concurrent run accepted';
        EXCEPTION WHEN unique_violation THEN NULL; END;
      END $$;
      DO $$ DECLARE v_run uuid; v_token uuid := gen_random_uuid(); BEGIN
        SELECT id INTO v_run FROM public.ai_test_runs
          WHERE test_lead_id='bbbbbbbb-0000-4000-8000-000000000001';
        BEGIN
          INSERT INTO public.document_parse_attempts(document_id,document_type,outcome,model)
          VALUES ('dddddddd-0000-4000-8000-000000000001','bank','failed','fixture');
          RAISE EXCEPTION 'unscoped test attempt accepted';
        EXCEPTION WHEN check_violation THEN NULL; END;
        IF NOT public.claim_admin_ai_test_step(v_run,v_token) THEN RAISE EXCEPTION 'lease failed'; END IF;
        IF NOT public.append_admin_ai_test_snapshot(v_run,v_token,'{"kind":"bank_parse","blocks":[]}')
          THEN RAISE EXCEPTION 'snapshot failed'; END IF;
        INSERT INTO public.document_parse_attempts(document_id,document_type,outcome,model,test_run_id)
        VALUES ('dddddddd-0000-4000-8000-000000000001','bank','failed','fixture',v_run);
        INSERT INTO public.categorize_proposals(batch_id,lead_id,tax_year,merchant_key,outcome,model,
          test_run_id,model_category,model_confidence,model_reason,code_override)
        VALUES ('cccccccc-0000-4000-8000-000000000001','bbbbbbbb-0000-4000-8000-000000000001',
          '2025/26','parking fine','never_allowable','fixture',v_run,
          'tools_and_equipment','high','Trade tool merchant.','never_allowable');
        IF NOT public.finish_admin_ai_test_step(v_run,v_token,
          '{"kind":"parse","documentId":"dddddddd-0000-4000-8000-000000000001","outcome":"failed"}',
          'completed') THEN RAISE EXCEPTION 'finish failed'; END IF;
      END $$;
      SELECT jsonb_array_length(request_snapshots)=1 AND jsonb_array_length(step_results)=1
        AND worker_lease_token IS NULL AND status='completed'
        FROM public.ai_test_runs WHERE test_lead_id='bbbbbbbb-0000-4000-8000-000000000001';
      SELECT model_category='tools_and_equipment' AND code_override='never_allowable'
        FROM public.categorize_proposals WHERE test_run_id IS NOT NULL;
      SELECT public.start_admin_ai_test_run('bbbbbbbb-0000-4000-8000-000000000001',
        array['dddddddd-0000-4000-8000-000000000001'::uuid,'eeeeeeee-0000-4000-8000-000000000001'::uuid],
        null,'admin','{}','{}') IS NOT NULL;
      UPDATE public.ai_test_runs SET status='completed' WHERE test_lead_id='bbbbbbbb-0000-4000-8000-000000000001';
      INSERT INTO public.documents(lead_id,batch_id,document_type,file_index,storage_bucket,storage_path,name,mime_type,size_bytes,sha256)
      SELECT 'bbbbbbbb-0000-4000-8000-000000000001','cccccccc-0000-4000-8000-000000000001',
        CASE WHEN n%2=0 THEN 'bank' ELSE 'credit_card' END,n,'bank-statements',
        'test/bbbbbbbb-0000-4000-8000-000000000001/year-'||n||'.pdf','Year.pdf','application/pdf',42,md5(n::text)||md5(n::text)
      FROM generate_series(2,25) n;
      SELECT public.start_admin_ai_test_run('bbbbbbbb-0000-4000-8000-000000000001',
        (SELECT array_agg(id) FROM public.documents WHERE batch_id='cccccccc-0000-4000-8000-000000000001'),null,'admin','{}','{}') IS NOT NULL;
      SELECT jsonb_array_length(manifest)=26 FROM public.ai_test_runs WHERE status='queued' AND test_lead_id='bbbbbbbb-0000-4000-8000-000000000001';
      SELECT NOT has_function_privilege('authenticated',
        'public.start_admin_ai_test_run(uuid,uuid[],uuid,text,jsonb,jsonb)','EXECUTE');
      ROLLBACK;`);
    expect(output.match(/^t$/gm)).toHaveLength(8);
  },
);
