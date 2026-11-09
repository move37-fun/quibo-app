import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

it("persists the £99 presentation marker through the atomic lead RPC", async () => {
  const db = new PGlite();
  try {
    await db.exec(
      "CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;",
    );
    await db.exec(`CREATE TABLE public.leads (
      id uuid primary key default gen_random_uuid(), product text, source text,
      campaign text, name text, mobile text, email text, consent boolean,
      consent_at timestamptz, consent_method text, consent_evidence_ref text,
      consent_statement_version text, whatsapp_opt_in boolean, import_batch_id uuid,
      consent_provenance jsonb, ref text, session_id text, tax_year text,
      tax_year_source text, tax_region text, cohort text
    );`);
    await db.exec(
      "CREATE TABLE public.question_submissions (lead_id uuid, source text, tax_year text, payload jsonb);",
    );
    await db.exec(
      readFileSync(
        "supabase/migrations/20261109111125_lead_marketing_offer.sql",
        "utf8",
      ),
    );
    const lead = {
      product: "other",
      source: "meta_lead_ads",
      name: "Test",
      mobile: "+447000000000",
      email: "test@example.com",
      consent: true,
      consent_at: "2026-11-09T09:00:00Z",
      consent_method: "meta_lead_form",
      tax_year: "2025/26",
      marketing_offer: "when_ready_99",
    };
    await db.query(
      "SELECT public.create_lead_with_submission($1::jsonb,$2::jsonb)",
      [JSON.stringify(lead), JSON.stringify({ version: 1, entries: [] })],
    );
    expect(
      (await db.query("SELECT marketing_offer, cohort FROM public.leads")).rows,
    ).toEqual([{ marketing_offer: "when_ready_99", cohort: null }]);
  } finally {
    await db.close();
  }
});
