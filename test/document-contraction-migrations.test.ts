import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { migrationSql } from "./helpers/migration-db";

const sql = (name: string) =>
  readFileSync(`supabase/migrations/${name}.sql`, "utf8");
const releaseA = () =>
  readdirSync("supabase/migrations")
    .filter((name) => name.startsWith("20261013"))
    .sort()
    .map((name) => readFileSync(`supabase/migrations/${name}`, "utf8"))
    .join("\n");
const contraction = () => sql("20261014100000_contract_document_inventory");

it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "contracts after backfill and late upload while preserving canonical processing and paid locks",
  () => {
    const output = migrationSql(`BEGIN;
    INSERT INTO public.leads(id,product,source,name,email,mobile,consent,tax_year)
      VALUES ('aaaaaaaa-1111-4111-8111-000000000001','other','fixture','Contract fixture','contract@example.invalid','+447700900111',true,'2025/26');
    INSERT INTO public.cis_documents(id,lead_id,upload_token,token_expires_at,files)
      VALUES ('bbbbbbbb-1111-4111-8111-000000000001','aaaaaaaa-1111-4111-8111-000000000001','contract-token',now()+interval '1 day',
        '[{"name":"CIS.pdf","path":"contract/cis.pdf","type":"application/pdf","size":42}]');
    INSERT INTO public.bank_statement_uploads(id,lead_id,consent,files)
      VALUES ('bbbbbbbb-1111-4111-8111-000000000001','aaaaaaaa-1111-4111-8111-000000000001',true,
        '[{"name":"Bank.pdf","path":"contract/bank.pdf","sourceType":"bank","type":"application/pdf","size":42},{"name":"Card.pdf","path":"contract/card.pdf","sourceType":"credit_card","type":"application/pdf","size":42}]');
    INSERT INTO public.bank_statement_pipeline_steps(batch_id,lead_id,step,file_index,hop,outcome,created_at,finished_at)
      VALUES ('bbbbbbbb-1111-4111-8111-000000000001','aaaaaaaa-1111-4111-8111-000000000001','parse',99,0,'succeeded',now()-interval '2 days',now()-interval '2 days');
    INSERT INTO public.cis_statement_pipeline_steps(id,document_id,lead_id,file_path,file_index,hop,outcome,reason,created_at,claimed_at,lease_expires_at)
      VALUES ('dddddddd-1111-4111-8111-000000000001','bbbbbbbb-1111-4111-8111-000000000001','aaaaaaaa-1111-4111-8111-000000000001','contract/cis.pdf',0,1,'claimed','abandoned fixture',now()-interval '2 days',now()-interval '2 days',now()-interval '1 day');
    INSERT INTO public.bank_statement_pipeline_queue(batch_id,state,next_attempt_at,give_up_at)
      VALUES ('bbbbbbbb-1111-4111-8111-000000000001','pending',now()-interval '2 days',now()-interval '1 day');
    ${sql("20261008110000_reuse_document_readings")}
    ${sql("20261007170000_shared_document_inventory")}
    ${sql("20261007180000_document_inventory_backfill")}
    ${sql("20261008160000_paid_return_revisions")}
    ${releaseA()}
    SELECT public.commit_canonical_document_upload('customer_token','aaaaaaaa-1111-4111-8111-000000000001','bank-statements','cccccccc-1111-4111-8111-000000000001','contract-token',
      '[{"name":"Late.pdf","path":"contract/late.pdf","sourceType":"bank","type":"application/pdf","size":42,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]','{"consent":true,"consent_at":"2026-10-13T10:00:00Z"}') IS NOT NULL;
    ${sql("20261014090000_canonical_return_revision_sources")}
    INSERT INTO public.admin_audit_log(actor_id,action,subject_type,subject_id,metadata)
      VALUES ('ffffffff-1111-4111-8111-000000000001','document_schema_cutover_verified','table','document_inventory',
        '{"identityContract":"v2","workerCommit":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}');
    ${contraction()}
    SELECT count(*)=4 FROM public.documents WHERE lead_id='aaaaaaaa-1111-4111-8111-000000000001';
    SELECT count(*)=1 AND bool_and(historical AND document_id IS NULL AND file_index=99)
      FROM public.document_pipeline_steps WHERE lead_id='aaaaaaaa-1111-4111-8111-000000000001' AND step='bank_parse';
    SELECT count(*)=1 AND bool_and(historical AND outcome='expired' AND document_id IS NOT NULL AND file_path='contract/cis.pdf' AND detail='abandoned fixture') FROM public.document_pipeline_steps WHERE step='cis_parse' AND lead_id='aaaaaaaa-1111-4111-8111-000000000001';
    SELECT state='blocked' FROM public.document_pipeline_queue WHERE batch_id IN
      (SELECT batch_id FROM public.documents WHERE storage_path='contract/bank.pdf');
    SELECT NOT EXISTS(SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name IN
      ('cis_documents','bank_statement_uploads','parsed_statements','parsed_cis_statements','document_migration_map','document_migration_issues','bank_statement_pipeline_steps','bank_statement_pipeline_queue','bank_statement_parse_retries','cis_statement_pipeline_steps'));
    SELECT NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='upload_links' AND column_name='employer_ref_encrypted');
    SELECT NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='document_batches' AND column_name='manifest_locked');
    SELECT public.claim_canonical_upload_identity('contract-token','Fixture Customer','1990-05-14','12 Example Street','LS1 4DY','07123456789','fixture-key') IS NOT NULL;
    INSERT INTO public.document_parse_attempts(document_id,document_type,lead_id,outcome,recon_code,parsed,model)
      SELECT id,document_type,lead_id,'failed','invalid_response','{}','fixture' FROM public.documents WHERE storage_path='contract/late.pdf';
    SELECT public.request_canonical_bank_parse_retry((SELECT id FROM public.documents WHERE storage_path='contract/late.pdf'),'cccccccc-1111-4111-8111-000000000001','aaaaaaaa-1111-4111-8111-000000000001')->>'ok'='true';
    SELECT public.claim_canonical_bank_pipeline_step('cccccccc-1111-4111-8111-000000000001','parse',
      (SELECT id FROM public.documents WHERE storage_path='contract/late.pdf'),0,0)->>'kind'='claimed';
    INSERT INTO public.document_parse_attempts(document_id,document_type,lead_id,outcome,parsed,model)
      SELECT id,document_type,lead_id,'reconciled','{}','fixture' FROM public.documents WHERE storage_path IN ('contract/bank.pdf','contract/card.pdf','contract/cis.pdf');
    SELECT count(*)=3 AND count(DISTINCT document_type)=3 FROM public.document_parse_attempts WHERE outcome='reconciled';
    SELECT public.list_documents_page('aaaaaaaa-1111-4111-8111-000000000001',null,'Bank','name',true,0,50)->>'total'='1';
    SELECT public.remove_canonical_customer_document('aaaaaaaa-1111-4111-8111-000000000001','bank-statements',
      (SELECT batch_id FROM public.documents WHERE storage_path='contract/bank.pdf'),'contract/bank.pdf') IS NOT NULL;
    SELECT count(*)=1 FROM public.document_parse_attempts WHERE document_id=(SELECT id FROM public.documents WHERE storage_path='contract/bank.pdf');
    INSERT INTO public.payments(lead_id,stripe_customer_id,status) VALUES ('aaaaaaaa-1111-4111-8111-000000000001','cus_contract_fixture','succeeded');
    DO $$ BEGIN
      BEGIN
        PERFORM public.remove_canonical_customer_document('aaaaaaaa-1111-4111-8111-000000000001','bank-statements','cccccccc-1111-4111-8111-000000000001','contract/late.pdf');
        RAISE EXCEPTION 'paid case modified';
      EXCEPTION WHEN OTHERS THEN IF SQLERRM='paid case modified' THEN RAISE; END IF; END;
    END $$;
    SELECT NOT has_function_privilege('anon','public.list_documents_page(uuid,text,text,text,boolean,integer,integer)','EXECUTE')
      AND NOT has_function_privilege('authenticated','public.claim_canonical_upload_identity(text,text,text,text,text,text,text)','EXECUTE');
    ROLLBACK;`);
    expect(output.match(/^t$/gm)).toHaveLength(16);
  },
);

it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "refuses contraction without verified target Worker evidence",
  () => {
    expect(() =>
      migrationSql(`BEGIN;
      ${sql("20261007170000_shared_document_inventory")}
      ${sql("20261007180000_document_inventory_backfill")}
      ${releaseA()}
      ${contraction()}
      ROLLBACK;`),
    ).toThrow(/Verify canonical identity-v2 Worker before contraction/);
  },
);

it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "applies contraction atomically without a caller transaction block",
  () => {
    const database = `quibo_contract_${randomUUID().replaceAll("-", "")}`;
    migrationSql(`CREATE DATABASE ${database} TEMPLATE template0;`);
    try {
      const baseline = execFileSync(
        "docker",
        [
          "exec",
          "supabase_db_quibo-admin-records",
          "pg_dump",
          "-U",
          "postgres",
          "-d",
          "postgres",
          "--no-owner",
          "--no-privileges",
          "--schema=public",
          "--schema=auth",
          "--schema=storage",
          "--schema=extensions",
        ],
        { encoding: "utf8" },
      );
      const output = migrationSql(String.raw`\connect ${database}
        DROP SCHEMA public CASCADE;
        ${baseline}
        ${sql("20261008110000_reuse_document_readings")}
        ${sql("20261007170000_shared_document_inventory")}
        ${sql("20261007180000_document_inventory_backfill")}
        ${sql("20261008160000_paid_return_revisions")}
        ${releaseA()}
        ${sql("20261014090000_canonical_return_revision_sources")}
        INSERT INTO public.admin_audit_log(actor_id,action,subject_type,subject_id,metadata)
          VALUES ('ffffffff-1111-4111-8111-000000000001','document_schema_cutover_verified','table','document_inventory',
            '{"identityContract":"v2","workerCommit":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}');
        ${contraction()}
        SELECT to_regclass('public.bank_statement_uploads') IS NULL;
      `);
      expect(output.trim().endsWith("t")).toBe(true);
    } finally {
      migrationSql(`DROP DATABASE ${database} WITH (FORCE);`);
    }
  },
);
