import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

let db: PGlite;
const lead = "10000000-0000-4000-8000-000000000001";
const payment = "20000000-0000-4000-8000-000000000001";
const auth = "30000000-0000-4000-8000-000000000001";
const artifact = "40000000-0000-4000-8000-000000000001";
const declaration = "50000000-0000-4000-8000-000000000001";
const digest = "a".repeat(64);
let purchase: string;
// Execute the actual migration in a private PostgreSQL runtime, never quibo-test.
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create table leads (id uuid primary key, tax_year text, tax_region text, verified_profile_id uuid);
    create table payments (id uuid primary key, lead_id uuid, status text);
    create table return_authorizations (id uuid primary key, lead_id uuid, tax_year text);
    create table return_declarations (id uuid primary key, lead_id uuid,
      confirm_accurate boolean, confirm_personally_responsible boolean,
      confirm_checked_income_expenses boolean, confirm_nothing_omitted boolean,
      declaration_version text);
    create table prepared_return_artifacts (id uuid primary key, lead_id uuid,
      status text, figure_digest text, expires_at timestamptz);
    create table question_submissions (id uuid primary key default gen_random_uuid(), lead_id uuid, profile_id uuid, tax_year text, source text, payload jsonb);
    create table vehicles (id uuid primary key default gen_random_uuid(), lead_id uuid, profile_id uuid, created_lead_id uuid);
    create function tg_question_submissions_before_authorization() returns trigger language plpgsql as $$ begin return new; end; $$;
    create trigger question_submissions_before_authorization before insert on question_submissions for each row execute function tg_question_submissions_before_authorization();
  `);
  for (const table of [
    "customer_document_removals",
    "bank_statement_uploads",
    "parsed_statements",
    "categorize_proposals",
    "statement_file_decisions",
    "cis_documents",
    "parsed_cis_statements",
    "cis_review_confirmations",
    "cis_statement_pipeline_steps",
  ]) {
    await db.exec(
      `create table ${table} (id uuid primary key default gen_random_uuid(), lead_id uuid, state text);`,
    );
  }
  await db.exec(
    readFileSync(
      new URL(
        "../supabase/migrations/20261008160000_paid_return_revisions.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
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
beforeEach(async () => {
  // Immutable evidence is not deleted through application roles. Truncate is test setup only.
  await db.exec(`truncate paid_return_revisions, paid_return_purchases, return_revision_sources,
    payments, return_authorizations, return_declarations, prepared_return_artifacts,
    question_submissions, leads, parsed_cis_statements restart identity cascade;`);
  await db.query<Record<string, unknown>>(
    `insert into leads values ($1,'2025/26','rest_of_uk',null);
  `,
    [lead],
  );
  await db.query<Record<string, unknown>>(
    `insert into return_authorizations values ($1,$2,'2025/26')`,
    [auth, lead],
  );
  await db.query<Record<string, unknown>>(
    `insert into payments(id,lead_id,status,return_authorization_id) values($1,$2,'succeeded',$3)`,
    [payment, lead, auth],
  );
  purchase = (
    await db.query<{ id: string }>(
      `insert into paid_return_purchases(lead_id,tax_year,payment_id,original_authorization_id) values($1,'2025/26',$2,$3) returning id`,
      [lead, payment, auth],
    )
  ).rows[0].id;
});
async function start(
  predecessor: string | null = null,
  filed = false,
  ack = false,
) {
  return (
    await db.query<{ r: { id: string } }>(
      `select start_paid_return_revision($1,$2,$3,$4,null) r`,
      [purchase, predecessor, filed ? "filed" : "not_filed", ack],
    )
  ).rows[0].r;
}
async function publish(id: string, version: number) {
  return (
    await db.query<{
      r: { kind: string; code?: string; revision?: { version: number } };
    }>(
      `select publish_paid_return_revision($1,$2,$3,$4,$5,$6,$7,'{}','{}') r`,
      [
        id,
        lead,
        JSON.stringify({ taxYear: "2025/26", box20: 5000 }),
        digest,
        version,
        declaration,
        artifact,
      ],
    )
  ).rows[0].r;
}
async function evidence(id: string) {
  await db.query<Record<string, unknown>>(
    `insert into return_declarations(id,lead_id,confirm_accurate,confirm_personally_responsible,
    confirm_checked_income_expenses,confirm_nothing_omitted,declaration_version,revision_id,figure_digest)
    values($1,$2,true,true,true,true,'test',$3,$4)`,
    [declaration, lead, id, digest],
  );
  await db.query<Record<string, unknown>>(
    `insert into prepared_return_artifacts values($1,$2,'staged',$3,now()+interval '30 days')`,
    [artifact, lead, digest],
  );
}
describe("paid revision database protections", () => {
  it("records post-payment scope history without opening a revision or invalidating purchased figures", async () => {
    const before = (
      await db.query<{ v: number }>(
        "select return_revision_source_version($1) v",
        [lead],
      )
    ).rows[0].v;
    for (const answer of ["yes", "no", "yes"]) {
      await db.query(
        `insert into return_scope_answers(id,lead_id,authorization_id,tax_year,actor_kind,answer,question_id,question_version,prompt,description,choices)
        values(gen_random_uuid(),$1,$2,'2025/26','token',$3,'return.additional_pages','1','Question','Description','[]')`,
        [lead, auth, answer],
      );
    }
    expect(
      (
        await db.query<{ v: number }>(
          "select return_revision_source_version($1) v",
          [lead],
        )
      ).rows[0].v,
    ).toBe(before);
    expect(
      (
        await db.query<{ n: number }>(
          "select count(*)::int n from question_submissions",
        )
      ).rows[0].n,
    ).toBe(0);
    expect(
      (
        await db.query<{ answer: string }>(
          "select answer from return_scope_answers order by seq",
        )
      ).rows.map((row) => row.answer),
    ).toEqual(["yes", "no", "yes"]);
  });
  it("reuses the active draft and rejects a foreign predecessor or missing filed acknowledgment", async () => {
    const a = await start();
    expect(await start()).toEqual(a);
    await expect(start(crypto.randomUUID())).rejects.toThrow("predecessor");
    await expect(start(null, true, false)).rejects.toThrow("guidance");
  });
  it("serializes concurrent publication and keeps confirmed evidence immutable", async () => {
    const a = await start();
    await evidence(a.id);
    const source = (
      await db.query<{ v: number }>(
        `select return_revision_source_version($1) v`,
        [lead],
      )
    ).rows[0].v;
    const [x, y] = await Promise.all([
      publish(a.id, source),
      publish(a.id, source),
    ]);
    expect(x).toEqual(y);
    expect(x).toMatchObject({ kind: "published", revision: { version: 1 } });
    await expect(
      db.query(`update paid_return_revisions set snapshot='{}' where id=$1`, [
        a.id,
      ]),
    ).rejects.toThrow("immutable");
    await expect(
      db.query(`delete from paid_return_purchases where id=$1`, [purchase]),
    ).rejects.toThrow("immutable");
    expect(
      (
        await db.query<Record<string, unknown>>(
          `select status from prepared_return_artifacts where id=$1`,
          [artifact],
        )
      ).rows,
    ).toEqual([{ status: "ready" }]);
  });
  it("invalidates consent after a parsed CIS write and refuses stale publication", async () => {
    const a = await start();
    await evidence(a.id);
    const source = (
      await db.query<{ v: number }>(
        `select return_revision_source_version($1) v`,
        [lead],
      )
    ).rows[0].v;
    await db.query<Record<string, unknown>>(
      `insert into parsed_cis_statements(lead_id) values($1)`,
      [lead],
    );
    expect(await publish(a.id, source)).toMatchObject({
      kind: "error",
      code: "figure_changed",
    });
    expect(
      (
        await db.query<Record<string, unknown>>(
          `select count(*)::int n from paid_return_revisions where status='published'`,
        )
      ).rows[0].n,
    ).toBe(0);
  });
  it("keeps revision declarations immutable before and after publication", async () => {
    const a = await start();
    await evidence(a.id);
    await expect(
      db.query(`update return_declarations set figure_digest=$1 where id=$2`, [
        "b".repeat(64),
        declaration,
      ]),
    ).rejects.toThrow("immutable");
    await expect(
      db.query(`delete from return_declarations where id=$1`, [declaration]),
    ).rejects.toThrow("immutable");
  });
  it("requires the active owned revision at answer write time, including after publication", async () => {
    const insert = (id: string | null) =>
      db.query(
        `insert into question_submissions(lead_id,tax_year,payload,return_revision_id) values($1,'2025/26','{"version":1,"entries":[]}',$2)`,
        [lead, id],
      );
    await expect(insert(null)).rejects.toThrow("revision_required");
    const a = await start();
    await insert(a.id);
    await evidence(a.id);
    const v = (
      await db.query<{ v: number }>(
        `select return_revision_source_version($1) v`,
        [lead],
      )
    ).rows[0].v;
    expect(await publish(a.id, v)).toMatchObject({ kind: "published" });
    await expect(insert(a.id)).rejects.toThrow("revision_required");
  });
  it("creates a vehicle and its declaration atomically inside the active revision only", async () => {
    const call = (id: string | null) =>
      db.query<{ id: string }>(
        `select create_vehicle_with_submission($1,null,'Work van','van','2025/26',$2) id`,
        [lead, id],
      );
    await expect(call(null)).rejects.toThrow("revision_required");
    expect(
      (await db.query<{ n: number }>(`select count(*)::int n from vehicles`))
        .rows[0].n,
    ).toBe(0);
    const draft = await start();
    const vehicle = await call(draft.id);
    expect(vehicle.rows[0].id).toBeTruthy();
    expect(
      (
        await db.query<{ id: string }>(
          `select return_revision_id id from question_submissions where lead_id=$1`,
          [lead],
        )
      ).rows[0].id,
    ).toBe(draft.id);
  });
  it("enables RLS and denies application roles every evidence/RPC permission", async () => {
    for (const table of [
      "paid_return_purchases",
      "paid_return_revisions",
      "return_revision_sources",
    ]) {
      expect(
        (
          await db.query<Record<string, unknown>>(
            `select relrowsecurity r from pg_class where relname=$1`,
            [table],
          )
        ).rows[0].r,
      ).toBe(true);
      expect(
        (
          await db.query<Record<string, unknown>>(
            `select has_table_privilege('anon',$1,'SELECT') p`,
            [table],
          )
        ).rows[0].p,
      ).toBe(false);
    }
    expect(
      (
        await db.query<Record<string, unknown>>(
          `select has_function_privilege('authenticated','start_paid_return_revision(uuid,uuid,text,boolean,uuid)','EXECUTE') p`,
        )
      ).rows[0].p,
    ).toBe(false);
  });
});
