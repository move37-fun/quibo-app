import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";

let db: PGlite;
const lead = "10000000-0000-4000-8000-000000000001";
const auth = "20000000-0000-4000-8000-000000000001";
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create table leads(id uuid primary key);
    create table return_authorizations(id uuid primary key);
    insert into leads values('${lead}'); insert into return_authorizations values('${auth}');`);
  await db.exec(
    readFileSync(
      new URL(
        "../supabase/migrations/20261021120000_return_scope_answers.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
}, 20_000);
afterAll(async () => {
  await db?.close();
});
async function insert(answer: string, id = crypto.randomUUID()) {
  return db.query<{
    id: string;
    seq: number;
    answer: string;
    submitted_at: string;
  }>(
    `insert into return_scope_answers
    (id,lead_id,authorization_id,tax_year,actor_kind,answer,question_id,question_version,prompt,description,choices)
    values($1,$2,$3,'2025/26','token',$4,'return.additional_pages','1','Question','Description','[]') returning *`,
    [id, lead, auth, answer],
  );
}
it("preserves Yes, No, Yes as three ordered, server-timestamped events", async () => {
  const rows = [];
  for (const answer of ["yes", "no", "yes"])
    rows.push((await insert(answer)).rows[0]);
  expect(rows.map((row) => row.answer)).toEqual(["yes", "no", "yes"]);
  expect(Number(rows[1].seq)).toBeGreaterThan(Number(rows[0].seq));
  expect(Number(rows[2].seq)).toBeGreaterThan(Number(rows[1].seq));
  expect(
    rows.every((row) => Number.isFinite(Date.parse(row.submitted_at))),
  ).toBe(true);
  await expect(
    db.query("update return_scope_answers set answer='no' where id=$1", [
      rows[0].id,
    ]),
  ).rejects.toThrow("append-only");
  await expect(
    db.query("delete from return_scope_answers where id=$1", [rows[0].id]),
  ).rejects.toThrow("append-only");
  await expect(insert("no", rows[0].id)).rejects.toThrow("duplicate key");
});
it("enforces valid answers, enables RLS and denies public API roles all access", async () => {
  await expect(insert("maybe")).rejects.toThrow();
  const rls = await db.query<{ enabled: boolean }>(
    "select relrowsecurity enabled from pg_class where relname='return_scope_answers'",
  );
  expect(rls.rows[0].enabled).toBe(true);
  for (const role of ["anon", "authenticated"]) {
    const grants = await db.query<{ allowed: boolean }>(
      "select has_table_privilege($1,'return_scope_answers','SELECT,INSERT,UPDATE,DELETE') allowed",
      [role],
    );
    expect(grants.rows[0].allowed).toBe(false);
  }
});
