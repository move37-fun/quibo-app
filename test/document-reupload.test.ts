import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { summarizeParsedFiles } from "@/lib/bank-statements/parsed-status";
import type { ParsedStatementRecord } from "@/lib/bank-statements/parsed-store";
import {
  buildMergedParseProgress,
  isAiReviewComplete,
} from "@/lib/upload/parse-progress";
import { statementCoverage } from "@/lib/upload/statement-coverage";

const lead = "10000000-0000-4000-8000-000000000001";
const original = "20000000-0000-4000-8000-000000000001";
const restored = "20000000-0000-4000-8000-000000000002";
let db: PGlite;
const sql = (name: string) =>
  readFileSync(`supabase/migrations/${name}`, "utf8");

// Run the shipping transactions in PostgreSQL, then feed their actual manifests
// and retained readings into the real coverage, continuity and payment checks.
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table leads (id uuid primary key);
    create table statement_accounts (id uuid primary key);
    create table payments (lead_id uuid, status text);
    create table return_authorizations (lead_id uuid);
    create table document_fingerprints (lead_id uuid, sha256 text, bucket text, path text,
      name text, account_label text, received_at timestamptz, unique(lead_id,sha256));
    create table customer_document_removals (lead_id uuid, bucket text, target_id uuid,
      file_path text, replacement_batch_id uuid, removed_at timestamptz default now());
    create table document_pipeline_queue (batch_id uuid primary key, state text, reason text);
    create table document_parse_retries (document_id uuid primary key, batch_id uuid,
      requested_at timestamptz default now(), claimed_at timestamptz);
    create table statement_file_decisions (lead_id uuid, batch_id uuid, file_index int,
      file_path text, source_type text, action text, decided_at timestamptz);
  `);
  await db.exec(sql("20261007170000_shared_document_inventory.sql"));
  await db.exec(sql("20261013150000_canonical_document_upload.sql"));
  await db.exec(sql("20261013170000_canonical_document_mutations.sql"));
  const contraction = sql("20261014100000_contract_document_inventory.sql");
  const start = contraction.indexOf(
    "create or replace function public.remove_canonical_customer_document(",
  );
  const end = contraction.indexOf(
    "grant execute on function public.remove_canonical_customer_document",
    start,
  );
  await db.exec(contraction.slice(start, contraction.indexOf(";", end) + 1));
  for (const name of readdirSync("supabase/migrations")
    .sort()
    .filter((name) => name.endsWith("_restore_statement_batch.sql"))) {
    await db.exec(sql(name));
  }
}, 20_000);
afterAll(async () => {
  await db?.close();
});
beforeEach(async () => {
  await db.exec(`truncate document_parse_attempts, documents, document_batches, upload_links,
    leads, payments, return_authorizations, document_fingerprints, customer_document_removals,
    document_pipeline_queue, document_parse_retries, statement_file_decisions cascade;`);
  await db.query("insert into leads values ($1)", [lead]);
});

const date = (month: number, day: number) =>
  new Date(Date.UTC(2025, month, day)).toISOString().slice(0, 10);
const files = Array.from({ length: 13 }, (_, index) => ({
  name: `month-${index}.pdf`,
  path: `lead/month-${index}.pdf`,
  type: "application/pdf",
  size: 42,
  sha256: index.toString(16).padStart(64, "0"),
  sourceType: "bank",
}));
async function upload(batch: string, incoming = files) {
  const result = await db.query<{ receipt: { acceptedCount: number } }>(
    "select commit_canonical_document_upload('customer_session',$1,'bank-statements',$2,null,$3,$4) as receipt",
    [
      lead,
      batch,
      JSON.stringify(incoming),
      JSON.stringify({ consent_at: "2026-10-19T12:00:00Z" }),
    ],
  );
  return result.rows[0].receipt;
}
async function read(batch: string, index: number, path: string) {
  const parsed = {
    accountLabel: "Current Account",
    accountNumberLast4: "1234",
    periodStart: date(3 + index, 1),
    periodEnd: date(4 + index, 0),
    openingBalancePence: 100_000 - index * 1_000,
    closingBalancePence: 99_000 - index * 1_000,
    transactions: [
      {
        date: date(3 + index, 10),
        description: "SCREWFIX",
        moneyInPence: null,
        moneyOutPence: 1_000,
      },
    ],
    unreadable: [],
  };
  await db.query(
    `insert into document_parse_attempts(document_id,document_type,lead_id,outcome,parsed,model)
    select id,'bank',lead_id,'reconciled',$3,'fixture' from documents where batch_id=$1 and storage_path=$2`,
    [batch, path, JSON.stringify(parsed)],
  );
}
async function progress() {
  const batches = await db.query<{ id: string }>(
    "select id from document_batches where superseded_at is null",
  );
  const inputs = [];
  for (const { id } of batches.rows) {
    const docs = await db.query<{ name: string; path: string }>(
      "select name,storage_path as path from documents where batch_id=$1 and removed_at is null order by file_index",
      [id],
    );
    const rows = await db.query<ParsedStatementRecord>(
      `select d.storage_path as "filePath", a.outcome,
      a.parsed, a.parsed_at::text as "parsedAt", d.document_type as "sourceType"
      from documents d join document_parse_attempts a on a.document_id=d.id
      where d.batch_id=$1 and d.removed_at is null`,
      [id],
    );
    inputs.push({
      files: docs.rows,
      statuses: summarizeParsedFiles(
        docs.rows.map((f) => f.path),
        rows.rows,
      ),
      processingKnown: true,
      processingActive: false,
    });
  }
  return buildMergedParseProgress(inputs, true, {
    receivedAt: "2026-10-19",
    files: [{ name: "cis.pdf", state: "reconciled" }],
  });
}

it("restores a deleted September into the full chain, coverage and all payments", async () => {
  await upload(original);
  for (let index = 0; index < files.length; index++)
    await read(original, index, files[index].path);
  expect((await progress()).spendLines).toBe(13);
  await db.query(
    "select remove_canonical_customer_document($1,'bank-statements',$2,$3)",
    [lead, original, files[5].path],
  );
  expect((await progress()).categorised).toBe("unchained");
  expect(isAiReviewComplete(await progress())).toBe(false);
  expect(
    await upload(restored, [
      { ...files[5], path: "lead/restored-september.pdf" },
    ]),
  ).toMatchObject({ acceptedCount: 1 });
  await read(restored, 5, "lead/restored-september.pdf");
  const result = await progress();
  expect(result.categorised).toBe("done");
  expect(result.spendLines).toBe(13);
  expect(result.files.filter((f) => f.name === files[5].name)).toHaveLength(1);
  expect(
    statementCoverage(result.files, "2025/26")?.months.every(
      (month) => month.covered,
    ),
  ).toBe(true);
  expect(isAiReviewComplete(result)).toBe(true);
  expect(
    (
      await db.query(
        "select count(*)::int as count from document_parse_attempts",
      )
    ).rows[0],
  ).toEqual({ count: 14 });
});

it("follows successive removals and restores without merging unrelated uploads", async () => {
  await upload(original);
  for (let index = 0; index < files.length; index++)
    await read(original, index, files[index].path);
  const unrelated = "20000000-0000-4000-8000-000000000003";
  await upload(unrelated, [
    { ...files[0], path: "lead/other.pdf", sha256: "f".repeat(64) },
  ]);
  const remove = async (
    batch: string,
    index: number,
    path = files[index].path,
  ) => {
    const result = await db.query<{ result: { replacementBatchId: string } }>(
      "select remove_canonical_customer_document($1,'bank-statements',$2,$3) as result",
      [lead, batch, path],
    );
    return result.rows[0].result.replacementBatchId;
  };
  const first = await remove(original, 5);
  await remove(first, 6);
  await upload(restored, [{ ...files[5], path: "lead/september-again.pdf" }]);
  await read(restored, 5, "lead/september-again.pdf");
  const next = "20000000-0000-4000-8000-000000000004";
  await upload(next, [{ ...files[6], path: "lead/october-again.pdf" }]);
  await read(next, 6, "lead/october-again.pdf");
  expect(
    (
      await db.query(
        "select count(*)::int as count from documents where batch_id=$1 and removed_at is null",
        [next],
      )
    ).rows[0],
  ).toEqual({ count: 13 });
  expect(
    (
      await db.query(
        "select count(*)::int as count from documents where batch_id=$1 and removed_at is null",
        [unrelated],
      )
    ).rows[0],
  ).toEqual({ count: 1 });
  // A duplicate of the restored bytes remains a duplicate, without another batch.
  expect(
    await upload("20000000-0000-4000-8000-000000000005", [
      { ...files[5], path: "lead/duplicate.pdf" },
    ]),
  ).toMatchObject({ acceptedCount: 0 });
});

it.each(["paid", "authorised"])(
  "refuses to change a %s return",
  async (state) => {
    await upload(original);
    await db.query(
      "select remove_canonical_customer_document($1,'bank-statements',$2,$3)",
      [lead, original, files[5].path],
    );
    if (state === "paid")
      await db.query("insert into payments values ($1,'succeeded')", [lead]);
    else
      await db.query("insert into return_authorizations values ($1)", [lead]);
    await expect(
      upload(restored, [{ ...files[5], path: "lead/refused.pdf" }]),
    ).rejects.toThrow(/contact support/);
    expect(
      (
        await db.query(
          "select count(*)::int as count from documents where removed_at is null",
        )
      ).rows[0],
    ).toEqual({ count: 12 });
  },
);

it("retains held-file decisions at their new index while regrouping", async () => {
  await upload(original);
  await db.query(
    "insert into statement_file_decisions values ($1,$2,12,$3,'bank','hold',now())",
    [lead, original, files[12].path],
  );
  await db.query(
    "select remove_canonical_customer_document($1,'bank-statements',$2,$3)",
    [lead, original, files[5].path],
  );
  await upload(restored, [{ ...files[5], path: "lead/september-again.pdf" }]);
  expect(
    (
      await db.query(
        `select d.file_index=s.file_index as aligned from documents d
    join statement_file_decisions s on s.batch_id=d.batch_id and s.file_path=d.storage_path
    where d.batch_id=$1 and s.action='hold'`,
        [restored],
      )
    ).rows,
  ).toEqual([{ aligned: true }]);
});

it("keeps an outstanding technical retry attached to the surviving file", async () => {
  await upload(original);
  await db.query(
    `insert into document_parse_retries(document_id,batch_id)
    select id,batch_id from documents where storage_path=$1`,
    [files[1].path],
  );
  await db.query(
    "select remove_canonical_customer_document($1,'bank-statements',$2,$3)",
    [lead, original, files[5].path],
  );
  await upload(restored, [{ ...files[5], path: "lead/september-again.pdf" }]);
  expect(
    (
      await db.query(`select r.batch_id=d.batch_id as aligned,r.claimed_at
    from document_parse_retries r join documents d on d.id=r.document_id`)
    ).rows,
  ).toEqual([{ aligned: true, claimed_at: null }]);
});
