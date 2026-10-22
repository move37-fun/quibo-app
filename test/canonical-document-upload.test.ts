import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { migrationSql } from "./helpers/migration-db";

const canonicalSchema = readFileSync(
  "supabase/migrations/20261007170000_shared_document_inventory.sql",
  "utf8",
);
const backfill = readFileSync(
  "supabase/migrations/20261007180000_document_inventory_backfill.sql",
  "utf8",
);

it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "claims identity through the reduced contract while the deployed old overload remains usable",
  () => {
    const output = migrationSql(`BEGIN;
    INSERT INTO public.leads(id,product,source,name,email,mobile,consent,tax_year)
      VALUES ('cccccccc-2222-4222-8222-000000000001','other','fixture','Identity fixture','identity-v2@example.invalid','+447700900222',true,'2025/26');
    ${canonicalSchema}
    ${backfill}
    ${readFileSync("supabase/migrations/20261013150000_canonical_document_upload.sql", "utf8")}
    ${readFileSync("supabase/migrations/20261013235900_canonical_identity_contract.sql", "utf8")}
    INSERT INTO public.upload_links(lead_id,upload_token,token_expires_at)
      VALUES ('cccccccc-2222-4222-8222-000000000001','identity-v2-token',now()+interval '1 day');
    SELECT public.claim_canonical_upload_identity('identity-v2-token','Fixture Customer','1990-05-14','12 Example Street','LS1 4DY','07123456789','fixture-key') IS NOT NULL;
    SELECT identity_claimed AND extensions.pgp_sym_decrypt(full_name_encrypted,'fixture-key')='Fixture Customer'
      FROM public.upload_links WHERE upload_token='identity-v2-token';
    SELECT to_regprocedure('public.claim_canonical_upload_identity(text,text,text,text,text,text,text,text)') IS NOT NULL;
    SELECT NOT has_function_privilege('authenticated','public.claim_canonical_upload_identity(text,text,text,text,text,text,text)','EXECUTE');
    ROLLBACK;`);
    expect(output.match(/^t$/gm)).toHaveLength(4);
  },
);
const uploadMigration = () =>
  readFileSync(
    "supabase/migrations/20261013150000_canonical_document_upload.sql",
    "utf8",
  );

it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "commits bank and card files with distinct canonical identities and no legacy upload row",
  () => {
    const output = migrationSql(`BEGIN;
      INSERT INTO public.leads(id,product,source,name,email,mobile,consent,tax_year)
      VALUES ('cccccccc-0000-4000-8000-000000000001','other','fixture','Fixture','canonical@example.invalid','+447700900003',true,'2025/26');
      ${canonicalSchema}
      ${backfill}
      INSERT INTO public.upload_links(id,lead_id,upload_token,token_expires_at)
      VALUES ('aaaaaaaa-0000-4000-8000-000000000001','cccccccc-0000-4000-8000-000000000001','customer-token',now()+interval '1 day');
      ${uploadMigration()}
      SELECT public.commit_canonical_document_upload(
        'customer_token',
        'cccccccc-0000-4000-8000-000000000001',
        'bank-statements',
        'bbbbbbbb-0000-4000-8000-000000000001',
        'customer-token',
        '[{"name":"statement.pdf","path":"lead/bank.pdf","type":"application/pdf","size":42,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","sourceType":"bank"},{"name":"statement.pdf","path":"lead/card.pdf","type":"application/pdf","size":43,"sha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","sourceType":"credit_card"}]',
        '{"consent_at":"2026-10-13T12:00:00Z","account_label":"Fixture"}'
      );
      SELECT count(*)=2 FROM public.documents;
      SELECT count(*)=1 FROM public.document_batches WHERE id='bbbbbbbb-0000-4000-8000-000000000001'
        AND upload_link_id='aaaaaaaa-0000-4000-8000-000000000001';
      SELECT count(*)=2 AND min(file_index)=0 AND max(file_index)=1
        AND count(distinct document_type)=2 AND count(distinct storage_path)=2 FROM public.documents;
      SELECT count(*)=0 FROM public.bank_statement_uploads;
      ROLLBACK;`);
    expect(output.match(/^t$/gm)).toHaveLength(4);
  },
);

it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "claims canonical-only identity once and encrypts it without creating a legacy row",
  () => {
    const output = migrationSql(`BEGIN;
      INSERT INTO public.leads(id,product,source,name,email,mobile,consent,tax_year)
      VALUES ('cccccccc-0000-4000-8000-000000000001','other','fixture','Fixture','identity@example.invalid','+447700900003',true,'2025/26');
      ${canonicalSchema}
      ${backfill}
      ${uploadMigration()}
      INSERT INTO public.upload_links(id,lead_id,upload_token,token_expires_at)
      VALUES ('aaaaaaaa-0000-4000-8000-000000000001','cccccccc-0000-4000-8000-000000000001','identity-token',now()+interval '1 day');
      SELECT public.claim_canonical_upload_identity('identity-token','Test Customer','1990-05-14',
        '12 Example Street','LS1 4DY','07123456789',null,'fixture-key');
      SELECT identity_claimed AND statements_received_at IS NOT NULL
        AND extensions.pgp_sym_decrypt(full_name_encrypted,'fixture-key')='Test Customer'
        FROM public.upload_links WHERE upload_token='identity-token';
      DO $$ BEGIN
        BEGIN
          PERFORM public.claim_canonical_upload_identity('identity-token','Another Name','1990-05-14',
            '12 Example Street','LS1 4DY','07123456789',null,'fixture-key');
          RAISE EXCEPTION 'second claim accepted';
        EXCEPTION WHEN OTHERS THEN
          IF SQLERRM <> 'cis_upload_invalid_token' THEN RAISE; END IF;
        END;
      END $$;
      SELECT count(*)=0 FROM public.cis_documents WHERE upload_token='identity-token';
      ROLLBACK;`);
    expect(output.match(/^t$/gm)).toHaveLength(2);
  },
);
