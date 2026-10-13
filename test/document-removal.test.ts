import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const migrations = fileURLToPath(
  new URL("../supabase/migrations/", import.meta.url),
);
const lead = "10000000-0000-4000-8000-000000000001";
const batch = "20000000-0000-4000-8000-000000000001";
let db: PGlite;

// Minimal isolated schema for executing the real removal function. No customer
// database or storage objects are touched by this regression suite.
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    set timezone = 'UTC';
    create role anon; create role authenticated; create role service_role;
    create schema storage;
    create table storage.objects (bucket_id text, name text);
    create table return_authorizations (lead_id uuid);
    create table bank_statement_uploads (
      id uuid primary key default gen_random_uuid(), lead_id uuid,
      session_id text, account_label text, bank_account_id uuid, card_account_id uuid,
      files jsonb, file_count integer, consent boolean, consent_at timestamptz,
      uploaded_at timestamptz default now(), superseded_at timestamptz
    );
    create table cis_documents (id uuid primary key, lead_id uuid, files jsonb,
      upload_token text, manifest_locked boolean default false, removal_version integer default 0);
    create table document_fingerprints (lead_id uuid, bucket text, path text);
    create table customer_document_removals (lead_id uuid, bucket text, target_id uuid,
      file_path text, replacement_batch_id uuid, removed_at timestamptz default now());
  `);
  await db.exec(
    readFileSync(`${migrations}/20260806120000_parsed_statements.sql`, "utf8"),
  );
  await db.exec(
    readFileSync(
      `${migrations}/20260908120000_parsed_statements_source_type.sql`,
      "utf8",
    ),
  );
  await db.exec(
    readFileSync(
      `${migrations}/20260917160000_statement_file_holds.sql`,
      "utf8",
    ),
  );
  await db.exec(
    readFileSync(
      `${migrations}/20260811090000_categorise_proposals.sql`,
      "utf8",
    ).replaceAll("categorise_proposals", "categorize_proposals"),
  );
  await db.exec(`alter table parsed_statements add column prompt_sha256 text, add column schema_sha256 text, add column rule_version text;
    alter table categorize_proposals add column personal_reason text, add column proposed_by text,
      add column seq bigint generated always as identity, add column prompt_sha256 text,
      add column schema_sha256 text, add column rule_version text, add column source_proposal_id uuid,
      add column model_proposal_id uuid, add column review_error_type text, add column review_note text;`);
  const files = readdirSync(migrations).sort();
  const latest = files
    .filter((name) =>
      readFileSync(`${migrations}/${name}`, "utf8").includes(
        "create or replace function public.remove_customer_document(",
      ),
    )
    .at(-1);
  if (!latest) throw new Error("Missing removal function");
  const sql = readFileSync(`${migrations}/${latest}`, "utf8");
  if (latest.includes("reuse_document_readings")) await db.exec(sql);
  else {
    const start = sql.indexOf(
      "create or replace function public.remove_customer_document(",
    );
    await db.exec(sql.slice(start));
  }
}, 20_000);

afterAll(async () => {
  await db?.close();
});
beforeEach(async () => {
  await db.exec(`truncate bank_statement_uploads, cis_documents, document_fingerprints,
    customer_document_removals, parsed_statements, statement_file_decisions, return_authorizations,
    categorize_proposals restart identity cascade;`);
  await db.query(
    `insert into bank_statement_uploads (id, lead_id, files, file_count, consent)
    values ($1, $2, $3, 3, true)`,
    [
      batch,
      lead,
      JSON.stringify([
        { name: "remove.pdf", path: "remove.pdf" },
        { name: "keep.pdf", path: "keep.pdf" },
        { name: "held.pdf", path: "held.pdf" },
      ]),
    ],
  );
});

async function remove(path = "remove.pdf") {
  const result = await db.query<{ result: { replacementBatchId: string } }>(
    `select remove_customer_document($1, 'bank-statements', $2, $3) as result`,
    [lead, batch, path],
  );
  return result.rows[0].result.replacementBatchId;
}

describe("document removal database transaction", () => {
  it("reuses only the latest remaining reading, preserving its original AI evidence", async () => {
    await db.query(
      `insert into parsed_statements
      (batch_id, lead_id, file_path, outcome, parsed, model, parsed_at, prompt_sha256, schema_sha256, rule_version)
      values ($1, $2, 'remove.pdf', 'reconciled', '{"removed":true}', 'old-model', '2026-10-01', 'prompt', 'schema', 'rule'),
      ($1, $2, 'keep.pdf', 'failed', null, 'old-model', '2026-10-01', 'prompt', 'schema', 'rule'),
      ($1, $2, 'keep.pdf', 'reconciled', '{"remaining":true}', 'original-model', '2026-10-02', 'original-prompt', 'original-schema', 'original-rule')`,
      [batch, lead],
    );
    const replacement = await remove();
    const result = await db.query(
      `select file_path, outcome, parsed, model, prompt_sha256, schema_sha256, rule_version,
      parsed_at::text from parsed_statements where batch_id=$1`,
      [replacement],
    );
    expect(result.rows).toEqual([
      {
        file_path: "keep.pdf",
        outcome: "reconciled",
        parsed: { remaining: true },
        model: "original-model",
        prompt_sha256: "original-prompt",
        schema_sha256: "original-schema",
        rule_version: "original-rule",
        parsed_at: "2026-10-02 00:00:00+00",
      },
    ]);
    expect(
      (
        await db.query(
          `select superseded_at is not null as superseded from bank_statement_uploads where id=$1`,
          [batch],
        )
      ).rows,
    ).toEqual([{ superseded: true }]);
  });

  it("retains a saved transcription when a later transport attempt returned no reading", async () => {
    await db.query(
      `insert into parsed_statements (batch_id, lead_id, file_path, outcome, parsed, model, parsed_at)
      values ($1, $2, 'keep.pdf', 'reconciled', '{"saved":true}', 'original', '2026-10-01'),
      ($1, $2, 'keep.pdf', 'failed', null, 'original', '2026-10-02')`,
      [batch, lead],
    );
    const replacement = await remove();
    expect(
      (
        await db.query(
          `select parsed from parsed_statements where batch_id=$1 order by parsed_at`,
          [replacement],
        )
      ).rows,
    ).toEqual([{ parsed: { saved: true } }, { parsed: null }]);
  });

  it("preserves failed readings instead of automatically retrying them", async () => {
    await db.query(
      `insert into parsed_statements (batch_id, lead_id, file_path, outcome, recon_code, model)
      values ($1, $2, 'keep.pdf', 'failed', 'transport_failed', 'original-model')`,
      [batch, lead],
    );
    const replacement = await remove();
    expect(
      (
        await db.query(
          `select outcome, recon_code from parsed_statements where batch_id=$1`,
          [replacement],
        )
      ).rows,
    ).toEqual([{ outcome: "failed", recon_code: "transport_failed" }]);
  });

  it("keeps held files held and remaps their source index after removal", async () => {
    await db.query(
      `insert into statement_file_decisions (lead_id, batch_id, file_index, file_path, source_type, action, decided_at)
      values ($1, $2, 2, 'held.pdf', 'bank', 'hold', '2026-10-03')`,
      [lead, batch],
    );
    const replacement = await remove();
    expect(
      (
        await db.query(
          `select file_index, file_path, action, decided_at::text from statement_file_decisions where batch_id=$1`,
          [replacement],
        )
      ).rows,
    ).toEqual([
      {
        file_index: 1,
        file_path: "held.pdf",
        action: "hold",
        decided_at: "2026-10-03 00:00:00+00",
      },
    ]);
  });

  it("refuses removal after authorisation without creating a replacement", async () => {
    await db.query(`insert into return_authorizations values ($1)`, [lead]);
    await expect(remove()).rejects.toThrow("Return already authorised");
    expect(
      (
        await db.query(
          `select count(*)::int as count from bank_statement_uploads`,
        )
      ).rows,
    ).toEqual([{ count: 1 }]);
  });
});

describe("reused category evidence", () => {
  it("copies original protocol and human correction evidence without charging AI usage again", async () => {
    const original = "30000000-0000-4000-8000-000000000001";
    await db.query(
      `insert into categorize_proposals (id, batch_id, lead_id, tax_year, merchant_key,
      outcome, category, confidence, reason, model, usage, proposed_by, prompt_sha256,
      schema_sha256, rule_version, review_error_type, review_note)
      values ($1, $2, $3, '2025/26', 'screwfix', 'proposed', 'tools_and_equipment', 'high',
      'Tools.', 'original-model', '{"inputTokens":100}', 'reviewer@example.test', 'original-prompt',
      'original-schema', 'original-rule', 'wrong_category', 'Checked against statement')`,
      [original, batch, lead],
    );
    const replacement = await remove();
    await db.query(`select reuse_customer_document_proposals($1, $2)`, [
      replacement,
      [original],
    ]);
    await db.query(`select reuse_customer_document_proposals($1, $2)`, [
      replacement,
      [original],
    ]);
    expect(
      (
        await db.query(
          `select merchant_key, category, model, usage, proposed_by, prompt_sha256,
      schema_sha256, rule_version, review_error_type, review_note, reused_from_proposal_id
      from categorize_proposals where batch_id=$1`,
          [replacement],
        )
      ).rows,
    ).toEqual([
      {
        merchant_key: "screwfix",
        category: "tools_and_equipment",
        model: "original-model",
        usage: null,
        proposed_by: "reviewer@example.test",
        prompt_sha256: "original-prompt",
        schema_sha256: "original-schema",
        rule_version: "original-rule",
        review_error_type: "wrong_category",
        review_note: "Checked against statement",
        reused_from_proposal_id: original,
      },
    ]);
  });

  it("cannot copy another customer's or another batch's categories", async () => {
    const original = "30000000-0000-4000-8000-000000000002";
    await db.query(
      `insert into categorize_proposals (id, batch_id, lead_id, tax_year, merchant_key, outcome, model)
      values ($1, gen_random_uuid(), gen_random_uuid(), '2025/26', 'screwfix', 'unplaceable', 'original')`,
      [original],
    );
    const replacement = await remove();
    await db.query(`select reuse_customer_document_proposals($1, $2)`, [
      replacement,
      [original],
    ]);
    expect(
      (
        await db.query(
          `select count(*)::int as count from categorize_proposals where batch_id=$1`,
          [replacement],
        )
      ).rows,
    ).toEqual([{ count: 0 }]);
  });
});
