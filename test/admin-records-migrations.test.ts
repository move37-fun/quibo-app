import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { migrationSql } from "./helpers/migration-db";

// The normal unit suite has no database. The dedicated migration run supplies the
// guarded local URL and executes real PostgreSQL DDL inside rolled-back fixtures.
describe.skipIf(!process.env.MIGRATION_TEST_DATABASE_URL)(
  "admin records contraction",
  () => {
    it("backfills consent evidence without inventing WhatsApp permission", () => {
      const expansion = readFileSync(
        "supabase/migrations/20261007160000_lead_consent_provenance_independent.sql",
        "utf8",
      );
      const output = migrationSql(`BEGIN;
        INSERT INTO public.lead_import_batches (id, imported_by, cohort, platform, consent_statement_source, row_count)
        VALUES ('aaaaaaaa-0000-4000-8000-000000000001', 'fixture', 'fixture', 'meta_lead_ads', 'not_captured', 1);
        INSERT INTO public.leads (id, product, source, name, email, mobile, consent, consent_at, consent_method, tax_year, import_batch_id)
        VALUES ('bbbbbbbb-0000-4000-8000-000000000001', 'other', 'meta_lead_ads', 'Fixture', 'fixture@example.invalid', '+447700900001', true, '2026-01-01', 'meta_lead_form', '2025/26', 'aaaaaaaa-0000-4000-8000-000000000001');
        INSERT INTO public.lead_import_batches (id, imported_by, cohort, platform, consent_statement_source, consent_statement, whatsapp_named_in_consent, form_id, row_count)
        VALUES ('aaaaaaaa-0000-4000-8000-000000000002','fixture','fixture','meta_lead_ads','meta_form_definition', E' Original wording\nwith whitespace ',false,'original-form',1);
        INSERT INTO public.leads (id,product,source,name,email,mobile,consent,consent_at,consent_method,tax_year,import_batch_id)
        VALUES ('bbbbbbbb-0000-4000-8000-000000000002','other','meta_lead_ads','Historical','historical@example.invalid','+447700900002',true,'2026-02-01','meta_lead_form','2025/26','aaaaaaaa-0000-4000-8000-000000000002');
        INSERT INTO public.leads (id,product,source,name,email,mobile,consent,tax_year)
        VALUES ('bbbbbbbb-0000-4000-8000-000000000003','other','web','Organic','organic@example.invalid','+447700900003',true,'2025/26');
        ${expansion}
        SELECT consent_provenance->>'statement'=E' Original wording\nwith whitespace '
          AND consent_provenance->'whatsappNamedInConsent'='false'::jsonb
          AND consent_provenance->>'formId'='original-form' AND consent_at='2026-02-01'::timestamptz
          FROM public.leads WHERE id='bbbbbbbb-0000-4000-8000-000000000002';
        SELECT consent_provenance IS NULL FROM public.leads WHERE id='bbbbbbbb-0000-4000-8000-000000000003';
        SELECT consent_provenance->'statement' = 'null'::jsonb
          AND consent_provenance->'whatsappNamedInConsent' = 'null'::jsonb
          AND consent_at = '2026-01-01'::timestamptz
        FROM public.leads WHERE id = 'bbbbbbbb-0000-4000-8000-000000000001';
        SELECT public.create_lead_with_submission(
          '{"product":"other","source":"meta_lead_ads","name":"Fixture two","email":"fixture2@example.invalid","mobile":"+447700900002","consent":true,"consent_at":"2026-01-01","consent_method":"meta_lead_form","tax_year":"2025/26","consent_provenance":{"statement":"Contact","whatsappNamedInConsent":false}}',
          '{"version":1,"entries":[]}');
        SELECT consent_provenance->>'statement' = 'Contact' AND consent_provenance->'whatsappNamedInConsent' = 'false'::jsonb
          FROM public.leads WHERE email = 'fixture2@example.invalid';
        ROLLBACK;`);
      expect(output.match(/^t$/gm)).toHaveLength(4);
    });
    it("removes refusal records and their table without affecting leads", () => {
      const contract = readFileSync(
        "supabase/maintenance/remove-blocked-returns.sql",
        "utf8",
      );
      const output = migrationSql(`BEGIN;
      INSERT INTO public.tr2_refusals (tax_year, blocked_keys) VALUES ('2025/26', ARRAY['employment']);
      ${contract}
      SELECT to_regclass('public.tr2_refusals') IS NULL;
      SELECT to_regclass('public.leads') IS NOT NULL;
      ROLLBACK;`);
      expect(output.match(/^t$/gm)).toHaveLength(2);
    });
    it("contracts import relationships only after the verified form contract and keeps new intake working", () => {
      const output = migrationSql(`BEGIN;
        ${readFileSync("supabase/migrations/20261007160000_lead_consent_provenance_independent.sql", "utf8")}
        SET LOCAL quibo.lead_form_contract_verified = 'formId';
        ${readFileSync("supabase/maintenance/remove-lead-imports.sql", "utf8")}
        SELECT to_regclass('public.lead_import_batches') IS NULL;
        SELECT NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='leads' AND column_name='import_batch_id');
        SELECT public.create_lead_with_submission('{"product":"other","source":"meta_lead_ads","name":"Fixture","email":"contract@example.invalid","mobile":"+447700900009","consent":true,"consent_method":"meta_lead_form","consent_at":"2026-01-01","tax_year":"2025/26","consent_provenance":{"statement":"Consent","whatsappNamedInConsent":false}}','{"version":1,"entries":[]}');
        SELECT consent_provenance->>'statement'='Consent' FROM public.leads WHERE email='contract@example.invalid';
        ROLLBACK;`);
      expect(output.match(/^t$/gm)).toHaveLength(3);
    });
  },
);
