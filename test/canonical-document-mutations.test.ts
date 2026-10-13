import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { migrationSql } from "./helpers/migration-db";

const sql = (name: string) =>
  readFileSync(`supabase/migrations/${name}.sql`, "utf8");

it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "removes one canonical file while retaining the sibling's ID and parse evidence",
  () => {
    const output = migrationSql(`BEGIN;
      INSERT INTO public.leads(id,product,source,name,email,mobile,consent,tax_year)
      VALUES ('cccccccc-0000-4000-8000-000000000001','other','fixture','Fixture','removal@example.invalid','+447700900003',true,'2025/26');
      ${sql("20261007170000_shared_document_inventory")}
      ${sql("20261007180000_document_inventory_backfill")}
      ${sql("20261013150000_canonical_document_upload")}
      ${sql("20261013160000_canonical_document_pipeline")}
      ${sql("20261013170000_canonical_document_mutations")}
      SELECT position('document_inventory_compatibility' in pg_get_functiondef(
        'public.list_documents_page(uuid,text,text,text,boolean,integer,integer)'::regprocedure))=0;
      SELECT public.commit_canonical_document_upload('customer_session',
        'cccccccc-0000-4000-8000-000000000001','bank-statements',
        'bbbbbbbb-0000-4000-8000-000000000001',null,
        '[{"name":"a.pdf","path":"lead/a.pdf","type":"application/pdf","size":42,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","sourceType":"bank"},{"name":"b.pdf","path":"lead/b.pdf","type":"application/pdf","size":43,"sha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","sourceType":"credit_card"}]',
        '{"consent_at":"2026-10-13T12:00:00Z"}');
      INSERT INTO public.document_parse_attempts(document_id,document_type,lead_id,outcome,model)
        SELECT id,document_type,lead_id,'reconciled','fixture' FROM public.documents WHERE storage_path='lead/b.pdf';
      SELECT public.remove_canonical_customer_document(
        'cccccccc-0000-4000-8000-000000000001','bank-statements',
        'bbbbbbbb-0000-4000-8000-000000000001','lead/a.pdf');
      SELECT count(*)=1 FROM public.documents WHERE storage_path='lead/a.pdf' AND removed_at IS NOT NULL;
      SELECT count(*)=1 AND min(file_index)=0 FROM public.documents
        WHERE storage_path='lead/b.pdf' AND removed_at IS NULL
          AND batch_id<>'bbbbbbbb-0000-4000-8000-000000000001';
      SELECT count(*)=1 FROM public.document_parse_attempts a JOIN public.documents d ON d.id=a.document_id
        WHERE d.storage_path='lead/b.pdf' AND d.removed_at IS NULL;
      SELECT count(*)=1 FROM public.document_pipeline_queue WHERE batch_id='bbbbbbbb-0000-4000-8000-000000000001'
        AND state='blocked' AND reason='batch_superseded';
      INSERT INTO public.payments(lead_id,stripe_customer_id,status)
        VALUES ('cccccccc-0000-4000-8000-000000000001','cus_fixture','succeeded');
      DO $$ BEGIN
        BEGIN
          PERFORM public.remove_canonical_customer_document(
            'cccccccc-0000-4000-8000-000000000001','bank-statements',
            (SELECT id FROM public.document_batches WHERE intake_kind='statement' AND superseded_at IS NULL),
            'lead/b.pdf');
          RAISE EXCEPTION 'paid removal accepted';
        EXCEPTION WHEN OTHERS THEN
          IF SQLERRM <> 'Return already authorised' THEN RAISE; END IF;
        END;
      END $$;
      SELECT count(*)=1 FROM public.documents WHERE storage_path='lead/b.pdf' AND removed_at IS NULL;
      SELECT count(*)=0 FROM public.bank_statement_uploads;
      ROLLBACK;`);
    expect(output.match(/^t$/gm)).toHaveLength(7);
  },
);

it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "allows one retry for a failed canonical file ID",
  () => {
    const output = migrationSql(`BEGIN;
      INSERT INTO public.leads(id,product,source,name,email,mobile,consent,tax_year)
      VALUES ('cccccccc-0000-4000-8000-000000000001','other','fixture','Fixture','retry@example.invalid','+447700900003',true,'2025/26');
      ${sql("20261007170000_shared_document_inventory")}
      ${sql("20261007180000_document_inventory_backfill")}
      ${sql("20261013150000_canonical_document_upload")}
      ${sql("20261013160000_canonical_document_pipeline")}
      ${sql("20261013170000_canonical_document_mutations")}
      SELECT public.commit_canonical_document_upload('customer_session',
        'cccccccc-0000-4000-8000-000000000001','bank-statements',
        'bbbbbbbb-0000-4000-8000-000000000001',null,
        '[{"name":"a.pdf","path":"lead/a.pdf","type":"application/pdf","size":42,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","sourceType":"bank"}]',
        '{"consent_at":"2026-10-13T12:00:00Z"}');
      INSERT INTO public.document_parse_attempts(document_id,document_type,lead_id,outcome,recon_code,model)
        SELECT id,document_type,lead_id,'failed','invalid_response','fixture' FROM public.documents;
      SELECT (public.request_canonical_bank_parse_retry(
        (SELECT id FROM public.documents WHERE storage_path='lead/a.pdf'),
        'bbbbbbbb-0000-4000-8000-000000000001',
        'cccccccc-0000-4000-8000-000000000001')->>'ok')::boolean;
      SELECT count(*)=1 FROM public.document_parse_retries;
      UPDATE public.document_parse_retries SET claimed_at=now();
      SELECT NOT (public.request_canonical_bank_parse_retry(
        (SELECT id FROM public.documents WHERE storage_path='lead/a.pdf'),
        'bbbbbbbb-0000-4000-8000-000000000001',
        'cccccccc-0000-4000-8000-000000000001')->>'ok')::boolean;
      ROLLBACK;`);
    expect(output.match(/^t$/gm)).toHaveLength(3);
  },
);

it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "removes a CIS file by canonical upload-link group without spending the link",
  () => {
    const output = migrationSql(`BEGIN;
      INSERT INTO public.leads(id,product,source,name,email,mobile,consent,tax_year)
      VALUES ('cccccccc-0000-4000-8000-000000000001','other','fixture','Fixture','cis-removal@example.invalid','+447700900003',true,'2025/26');
      ${sql("20261007170000_shared_document_inventory")}
      ${sql("20261007180000_document_inventory_backfill")}
      ${sql("20261013150000_canonical_document_upload")}
      ${sql("20261013160000_canonical_document_pipeline")}
      ${sql("20261013170000_canonical_document_mutations")}
      INSERT INTO public.upload_links(id,lead_id,upload_token,token_expires_at)
      VALUES ('aaaaaaaa-0000-4000-8000-000000000001','cccccccc-0000-4000-8000-000000000001','cis-token',now()+interval '1 day');
      SELECT public.commit_canonical_document_upload('customer_token',
        'cccccccc-0000-4000-8000-000000000001','cis-statements',
        'bbbbbbbb-0000-4000-8000-000000000001','cis-token',
        '[{"name":"cis.pdf","path":"lead/cis.pdf","type":"application/pdf","size":42,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]',
        '{"consent_at":"2026-10-13T12:00:00Z"}');
      SELECT public.remove_canonical_customer_document(
        'cccccccc-0000-4000-8000-000000000001','cis-statements',
        'aaaaaaaa-0000-4000-8000-000000000001','lead/cis.pdf');
      SELECT count(*)=0 FROM public.documents WHERE document_type='cis' AND removed_at IS NULL;
      SELECT count(*)=1 FROM public.upload_links
        WHERE upload_token='cis-token' AND identity_claimed=false AND revoked_at IS NULL;
      ROLLBACK;`);
    expect(output.match(/^t$/gm)).toHaveLength(2);
  },
);
