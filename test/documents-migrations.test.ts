import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { migrationSql } from "./helpers/migration-db";

const schemaPath =
  "supabase/migrations/20261007170000_shared_document_inventory.sql";

describe.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "shared document schema",
  () => {
    it("enforces file identity, type, foreign keys and service-only access", () => {
      const output = migrationSql(`BEGIN;
      ${readFileSync(schemaPath, "utf8")}
      INSERT INTO public.document_batches(id, intake_kind) VALUES ('aaaaaaaa-0000-4000-8000-000000000001','statement');
      INSERT INTO public.documents(batch_id, document_type, file_index, storage_bucket, storage_path, name)
      SELECT 'aaaaaaaa-0000-4000-8000-000000000001', kind, idx, 'bank-statements', kind || '.pdf', kind || '.pdf'
      FROM (VALUES ('cis',0),('bank',1),('credit_card',2)) fixture(kind,idx);
      SELECT count(*) = 3 FROM public.documents;
      DO $$ BEGIN
        BEGIN
          INSERT INTO public.documents(batch_id,document_type,file_index,storage_bucket,storage_path,name)
          VALUES ('aaaaaaaa-0000-4000-8000-000000000001','other',3,'bank-statements','other','Other');
          RAISE EXCEPTION 'unsupported type accepted';
        EXCEPTION WHEN check_violation THEN NULL; END;
        BEGIN
          UPDATE public.documents SET size_bytes = -1;
          RAISE EXCEPTION 'negative size accepted';
        EXCEPTION WHEN check_violation THEN NULL; END;
        BEGIN
          UPDATE public.documents SET file_index = -1;
          RAISE EXCEPTION 'negative index accepted';
        EXCEPTION WHEN check_violation THEN NULL; END;
        BEGIN
          INSERT INTO public.documents(batch_id,document_type,file_index,storage_bucket,storage_path,name)
          VALUES ('aaaaaaaa-0000-4000-8000-000000000001','bank',3,'bank-statements','bank.pdf','Duplicate');
          RAISE EXCEPTION 'duplicate object accepted';
        EXCEPTION WHEN unique_violation THEN NULL; END;
        BEGIN
          INSERT INTO public.documents(batch_id,document_type,file_index,storage_bucket,storage_path,name)
          VALUES ('aaaaaaaa-0000-4000-8000-000000000001','bank',1,'bank-statements','new.pdf','Duplicate index');
          RAISE EXCEPTION 'duplicate index accepted';
        EXCEPTION WHEN unique_violation THEN NULL; END;
        BEGIN
          INSERT INTO public.documents(batch_id,document_type,file_index,storage_bucket,storage_path,name)
          VALUES ('bbbbbbbb-0000-4000-8000-000000000001','bank',1,'bank-statements','orphan.pdf','Orphan');
          RAISE EXCEPTION 'missing parent accepted';
        EXCEPTION WHEN foreign_key_violation THEN NULL; END;
      END $$;
      SELECT bool_and(NOT has_table_privilege(role, 'public.' || tab, 'SELECT,INSERT,UPDATE,DELETE'))
      FROM (VALUES ('anon'),('authenticated')) roles(role)
      CROSS JOIN (VALUES ('documents'),('document_batches'),('upload_links'),('document_parse_attempts')) tables(tab);
      SELECT bool_and(relrowsecurity) FROM pg_class WHERE oid IN
        ('public.documents'::regclass,'public.document_batches'::regclass,'public.upload_links'::regclass,'public.document_parse_attempts'::regclass);
      ROLLBACK;`);
      expect(output.match(/^t$/gm)).toHaveLength(3);
    });
  },
);
it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "preserves CIS object identities and current parse indices after first and middle removals, new uploads and reruns",
  () => {
    const output = migrationSql(`BEGIN;
      INSERT INTO public.leads(id,product,source,name,email,mobile,consent,tax_year)
      VALUES ('cccccccc-0000-4000-8000-000000000001','other','fixture','Fixture','cis-remove@example.invalid','+447700900003',true,'2025/26');
      INSERT INTO public.cis_documents(id,lead_id,upload_token,token_expires_at,files,statements_received_at)
      VALUES ('aaaaaaaa-0000-4000-8000-000000000001','cccccccc-0000-4000-8000-000000000001','fixture-cis-remove',now()+interval '1 day',
        '[{"name":"A.pdf","path":"lead/a.pdf"},{"name":"B.pdf","path":"lead/b.pdf"},{"name":"C.pdf","path":"lead/c.pdf"}]',now());
      ${readFileSync(schemaPath, "utf8")}
      ${readFileSync("supabase/migrations/20261007180000_document_inventory_backfill.sql", "utf8")}
      CREATE TEMP TABLE original_cis_ids AS SELECT id,storage_path FROM public.documents;
      INSERT INTO public.document_parse_attempts(id,document_id,document_type,outcome,model,parsed_at)
        SELECT 'dddddddd-0000-4000-8000-000000000001',id,'cis','failed','fixture','2026-01-03' FROM public.documents WHERE storage_path='lead/b.pdf';
      SELECT public.remove_customer_document('cccccccc-0000-4000-8000-000000000001','cis-statements','aaaaaaaa-0000-4000-8000-000000000001','lead/a.pdf');
      SELECT d.id=o.id AND d.file_index=0 FROM public.documents d JOIN original_cis_ids o USING(storage_path) WHERE d.storage_path='lead/b.pdf';
      SELECT public.commit_document_upload('cccccccc-0000-4000-8000-000000000001','cis-statements','aaaaaaaa-0000-4000-8000-000000000001',
        '[{"name":"D.pdf","path":"lead/d.pdf","type":"application/pdf","size":42,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]','{}');
      SELECT count(*)=3 FROM public.documents WHERE removed_at IS NULL;
      SELECT public.remove_customer_document('cccccccc-0000-4000-8000-000000000001','cis-statements','aaaaaaaa-0000-4000-8000-000000000001','lead/c.pdf');
      SELECT d.id=o.id AND d.file_index=0 FROM public.documents d JOIN original_cis_ids o USING(storage_path) WHERE d.storage_path='lead/b.pdf';
      SELECT file_index=1 FROM public.documents WHERE storage_path='lead/d.pdf' AND removed_at IS NULL;
      SELECT public.commit_document_upload('cccccccc-0000-4000-8000-000000000001','cis-statements','aaaaaaaa-0000-4000-8000-000000000001',
        '[{"name":"E.pdf","path":"lead/e.pdf","type":"application/pdf","size":42,"sha256":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}]','{}');
      SELECT public.backfill_document_inventory();
      SELECT count(*)=3 FROM public.documents WHERE removed_at IS NULL;
      SELECT (public.check_document_inventory()->>'ok')::boolean;
      SELECT p.document_id=o.id AND p.parsed_at='2026-01-03'::timestamptz FROM public.document_parse_attempts p JOIN original_cis_ids o ON o.storage_path='lead/b.pdf';
      SELECT (public.list_documents_page(null,'cis','B.pdf','name',true,0,1)->>'total')::integer=1
        AND public.list_documents_page(null,'cis','B.pdf','name',true,0,1)->'rows'->0->>'file_index'='0';
      SELECT (public.list_documents_page(null,'cis','Fixture','name',false,0,1)->>'total')::integer=3
        AND public.list_documents_page(null,'cis','Fixture','name',false,0,1)->'rows'->0->>'name'='E.pdf';
      ROLLBACK;`);
    expect(output.match(/^t$/gm)).toHaveLength(9);
  },
);
it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "backfills mixed types and colliding parent IDs twice without losing parse evidence",
  () => {
    const expansion = readFileSync(schemaPath, "utf8");
    const backfill = readFileSync(
      "supabase/migrations/20261007180000_document_inventory_backfill.sql",
      "utf8",
    );
    const output = migrationSql(`BEGIN;
      INSERT INTO public.leads(id,product,source,name,email,mobile,consent,tax_year)
      VALUES ('cccccccc-0000-4000-8000-000000000001','other','fixture','Fixture','document@example.invalid','+447700900003',true,'2025/26');
      INSERT INTO public.cis_documents(id,lead_id,upload_token,token_expires_at,files,statements_received_at)
      VALUES ('aaaaaaaa-0000-4000-8000-000000000001','cccccccc-0000-4000-8000-000000000001','fixture-token',now()+interval '1 day',
        '[{"name":"CIS.pdf","path":"lead/cis.pdf","type":"application/pdf","size":12}]','2026-01-01');
      INSERT INTO public.bank_statement_uploads(id,lead_id,files,file_count,consent,consent_at,uploaded_at)
      VALUES ('aaaaaaaa-0000-4000-8000-000000000001','cccccccc-0000-4000-8000-000000000001',
        '[{"name":"Bank.pdf","path":"lead/bank.pdf","sourceType":"bank"},{"name":"Card.pdf","path":"lead/card.pdf","sourceType":"credit_card"}]',2,true,'2026-01-02','2026-01-02');
      INSERT INTO public.parsed_statements(id,batch_id,lead_id,file_path,outcome,model,parsed_at,source_type)
      VALUES ('dddddddd-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000001','cccccccc-0000-4000-8000-000000000001','lead/card.pdf','failed','fixture','2026-01-03','credit_card');
      ${expansion}
      ${backfill}
      SELECT count(*)=3 FROM public.documents;
      SELECT count(DISTINCT canonical_id)=2 FROM public.document_migration_map WHERE source_id='aaaaaaaa-0000-4000-8000-000000000001';
      SELECT d.document_type='credit_card' AND d.file_index=1 AND p.id='dddddddd-0000-4000-8000-000000000001' AND p.parsed_at='2026-01-03'::timestamptz
        FROM public.document_parse_attempts p JOIN public.documents d ON d.id=p.document_id;
      SELECT public.backfill_document_inventory();
      SELECT count(*)=3 FROM public.documents;
      SELECT count(*)=1 FROM public.document_parse_attempts;
      SELECT count(*)=0 AND (public.check_document_inventory()->>'ok')::boolean FROM public.document_migration_issues;
      SELECT public.commit_document_upload('cccccccc-0000-4000-8000-000000000001','cis-statements','aaaaaaaa-0000-4000-8000-000000000001',
        '[{"name":"Second.pdf","path":"lead/second.pdf","type":"application/pdf","size":42,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]','{"consent_at":"2026-01-01"}');
      SELECT count(*)=2 FROM public.document_batches WHERE intake_kind='cis' AND upload_link_id='aaaaaaaa-0000-4000-8000-000000000001';
      SELECT count(*)=4 FROM public.documents;
      UPDATE public.cis_documents SET revoked_at=now() WHERE id='aaaaaaaa-0000-4000-8000-000000000001';
      SELECT revoked_at IS NOT NULL FROM public.upload_links WHERE id='aaaaaaaa-0000-4000-8000-000000000001';
      DELETE FROM public.documents WHERE storage_bucket='cis-statements' AND storage_path='lead/second.pdf';
      SELECT NOT (public.check_document_inventory()->>'ok')::boolean;
      ROLLBACK;`);
    expect(output.match(/^t$/gm)).toHaveLength(10);
  },
);

it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "retains the surviving file and its evidence when customer removal replaces a batch",
  () => {
    const output = migrationSql(`BEGIN;
      INSERT INTO public.leads(id,product,source,name,email,mobile,consent,tax_year)
      VALUES ('cccccccc-0000-4000-8000-000000000001','other','fixture','Fixture','remove@example.invalid','+447700900003',true,'2025/26');
      INSERT INTO public.bank_statement_uploads(id,lead_id,files,file_count,consent,consent_at)
      VALUES ('aaaaaaaa-0000-4000-8000-000000000001','cccccccc-0000-4000-8000-000000000001',
        '[{"name":"Remove.pdf","path":"lead/remove.pdf"},{"name":"Keep.pdf","path":"lead/keep.pdf"}]',2,true,now());
      ${readFileSync(schemaPath, "utf8")}
      ${readFileSync("supabase/migrations/20261007180000_document_inventory_backfill.sql", "utf8")}
      SELECT public.remove_customer_document('cccccccc-0000-4000-8000-000000000001','bank-statements','aaaaaaaa-0000-4000-8000-000000000001','lead/remove.pdf');
      SELECT count(*)=1 FROM public.documents WHERE removed_at IS NULL AND storage_path='lead/keep.pdf';
      SELECT file_index=0 FROM public.documents WHERE removed_at IS NULL AND storage_path='lead/keep.pdf';
      SELECT public.backfill_document_inventory();
      SELECT count(*)=1 FROM public.documents WHERE removed_at IS NULL AND storage_path='lead/keep.pdf';
      SELECT count(*)=0 AND (public.check_document_inventory()->>'ok')::boolean FROM public.document_migration_issues;
      ROLLBACK;`);
    expect(output.match(/^t$/gm)).toHaveLength(4);
  },
);
it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "reports malformed metadata and orphan history without deleting the source",
  () => {
    const output = migrationSql(`BEGIN;
      INSERT INTO public.bank_statement_uploads(id,files,file_count,consent,consent_at)
      VALUES ('aaaaaaaa-0000-4000-8000-000000000001','[{"name":"Pathless.pdf"}]',1,true,now());
      INSERT INTO public.parsed_statements(id,batch_id,file_path,outcome,model)
      VALUES ('dddddddd-0000-4000-8000-000000000001','aaaaaaaa-0000-4000-8000-000000000001','missing.pdf','failed','fixture');
      ${readFileSync(schemaPath, "utf8")}
      ${readFileSync("supabase/migrations/20261007180000_document_inventory_backfill.sql", "utf8")}
      SELECT NOT (public.check_document_inventory()->>'ok')::boolean;
      SELECT count(*)=2 FROM public.document_migration_issues;
      SELECT count(*)=1 FROM public.bank_statement_uploads;
      SELECT count(*)=1 FROM public.parsed_statements;
      SELECT count(*)=0 FROM public.documents;
      ROLLBACK;`);
    expect(output.match(/^t$/gm)).toHaveLength(5);
  },
);

it.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "keeps canonical-only late uploads readable when legacy document tables are inaccessible",
  () => {
    const output = migrationSql(`BEGIN;
      INSERT INTO public.leads(id,product,source,name,email,mobile,consent,tax_year)
      VALUES ('cccccccc-0000-4000-8000-000000000001','other','fixture','Fixture','canonical-parity@example.invalid','+447700900003',true,'2025/26');
      ${readFileSync(schemaPath, "utf8")}
      ${readFileSync("supabase/migrations/20261007180000_document_inventory_backfill.sql", "utf8")}
      ${readFileSync("supabase/migrations/20261013150000_canonical_document_upload.sql", "utf8")}
      ${readFileSync("supabase/migrations/20261013160000_canonical_document_pipeline.sql", "utf8")}
      ${readFileSync("supabase/migrations/20261013170000_canonical_document_mutations.sql", "utf8")}
      SELECT public.commit_canonical_document_upload('customer_session',
        'cccccccc-0000-4000-8000-000000000001','bank-statements',
        'bbbbbbbb-0000-4000-8000-000000000001',null,
        '[{"name":"Bank.pdf","path":"lead/canonical-bank.pdf","type":"application/pdf","size":42,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","sourceType":"bank"}]',
        '{"consent_at":"2026-10-13T12:00:00Z"}');
      SELECT public.backfill_document_inventory();
      SELECT count(*)=1 FROM public.documents WHERE storage_path='lead/canonical-bank.pdf';
      REVOKE ALL ON public.cis_documents,public.bank_statement_uploads,
        public.parsed_cis_statements,public.parsed_statements FROM service_role;
      SET ROLE service_role;
      SELECT count(*)=1 FROM public.documents WHERE storage_path='lead/canonical-bank.pdf';
      SELECT (public.list_documents_page(null,'bank','Bank.pdf','name',true,0,10)->>'total')::integer=1;
      RESET ROLE;
      ROLLBACK;`);
    expect(output.match(/^t$/gm)).toHaveLength(3);
  },
);
