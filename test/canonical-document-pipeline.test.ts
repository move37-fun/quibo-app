import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { migrationSql } from "./helpers/migration-db";

const schema = readFileSync(
  "supabase/migrations/20261007170000_shared_document_inventory.sql",
  "utf8",
);
const backfill = readFileSync(
  "supabase/migrations/20261007180000_document_inventory_backfill.sql",
  "utf8",
);
const pipeline = () =>
  readFileSync(
    "supabase/migrations/20261013160000_canonical_document_pipeline.sql",
    "utf8",
  );

it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "claims canonical bank files exclusively, releases expired leases, and skips completed parses",
  () => {
    const output = migrationSql(`BEGIN;
    INSERT INTO public.leads(id,product,source,name,email,mobile,consent,tax_year)
    VALUES ('cccccccc-0000-4000-8000-000000000001','other','fixture','Fixture','claim@example.invalid','+447700900003',true,'2025/26');
    ${schema}
    ${backfill}
    INSERT INTO public.document_batches(id,lead_id,intake_kind,consent_at)
    VALUES ('bbbbbbbb-0000-4000-8000-000000000001','cccccccc-0000-4000-8000-000000000001','statement',now());
    INSERT INTO public.documents(id,lead_id,batch_id,document_type,file_index,storage_bucket,storage_path,name)
    VALUES ('dddddddd-0000-4000-8000-000000000001','cccccccc-0000-4000-8000-000000000001','bbbbbbbb-0000-4000-8000-000000000001','bank',0,'bank-statements','lead/bank.pdf','bank.pdf');
    ${pipeline()}
    SELECT public.claim_canonical_bank_pipeline_step('bbbbbbbb-0000-4000-8000-000000000001','parse','dddddddd-0000-4000-8000-000000000001',0,0)->>'kind';
    SELECT public.claim_canonical_bank_pipeline_step('bbbbbbbb-0000-4000-8000-000000000001','parse','dddddddd-0000-4000-8000-000000000001',0,0)->>'kind';
    UPDATE public.document_pipeline_steps SET lease_expires_at=now()-interval '1 minute' WHERE step='bank_parse';
    SELECT public.claim_canonical_bank_pipeline_step('bbbbbbbb-0000-4000-8000-000000000001','parse','dddddddd-0000-4000-8000-000000000001',0,1)->>'kind';
    SELECT count(*)=1 FROM public.document_pipeline_steps WHERE step='bank_parse' AND outcome='claimed';
    INSERT INTO public.document_parse_attempts(document_id,document_type,outcome,model)
    VALUES ('dddddddd-0000-4000-8000-000000000001','bank','reconciled','fixture');
    SELECT public.claim_canonical_bank_pipeline_step('bbbbbbbb-0000-4000-8000-000000000001','parse','dddddddd-0000-4000-8000-000000000001',0,2)->>'kind';
    ROLLBACK;`);
    expect(output.match(/^(claimed|already_claimed|t)$/gm)).toEqual([
      "claimed",
      "already_claimed",
      "claimed",
      "t",
      "already_claimed",
    ]);
  },
);

it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "refuses paid-case and unreadable canonical claims",
  () => {
    const output = migrationSql(`BEGIN;
    INSERT INTO public.leads(id,product,source,name,email,mobile,consent,tax_year)
    VALUES ('cccccccc-0000-4000-8000-000000000001','other','fixture','Fixture','lock@example.invalid','+447700900003',true,'2025/26');
    ${schema}
    ${backfill}
    INSERT INTO public.document_batches(id,lead_id,intake_kind,consent_at)
    VALUES ('bbbbbbbb-0000-4000-8000-000000000001','cccccccc-0000-4000-8000-000000000001','statement',now());
    INSERT INTO public.documents(id,lead_id,batch_id,document_type,file_index,storage_bucket,storage_path,name)
    VALUES ('dddddddd-0000-4000-8000-000000000001','cccccccc-0000-4000-8000-000000000001','bbbbbbbb-0000-4000-8000-000000000001','credit_card',0,'bank-statements','lead/card.pdf','card.pdf');
    ${pipeline()}
    SELECT public.claim_canonical_bank_pipeline_step('ffffffff-0000-4000-8000-000000000001','parse','dddddddd-0000-4000-8000-000000000001',0,0)->>'kind';
    INSERT INTO public.payments(lead_id,stripe_customer_id,status)
    VALUES ('cccccccc-0000-4000-8000-000000000001','cus_fixture','succeeded');
    SELECT public.claim_canonical_bank_pipeline_step('bbbbbbbb-0000-4000-8000-000000000001','parse','dddddddd-0000-4000-8000-000000000001',0,0)->>'kind';
    SELECT count(*)=0 FROM public.document_pipeline_steps;
    ROLLBACK;`);
    expect(output.match(/^(unavailable|blocked|t)$/gm)).toEqual([
      "unavailable",
      "blocked",
      "t",
    ]);
  },
);

it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "claims CIS by stable file identity and prevents duplicate sends after reconciliation",
  () => {
    const output = migrationSql(`BEGIN;
    INSERT INTO public.leads(id,product,source,name,email,mobile,consent,tax_year)
    VALUES ('cccccccc-0000-4000-8000-000000000001','other','fixture','Fixture','cis-claim@example.invalid','+447700900003',true,'2025/26');
    ${schema}
    ${backfill}
    INSERT INTO public.upload_links(id,lead_id,upload_token,token_expires_at)
    VALUES ('aaaaaaaa-0000-4000-8000-000000000001','cccccccc-0000-4000-8000-000000000001','cis-token',now()+interval '1 day');
    INSERT INTO public.document_batches(id,lead_id,upload_link_id,intake_kind,consent_at)
    VALUES ('bbbbbbbb-0000-4000-8000-000000000001','cccccccc-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000001','cis',now());
    INSERT INTO public.documents(id,lead_id,batch_id,document_type,file_index,storage_bucket,storage_path,name)
    VALUES ('dddddddd-0000-4000-8000-000000000001','cccccccc-0000-4000-8000-000000000001','bbbbbbbb-0000-4000-8000-000000000001','cis',0,'cis-statements','lead/tok/cis.pdf','cis.pdf');
    ${pipeline()}
    SELECT public.claim_canonical_cis_pipeline_file('aaaaaaaa-0000-4000-8000-000000000001','dddddddd-0000-4000-8000-000000000001',0,0)->>'kind';
    SELECT public.claim_canonical_cis_pipeline_file('aaaaaaaa-0000-4000-8000-000000000001','dddddddd-0000-4000-8000-000000000001',0,0)->>'kind';
    UPDATE public.document_pipeline_steps SET lease_expires_at=now()-interval '1 minute' WHERE step='cis_parse';
    SELECT public.claim_canonical_cis_pipeline_file('aaaaaaaa-0000-4000-8000-000000000001','dddddddd-0000-4000-8000-000000000001',0,1)->>'kind';
    INSERT INTO public.document_parse_attempts(document_id,document_type,outcome,model)
    VALUES ('dddddddd-0000-4000-8000-000000000001','cis','reconciled','fixture');
    SELECT public.claim_canonical_cis_pipeline_file('aaaaaaaa-0000-4000-8000-000000000001','dddddddd-0000-4000-8000-000000000001',0,2)->>'kind';
    SELECT count(*)=0 FROM public.cis_statement_pipeline_steps;
    ROLLBACK;`);
    expect(output.match(/^(claimed|busy|blocked|t)$/gm)).toEqual([
      "claimed",
      "busy",
      "claimed",
      "blocked",
      "t",
    ]);
  },
);
