import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";

let db: PGlite;
const lead = "10000000-0000-4000-8000-000000000001";
const batch = "20000000-0000-4000-8000-000000000001";
const id = (n: number) =>
  `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(
    "create role anon; create role authenticated; create role service_role bypassrls;",
  );
  await db.exec(
    "create table public.document_batches(id uuid primary key,lead_id uuid,intake_kind text,upload_link_id uuid,superseded_at timestamptz); create table public.documents(id uuid primary key,batch_id uuid,lead_id uuid,document_type text,file_index integer,uploaded_at timestamptz default clock_timestamp(),removed_at timestamptz,sha256 text,storage_path text);",
  );
  await db.exec(
    "create table public.admin_audit_log(id uuid primary key,action text,outcome text,actor_id uuid,subject_id text,metadata jsonb);",
  );
  await db.exec(
    "create table public.payments(lead_id uuid,status text); create table public.document_parse_attempts(document_id uuid); create table public.document_parse_retries(document_id uuid,claimed_at timestamptz); create table public.document_pipeline_queue(batch_id uuid primary key,state text,reason text,next_attempt_at timestamptz,give_up_at timestamptz); create table public.document_pipeline_steps(id uuid primary key,batch_id uuid,document_id uuid,upload_link_id uuid,file_path text,lead_id uuid,step text,file_index integer,hop integer,outcome text,created_at timestamptz,claimed_at timestamptz,lease_expires_at timestamptz,detail text,finished_at timestamptz);",
  );
  await db.exec(
    "create table public.categorize_proposals(batch_id uuid,proposed_at timestamptz);",
  );
  await db.exec(
    "create table public.statement_send_permits(hold_id uuid,lead_id uuid,family text,sha256 text,audit_event_id uuid);",
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/20261020160000_ai_api_request_costs.sql",
      "utf8",
    ),
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/20261022170000_statement_ai_admission.sql",
      "utf8",
    ),
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/20261022180000_statement_ai_budget_activation.sql",
      "utf8",
    ),
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/20261022190000_statement_ai_late_cost_reconciliation.sql",
      "utf8",
    ),
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/20261022200000_cis_ai_admission.sql",
      "utf8",
    ),
  );
}, 20000);
afterAll(async () => db?.close());

async function prepare(n: number) {
  const result = await db.query<{ value: { kind: string; retryAt?: string } }>(
    "select public.prepare_statement_ai_admission($1,$2,$3,$4,'bank_parse','claude-opus-5',64000) as value",
    [id(n), lead, batch, id(100 + n)],
  );
  return result.rows[0].value;
}

it("atomically admits four physical requests and makes excess work wait without a ledger claim", async () => {
  const outcomes = await Promise.all([1, 2, 3, 4, 5].map(prepare));
  expect(outcomes.map((x) => x.kind).sort()).toEqual([
    "prepared",
    "prepared",
    "prepared",
    "prepared",
    "waiting_capacity",
  ]);
  expect(
    (
      await db.query<{ n: number }>(
        "select count(*)::integer as n from statement_ai_admissions",
      )
    ).rows[0].n,
  ).toBe(4);
  expect(
    (
      await db.query<{ n: number }>(
        "select count(*)::integer as n from ai_api_requests",
      )
    ).rows[0].n,
  ).toBe(0);
});

it("recovers a prepared crash without treating it as a model send", async () => {
  await db.query(
    "update statement_ai_admissions set expires_at=clock_timestamp()-interval '1 second' where id=$1",
    [id(1)],
  );
  expect((await prepare(6)).kind).toBe("prepared");
  const row = await db.query<{ state: string }>(
    "select state from statement_ai_admissions where id=$1",
    [id(1)],
  );
  expect(row.rows[0].state).toBe("canceled");
});

it("keeps a transmitted unknown outcome at maximum cost and allows only a reviewed budget envelope", async () => {
  await db.query(
    "update statement_ai_admissions set state='transmitted',transmitted_at=clock_timestamp(),expires_at=clock_timestamp()-interval '1 second' where id=$1",
    [id(2)],
  );
  expect((await prepare(7)).kind).toBe("prepared");
  const row = await db.query<{ state: string; cost: string }>(
    "select state,reserved_nano_usd::text as cost from statement_ai_admissions where id=$1",
    [id(2)],
  );
  expect(row.rows[0]).toEqual({ state: "uncertain", cost: "11600000000" });
  await db.query(
    "update statement_ai_admissions set state='uncertain',expires_at=clock_timestamp()-interval '1 second' where state='prepared'",
  );
  const more = [];
  for (let i = 0; i < 10; i++) {
    const outcome = await prepare(20 + i);
    more.push(outcome);
    if (outcome.kind === "prepared")
      await db.query(
        "update statement_ai_admissions set state='uncertain',expires_at=clock_timestamp()-interval '1 second' where id=$1",
        [id(20 + i)],
      );
  }
  expect(more.some((x) => x.kind === "budget_hold")).toBe(true);
});

it("denies browser roles the admission table and mutation RPCs", async () => {
  for (const role of ["anon", "authenticated"]) {
    const allowed = await db.query<{ table: boolean; rpc: boolean }>(
      "select has_table_privilege($1,'statement_ai_admissions','SELECT') as table,has_function_privilege($1,'prepare_statement_ai_admission(uuid,uuid,uuid,uuid,text,text,integer)','EXECUTE') as rpc",
      [role],
    );
    expect(allowed.rows[0]).toEqual({ table: false, rpc: false });
  }
});

it("does not burn a pipeline claim when AI capacity is saturated", async () => {
  await db.exec(
    "truncate statement_ai_admissions,ai_api_requests,document_pipeline_steps,document_pipeline_queue;",
  );
  await db.query(
    "insert into document_batches(id,lead_id,intake_kind) values($1,$2,'statement')",
    [batch, lead],
  );
  await db.query(
    "insert into documents(id,batch_id,lead_id,document_type,file_index,storage_path) values($1,$2,$3,'bank',0,'synthetic.pdf')",
    [id(100), batch, lead],
  );
  for (let n = 1; n <= 4; n++) expect((await prepare(n)).kind).toBe("prepared");
  const claim = async (n: number) =>
    (
      await db.query<{ value: { kind: string } }>(
        "select public.claim_budgeted_bank_pipeline_step($1,'parse',$2,0,0,$3) as value",
        [batch, id(100), id(n)],
      )
    ).rows[0].value;
  expect((await claim(10)).kind).toBe("waiting_capacity");
  expect(
    (
      await db.query<{ n: number }>(
        "select count(*)::integer as n from document_pipeline_steps",
      )
    ).rows[0].n,
  ).toBe(0);
  await db.query("select public.cancel_statement_ai_admission($1)", [id(1)]);
  expect((await claim(11)).kind).toBe("claimed");
  expect(
    (
      await db.query<{ n: number }>(
        "select count(*)::integer as n from document_pipeline_steps",
      )
    ).rows[0].n,
  ).toBe(1);
});

it("allows only one physical category send for an unpersisted batch", async () => {
  await db.exec(
    "truncate statement_ai_admissions,ai_api_requests,document_pipeline_queue;",
  );
  const first = id(50);
  const second = id(51);
  const prepared = await Promise.all(
    [first, second].map((requestId) =>
      db.query(
        "select public.prepare_statement_ai_admission($1,$2,$3,null,'merchant_category','claude-opus-5',16000)",
        [requestId, lead, batch],
      ),
    ),
  );
  expect(prepared).toHaveLength(2);
  const begin = async (requestId: string, auditId: string | null = null) =>
    (
      await db.query<{ value: { kind: string } }>(
        "select public.begin_controlled_category_request($1,$2,0,$3,$4,'claude-opus-5',clock_timestamp(),$5) as value",
        [requestId, requestId, lead, batch, auditId],
      )
    ).rows[0].value.kind;
  expect(await begin(first)).toBe("begun");
  expect(await begin(second)).toBe("needs_review");
  expect(
    (
      await db.query<{ n: number }>(
        "select count(*)::integer as n from ai_api_requests",
      )
    ).rows[0].n,
  ).toBe(1);
  const auditId = id(900);
  await db.query(
    "insert into admin_audit_log(id,action,outcome,actor_id,subject_id,metadata) values($1,'ai_category_retry_approved','success',$2,$3,$4)",
    [
      auditId,
      lead,
      batch,
      { evidence: "Synthetic response checked by staff." },
    ],
  );
  const approve = async (n: number) => {
    const requestId = id(n);
    await db.query(
      "select public.prepare_statement_ai_admission($1,$2,$3,null,'merchant_category','claude-opus-5',16000)",
      [requestId, lead, batch],
    );
    return begin(requestId, auditId);
  };
  expect(await approve(52)).toBe("begun");
  expect(await approve(53)).toBe("needs_review");
  expect(
    (
      await db.query<{ n: number }>(
        "select count(*)::integer as n from ai_api_requests",
      )
    ).rows[0].n,
  ).toBe(2);
});

it("opens a timed provider hold after three failed requests", async () => {
  await db.exec(
    "truncate statement_ai_admissions,ai_api_requests,document_pipeline_queue;",
  );
  for (let n = 1; n <= 3; n++)
    await db.query(
      "insert into ai_api_requests(id,operation_id,attempt_number,lead_id,stage,requested_model,started_at,completed_at,state,error_code) values($1,$1,0,$2,'bank_parse','claude-opus-5',clock_timestamp(),clock_timestamp(),'failed','connection_error')",
      [id(70 + n), lead],
    );
  const result = await prepare(80);
  expect(result.kind).toBe("provider_hold");
  expect(Date.parse(result.retryAt ?? "")).toBeGreaterThan(Date.now());
  expect(
    (
      await db.query<{ n: number }>(
        "select count(*)::integer as n from statement_ai_admissions",
      )
    ).rows[0].n,
  ).toBe(0);
});

it("reconciles priced usage and releases its slot in the ledger transaction", async () => {
  await db.exec(
    "truncate statement_ai_admissions,ai_api_requests,document_pipeline_queue;",
  );
  const requestId = id(90);
  expect((await prepare(90)).kind).toBe("prepared");
  await db.query(
    "update statement_ai_admissions set state='transmitted',transmitted_at=clock_timestamp() where id=$1",
    [requestId],
  );
  await db.query(
    "insert into ai_api_requests(id,operation_id,attempt_number,lead_id,document_id,batch_id,stage,requested_model,started_at) values($1,$1,0,$2,$3,$4,'bank_parse','claude-opus-5',clock_timestamp())",
    [requestId, lead, id(190), batch],
  );
  const quoted = await db.query<{ ok: boolean }>(
    "select public.finalize_ai_api_request($1,$2) as ok",
    [
      requestId,
      {
        state: "completed",
        completedAt: new Date().toISOString(),
        returnedModel: "claude-opus-5",
        messageId: "synthetic",
        stopReason: "end_turn",
        errorCode: null,
        usage: {
          inputTokens: 100,
          outputTokens: 50,
          cacheReadTokens: 0,
          cacheWrite5mTokens: 0,
          cacheWrite1hTokens: 0,
        },
        profile: {
          serviceTier: null,
          inferenceGeo: null,
          speed: "standard",
          hasServerToolCharges: false,
        },
        quote: {
          status: "priced",
          costNanoUsd: "2500000",
          rates: { version: "synthetic" },
        },
      },
    ],
  );
  expect(quoted.rows[0].ok).toBe(true);
  const row = await db.query<{ state: string; actual: string }>(
    "select state,actual_nano_usd::text as actual from statement_ai_admissions where id=$1",
    [requestId],
  );
  expect(row.rows[0]).toEqual({ state: "settled", actual: "2500000" });
  expect((await prepare(91)).kind).toBe("prepared");
});

it("excludes unknown requests before activation and reserves the maximum afterward", async () => {
  await db.exec(
    "truncate statement_ai_admissions,ai_api_requests,document_pipeline_queue;",
  );
  await db.query(
    "insert into ai_api_requests(id,operation_id,attempt_number,lead_id,stage,requested_model,started_at) values($1,$1,0,$2,'bank_parse','claude-opus-5',clock_timestamp()-interval '1 hour')",
    [id(200), lead],
  );
  expect((await prepare(201)).kind).toBe("prepared");
  await db.query("select public.cancel_statement_ai_admission($1)", [id(201)]);
  for (let n = 0; n < 8; n++)
    await db.query(
      "insert into ai_api_requests(id,operation_id,attempt_number,lead_id,stage,requested_model,started_at) values($1,$1,0,$2,'bank_parse','claude-opus-5',clock_timestamp())",
      [id(210 + n), lead],
    );
  expect((await prepare(230)).kind).toBe("budget_hold");
});

it("reconciles a late known cost against only its own expired permit", async () => {
  await db.exec(
    "truncate statement_ai_admissions,ai_api_requests,document_pipeline_queue;",
  );
  const late = id(250);
  const current = id(251);
  expect((await prepare(250)).kind).toBe("prepared");
  await db.query(
    "update statement_ai_admissions set state='transmitted',transmitted_at=clock_timestamp(),expires_at=clock_timestamp()-interval '1 second' where id=$1",
    [late],
  );
  await db.query(
    "insert into ai_api_requests(id,operation_id,attempt_number,lead_id,document_id,batch_id,stage,requested_model,started_at) values($1,$1,0,$2,$3,$4,'bank_parse','claude-opus-5',clock_timestamp())",
    [late, lead, id(350), batch],
  );
  expect((await prepare(251)).kind).toBe("prepared");
  await db.query(
    "update ai_api_requests set state='completed',completed_at=clock_timestamp(),usage_status='known',pricing_status='priced',input_tokens=1,output_tokens=1,cache_read_tokens=0,cache_write_5m_tokens=0,cache_write_1h_tokens=0,cost_nano_usd=500000,rate_snapshot='{}'::jsonb,price_version_id='synthetic' where id=$1",
    [late],
  );
  const rows = await db.query<{
    id: string;
    state: string;
    actual: string | null;
  }>(
    "select id,state,actual_nano_usd::text as actual from statement_ai_admissions where id in ($1,$2) order by id",
    [late, current],
  );
  expect(rows.rows).toEqual([
    { id: late, state: "settled", actual: "500000" },
    { id: current, state: "prepared", actual: null },
  ]);
});

const cisLead = "10000000-0000-4000-8000-000000000002";
const cisBatch = "20000000-0000-4000-8000-000000000002";
const cisUpload = "40000000-0000-4000-8000-000000000002";
const cisDocument = "50000000-0000-4000-8000-000000000002";

async function seedCisDocument() {
  await db.query(
    "insert into document_batches(id,lead_id,intake_kind,upload_link_id) values($1,$2,'cis',$3) on conflict(id) do nothing",
    [cisBatch, cisLead, cisUpload],
  );
  await db.query(
    "insert into documents(id,batch_id,lead_id,document_type,file_index,storage_path) values($1,$2,$3,'cis',0,'synthetic-cis.pdf') on conflict(id) do nothing",
    [cisDocument, cisBatch, cisLead],
  );
}

async function claimCis(n: number) {
  return (
    await db.query<{ value: { kind: string; id?: string } }>(
      "select public.claim_budgeted_cis_pipeline_file($1,$2,0,0,$3) as value",
      [cisUpload, cisDocument, id(n)],
    )
  ).rows[0].value;
}

it("makes CIS wait durably without a claim when shared AI capacity is full", async () => {
  await db.exec(
    "truncate statement_ai_admissions,ai_api_requests,document_pipeline_steps,document_pipeline_queue,cis_pipeline_queue;",
  );
  await seedCisDocument();
  for (let n = 1; n <= 4; n++) expect((await prepare(n)).kind).toBe("prepared");
  expect((await claimCis(500)).kind).toBe("waiting_capacity");
  expect(
    (
      await db.query<{ n: number }>(
        "select count(*)::integer as n from document_pipeline_steps",
      )
    ).rows[0].n,
  ).toBe(0);
  const wait = await db.query<{ state: string; reason: string }>(
    "select state,reason from cis_pipeline_queue where upload_link_id=$1",
    [cisUpload],
  );
  expect(wait.rows[0]).toEqual({ state: "paused", reason: "waiting_capacity" });
  await db.query("select public.cancel_statement_ai_admission($1)", [id(1)]);
  // A duplicate delivery cannot jump ahead of the durable due time.
  expect((await claimCis(501)).kind).toBe("paused");
  await db.query(
    "update cis_pipeline_queue set next_attempt_at=clock_timestamp()-interval '1 second' where upload_link_id=$1",
    [cisUpload],
  );
  expect((await claimCis(501)).kind).toBe("claimed");
  const admission = await db.query<{ state: string }>(
    "select state from statement_ai_admissions where id=$1",
    [id(501)],
  );
  expect(admission.rows[0].state).toBe("prepared");
});

it("refuses a duplicate CIS delivery after an uncertain send was blocked", async () => {
  await db.exec(
    "truncate statement_ai_admissions,ai_api_requests,document_pipeline_steps,cis_pipeline_queue;",
  );
  await seedCisDocument();
  await db.query(
    "insert into cis_pipeline_queue(upload_link_id,state,reason) values($1,'blocked','needs_review')",
    [cisUpload],
  );
  expect((await claimCis(614)).kind).toBe("blocked");
  expect(
    (
      await db.query<{ n: number }>(
        "select count(*)::integer as n from statement_ai_admissions",
      )
    ).rows[0].n,
  ).toBe(0);
});

it("rearms a blocked CIS due row in the audited retry permit transaction", async () => {
  await db.exec("truncate cis_pipeline_queue,statement_send_permits;");
  await seedCisDocument();
  await db.query("update documents set sha256=$2 where id=$1", [
    cisDocument,
    "a".repeat(64),
  ]);
  await db.query(
    "insert into cis_pipeline_queue(upload_link_id,state,reason) values($1,'blocked','needs_review')",
    [cisUpload],
  );
  await db.query(
    "insert into statement_send_permits(hold_id,lead_id,family,sha256,audit_event_id) values($1,$2,'cis',$3,$4)",
    [id(615), cisLead, "a".repeat(64), id(616)],
  );
  const due = await db.query<{ state: string; reason: string | null }>(
    "select state,reason from cis_pipeline_queue where upload_link_id=$1",
    [cisUpload],
  );
  expect(due.rows[0]).toEqual({ state: "pending", reason: null });
  await expect(
    db.query(
      "insert into statement_send_permits(hold_id,lead_id,family,sha256,audit_event_id) values($1,$2,'cis',$3,$4)",
      [id(617), cisLead, "b".repeat(64), id(618)],
    ),
  ).rejects.toThrow();
  expect(
    (
      await db.query<{ n: number }>(
        "select count(*)::integer as n from statement_send_permits",
      )
    ).rows[0].n,
  ).toBe(1);
});

it("holds CIS on real reserved spend and removes the former 600-step global stop", async () => {
  await db.exec(
    "truncate statement_ai_admissions,ai_api_requests,document_pipeline_steps,cis_pipeline_queue;",
  );
  await seedCisDocument();
  await db.query(
    "insert into statement_ai_admissions(id,lead_id,batch_id,document_id,stage,state,reserved_nano_usd,expires_at) select ('30000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,$1,$2,$3,'cis_parse','uncertain',11600000000,clock_timestamp()-interval '1 second' from generate_series(600,607) i",
    [cisLead, cisBatch, cisDocument],
  );
  expect((await claimCis(610)).kind).toBe("budget_hold");
  await db.exec("truncate statement_ai_admissions,cis_pipeline_queue;");
  await db.query(
    "insert into document_pipeline_steps(id,upload_link_id,lead_id,step,outcome,created_at) select ('30000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,$1,$2,'cis_parse','succeeded',clock_timestamp() from generate_series(1000,1599) i",
    [id(999), id(998)],
  );
  expect((await claimCis(611)).kind).toBe("claimed");
});

it("keeps the CIS submission and lead runaway guards", async () => {
  await db.exec(
    "truncate statement_ai_admissions,ai_api_requests,document_pipeline_steps,cis_pipeline_queue;",
  );
  await seedCisDocument();
  await db.query(
    "insert into document_pipeline_steps(id,upload_link_id,lead_id,step,outcome,created_at) select ('30000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,$1,$2,'cis_parse','failed',clock_timestamp() from generate_series(2000,2029) i",
    [cisUpload, cisLead],
  );
  expect((await claimCis(612)).kind).toBe("blocked");
  await db.exec("truncate document_pipeline_steps,cis_pipeline_queue;");
  await db.query(
    "insert into document_pipeline_steps(id,upload_link_id,lead_id,step,outcome,created_at) select ('30000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,$1,$2,'cis_parse','failed',clock_timestamp() from generate_series(2100,2189) i",
    [id(997), cisLead],
  );
  const wait = await claimCis(613);
  expect(wait.kind).toBe("paused");
  const row = await db.query<{ reason: string; due: boolean }>(
    "select reason,next_attempt_at>clock_timestamp() as due from cis_pipeline_queue where upload_link_id=$1",
    [cisUpload],
  );
  expect(row.rows[0]).toEqual({ reason: "lead_daily_allowance", due: true });
});

it("puts CIS on a timed provider hold without claiming or sending", async () => {
  await db.exec(
    "truncate statement_ai_admissions,ai_api_requests,document_pipeline_steps,cis_pipeline_queue;",
  );
  await seedCisDocument();
  for (let n = 1; n <= 3; n++)
    await db.query(
      "insert into ai_api_requests(id,operation_id,attempt_number,lead_id,stage,requested_model,started_at,completed_at,state,error_code) values($1,$1,0,$2,'cis_parse','claude-opus-5',clock_timestamp(),clock_timestamp(),'failed','connection_error')",
      [id(2500 + n), cisLead],
    );
  expect((await claimCis(2504)).kind).toBe("provider_hold");
  const row = await db.query<{ reason: string; due: boolean }>(
    "select reason,next_attempt_at>clock_timestamp() as due from cis_pipeline_queue where upload_link_id=$1",
    [cisUpload],
  );
  expect(row.rows[0]).toEqual({ reason: "provider_hold", due: true });
  expect(
    (
      await db.query<{ n: number }>(
        "select count(*)::integer as n from document_pipeline_steps",
      )
    ).rows[0].n,
  ).toBe(0);
});

it("keeps the CIS due queue and controlled claim unavailable to browser roles", async () => {
  for (const role of ["anon", "authenticated"]) {
    const privileges = await db.query<{ table: boolean; rpc: boolean }>(
      "select has_table_privilege($1,'cis_pipeline_queue','SELECT') as table,has_function_privilege($1,'claim_budgeted_cis_pipeline_file(uuid,uuid,integer,integer,uuid)','EXECUTE') as rpc",
      [role],
    );
    expect(privileges.rows[0]).toEqual({ table: false, rpc: false });
  }
});
