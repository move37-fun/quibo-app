import { existsSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

const lead = "10000000-0000-4000-8000-000000000001";
let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create table leads(id uuid primary key); create table statement_accounts(id uuid primary key);
    create table payments(lead_id uuid,status text); create table return_authorizations(lead_id uuid);
    create table document_fingerprints(lead_id uuid,sha256 text,bucket text,path text,name text,
      account_label text,received_at timestamptz,unique(lead_id,sha256));
    create table document_pipeline_steps(batch_id uuid,upload_link_id uuid,outcome text,lease_expires_at timestamptz);
    create table document_pipeline_queue(batch_id uuid primary key,state text,reason text,next_attempt_at timestamptz,give_up_at timestamptz);
    create table document_parse_retries(document_id uuid primary key,batch_id uuid,claimed_at timestamptz);
    create table categorize_proposals(batch_id uuid);
    create table statement_file_decisions(lead_id uuid,batch_id uuid,file_index int,file_path text,
      source_type text,action text,decided_at timestamptz);`);
  await db.exec(
    readFileSync(
      "supabase/migrations/20261007170000_shared_document_inventory.sql",
      "utf8",
    ),
  );
  const migration =
    "supabase/migrations/20261020130000_automatic_document_reupload.sql";
  if (existsSync(migration)) await db.exec(readFileSync(migration, "utf8"));
}, 20000);
afterAll(async () => {
  await db?.close();
});
beforeEach(async () => {
  await db.exec(`truncate leads,documents,document_batches,upload_links,document_parse_attempts,
    payments,return_authorizations,document_fingerprints,document_pipeline_queue,
    statement_file_decisions,document_parse_retries,document_pipeline_steps cascade;`);
  await db.query("insert into leads values ($1)", [lead]);
});

async function fixture(type = "bank") {
  const batch = crypto.randomUUID();
  const id = crypto.randomUUID();
  await db.query(
    `insert into document_batches(id,lead_id,intake_kind,account_label,consent,consent_at)
    values ($1,$2,$3,'Original account',true,now())`,
    [batch, lead, type === "cis" ? "cis" : "statement"],
  );
  await db.query(
    `insert into documents(id,batch_id,lead_id,document_type,file_index,storage_bucket,
    storage_path,name,mime_type,size_bytes,sha256) values ($1,$2,$3,$4,0,$5,'lead/failed.pdf',
    'failed.pdf','application/pdf',42,$6)`,
    [
      id,
      batch,
      lead,
      type,
      type === "cis" ? "cis-statements" : "bank-statements",
      "a".repeat(64),
    ],
  );
  await fail(id, type);
  return { id, batch };
}
async function fail(id: string, type = "bank") {
  await db.query(
    `insert into document_parse_attempts(document_id,document_type,lead_id,outcome,recon_code,model)
    values ($1,$2,$3,'failed','transport_failed','fixture')`,
    [id, type, lead],
  );
}
async function replace(
  id: string,
  automatic = true,
  path = "lead/retry.pdf",
  hash = "a".repeat(64),
) {
  const r = await db.query<{ result: { documentId: string; batchId: string } }>(
    "select replace_failed_customer_document($1,$2,$3,$4) as result",
    [
      lead,
      id,
      JSON.stringify({
        path,
        name: "replacement.pdf",
        type: "application/pdf",
        size: 42,
        sha256: hash,
      }),
      automatic,
    ],
  );
  return r.rows[0].result;
}
it("installs the atomic replacement operation", async () => {
  expect(
    (
      await db.query<{ name: string | null }>(
        "select to_regprocedure('public.replace_failed_customer_document(uuid,uuid,jsonb,boolean)')::text as name",
      )
    ).rows[0].name,
  ).toBeTruthy();
});
it.each(["bank", "cis", "credit_card"])(
  "gives %s one automatic retry and a fresh allowance after manual replacement",
  async (type) => {
    const { id } = await fixture(type);
    const first = await replace(id);
    await fail(first.documentId, type);
    await expect(
      replace(first.documentId, true, "lead/third.pdf"),
    ).rejects.toThrow(/retry already used/i);
    const manual = await replace(
      first.documentId,
      false,
      "lead/manual.pdf",
      "b".repeat(64),
    );
    await fail(manual.documentId, type);
    await replace(
      manual.documentId,
      true,
      "lead/manual-retry.pdf",
      "b".repeat(64),
    );
    expect(
      (
        await db.query(
          "select name,document_type from documents where removed_at is null",
        )
      ).rows,
    ).toEqual([{ name: "replacement.pdf", document_type: type }]);
  },
);
it("preserves sibling IDs, successful readings and account boundaries", async () => {
  const { id, batch } = await fixture();
  const sibling = crypto.randomUUID();
  await db.query(
    `insert into documents(id,batch_id,lead_id,document_type,file_index,storage_bucket,storage_path,name)
    values ($1,$2,$3,'bank',1,'bank-statements','lead/good.pdf','good.pdf')`,
    [sibling, batch, lead],
  );
  await db.query(
    `insert into document_parse_attempts(document_id,document_type,outcome,model)
    values ($1,'bank','reconciled','fixture')`,
    [sibling],
  );
  const next = await replace(id);
  expect(
    (
      await db.query("select batch_id,name from documents where id=$1", [
        sibling,
      ])
    ).rows[0],
  ).toEqual({ batch_id: next.batchId, name: "good.pdf" });
  expect(
    (
      await db.query(
        "select count(*)::int as n from document_parse_attempts where document_id=$1",
        [sibling],
      )
    ).rows[0],
  ).toEqual({ n: 1 });
  expect(
    (
      await db.query("select account_label from document_batches where id=$1", [
        next.batchId,
      ])
    ).rows[0],
  ).toEqual({ account_label: "Original account" });
});
it("refuses stale requests and rolls back a replacement that conflicts with an existing file", async () => {
  const { id } = await fixture();
  await db.query(
    `insert into document_fingerprints(lead_id,sha256,bucket,path,name)
    values ($1,$2,'bank-statements','lead/existing.pdf','existing.pdf')`,
    [lead, "b".repeat(64)],
  );
  await expect(
    replace(id, false, "lead/duplicate.pdf", "b".repeat(64)),
  ).rejects.toThrow();
  expect(
    (await db.query("select removed_at from documents where id=$1", [id]))
      .rows[0],
  ).toEqual({ removed_at: null });
  await replace(id);
  await expect(replace(id, true, "lead/racing.pdf")).rejects.toThrow(
    /not found/i,
  );
  expect(
    (
      await db.query(
        "select count(*)::int as n from documents where removed_at is null",
      )
    ).rows[0],
  ).toEqual({ n: 1 });
});
it.each(["paid", "authorised"])(
  "refuses %s cases before changing any document",
  async (state) => {
    const { id } = await fixture();
    await db.query(
      state === "paid"
        ? "insert into payments values ($1,'succeeded')"
        : "insert into return_authorizations values ($1)",
      [lead],
    );
    await expect(replace(id)).rejects.toThrow(/authorised/i);
    expect(
      (await db.query("select removed_at from documents where id=$1", [id]))
        .rows[0],
    ).toEqual({ removed_at: null });
  },
);

it("waits for live sibling processing before swapping its batch", async () => {
  const { id, batch } = await fixture();
  await db.query(
    "insert into document_pipeline_steps values ($1,null,'claimed',now()+interval '10 minutes')",
    [batch],
  );
  expect(await replace(id)).toMatchObject({ pending: true });
  expect(
    (await db.query("select removed_at from documents where id=$1", [id]))
      .rows[0],
  ).toEqual({ removed_at: null });
  await db.query("update document_pipeline_steps set outcome='succeeded'");
  expect(await replace(id)).toHaveProperty("documentId");
});

it("cannot obtain a third parse through the legacy retry RPC", async () => {
  const { id } = await fixture();
  const replacement = await replace(id);
  const result = await db.query<{ result: { ok: boolean } }>(
    "select request_canonical_bank_parse_retry($1,$2,$3) as result",
    [replacement.documentId, replacement.batchId, lead],
  );
  expect(result.rows[0].result).toEqual({ ok: false });
  expect(
    (await db.query("select count(*)::int as n from document_parse_retries"))
      .rows[0],
  ).toEqual({ n: 0 });
});
it("does not expose replacement mutation to browser database roles", async () => {
  for (const role of ["anon", "authenticated"]) {
    const result = await db.query<{ allowed: boolean }>(
      "select has_function_privilege($1,'public.replace_failed_customer_document(uuid,uuid,jsonb,boolean)','EXECUTE') as allowed",
      [role],
    );
    expect(result.rows[0].allowed).toBe(false);
  }
});

it("a legacy retry consumes the same allowance before automatic recovery can run", async () => {
  const { id, batch } = await fixture();
  await db.query(
    `insert into document_parse_attempts(document_id,document_type,lead_id,outcome,recon_code,model,parsed_at)
    values ($1,'bank',$2,'failed','invalid_response','fixture',clock_timestamp()+interval '1 second')`,
    [id, lead],
  );
  const result = await db.query<{ result: { ok: boolean } }>(
    "select request_canonical_bank_parse_retry($1,$2,$3) as result",
    [id, batch, lead],
  );
  expect(result.rows[0].result).toEqual({ ok: true });
  await expect(replace(id)).rejects.toThrow(/retry already used/i);
});

it("keeps receipt and sibling positions stable during independent replacements", async () => {
  const { id, batch } = await fixture();
  await db.query("update documents set file_index=1 where id=$1", [id]);
  await db.query(
    `insert into documents(batch_id,lead_id,document_type,file_index,storage_bucket,storage_path,name)
    values ($1,$2,'bank',0,'bank-statements','lead/first.pdf','first.pdf')`,
    [batch, lead],
  );
  const next = await replace(id);
  expect(
    (
      await db.query(
        "select storage_path,file_index from documents where removed_at is null order by file_index",
      )
    ).rows,
  ).toEqual([
    { storage_path: "lead/first.pdf", file_index: 0 },
    { storage_path: "lead/retry.pdf", file_index: 1 },
  ]);
  const receipt = await db.query<{ same: boolean }>(
    "select a.uploaded_at=b.uploaded_at as same from document_batches a,document_batches b where a.id=$1 and b.id=$2",
    [batch, next.batchId],
  );
  expect(receipt.rows[0].same).toBe(true);
});
