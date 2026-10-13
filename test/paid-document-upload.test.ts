import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

const lead = "10000000-0000-4000-8000-000000000001";
const target = "20000000-0000-4000-8000-000000000001";
let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
 create role anon; create role authenticated; create role service_role;
 create table payments (lead_id uuid, status text);
 create table document_fingerprints (lead_id uuid, sha256 text, bucket text, path text, name text, account_label text, received_at timestamptz, unique(lead_id, sha256));
 create table bank_statement_uploads (id uuid, lead_id uuid, session_id text, account_label text, bank_account_id uuid, card_account_id uuid, files jsonb, file_count int, consent boolean, consent_at timestamptz, uploaded_at timestamptz);
 create table cis_documents (id uuid, lead_id uuid, files jsonb, revoked_at timestamptz, token_expires_at timestamptz, statements_received_at timestamptz, consent_at timestamptz);
 `);
  // Execute the latest real RPC, including its permission grants, in an isolated database.
  const files = readdirSync("supabase/migrations")
    .sort()
    .filter((name) =>
      readFileSync(`supabase/migrations/${name}`, "utf8").includes(
        "create or replace function public.commit_document_upload(",
      ),
    );
  const sql = readFileSync(`supabase/migrations/${files.at(-1)}`, "utf8");
  const start = sql.indexOf(
    "create or replace function public.commit_document_upload(",
  );
  const end = sql.indexOf(
    "grant execute on function public.commit_document_upload",
    start,
  );
  await db.exec(sql.slice(start, sql.indexOf(";", end) + 1));
}, 20_000);
afterAll(async () => {
  await db?.close();
});
beforeEach(async () => {
  await db.exec(
    "truncate payments, document_fingerprints, bank_statement_uploads, cis_documents;",
  );
  await db.query(
    "insert into cis_documents(id,lead_id,files,token_expires_at) values($1,$2,'[]',now()+interval '1 day')",
    [target, lead],
  );
});
async function upload(bucket: string) {
  return db.query("select commit_document_upload($1,$2,$3,$4,$5) as result", [
    lead,
    bucket,
    target,
    JSON.stringify([
      { name: "statement.pdf", path: "statement.pdf", sha256: "a".repeat(64) },
    ]),
    JSON.stringify({ consent_at: new Date().toISOString() }),
  ]);
}
it.each(["bank-statements", "cis-statements"])(
  "accepts unpaid %s evidence",
  async (bucket) => {
    const result = await upload(bucket);
    expect(result.rows[0]).toMatchObject({ result: { acceptedCount: 1 } });
  },
);
it.each(["bank-statements", "cis-statements"])(
  "rejects paid %s evidence without persisting any file",
  async (bucket) => {
    await db.query(
      "insert into payments(lead_id,status) values($1,'succeeded')",
      [lead],
    );
    await expect(upload(bucket)).rejects.toThrow(/contact support/i);
    expect(
      (
        await db.query(
          "select count(*)::int as count from document_fingerprints",
        )
      ).rows[0],
    ).toEqual({ count: 0 });
    expect(
      (
        await db.query(
          "select count(*)::int as count from bank_statement_uploads",
        )
      ).rows[0],
    ).toEqual({ count: 0 });
    expect((await db.query("select files from cis_documents")).rows[0]).toEqual(
      { files: [] },
    );
  },
);
