import { existsSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { sourceStatement } from "./helpers/bank-source-pdf";

let db: PGlite;
const id = (n: number) =>
  `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const lead = id(1),
  batch = id(2),
  document = id(3),
  attempt = id(4),
  run = id(5);
const hash = "a".repeat(64),
  version = "2026-11-03.2";
const migration =
  "supabase/migrations/20261103120000_bank_source_validation.sql";
async function value(
  sql: string,
  params: unknown[] = [],
): Promise<Record<string, unknown>> {
  return (await db.query<{ value: Record<string, unknown> }>(sql, params))
    .rows[0].value;
}
const snapshot = () =>
  value("select bank_source_snapshot($1,$2,null,$3) as value", [
    batch,
    document,
    version,
  ]);
const begin = (expected: unknown) =>
  value("select begin_bank_source_validation($1::jsonb) as value", [
    JSON.stringify(expected),
  ]);
const finish = (
  claim: unknown,
  result: unknown = {
    kind: "verified",
    evidence: {
      validatorVersion: version,
      pageCount: 1,
      rowCount: 5,
      pageNumberCue: true,
      currency: "GBP",
      periodStart: "2026-05-01",
      periodEnd: "2026-05-31",
      accountNumberLast4: "0099",
      openingBalancePrinted: false,
      closingBalancePrinted: false,
      orderedRowsDigest: "b".repeat(64),
    },
  },
) =>
  value("select finish_bank_source_validation($1,$2::jsonb) as value", [
    claim,
    JSON.stringify(result),
  ]);
const current = () =>
  value("select get_current_bank_source_validations($1,null,$2) as value", [
    batch,
    version,
  ]);

beforeAll(async () => {
  db = new PGlite();
  for (const file of [
    "test/fixtures/bank-prompt-recovery/schema.sql",
    "supabase/migrations/20261013160000_canonical_document_pipeline.sql",
    "supabase/migrations/20261020160000_ai_api_request_costs.sql",
    "supabase/migrations/20261022100000_durable_statement_holds.sql",
    "supabase/migrations/20261022110000_guarded_statement_requests.sql",
    "supabase/migrations/20261022170000_statement_ai_admission.sql",
    "supabase/migrations/20261103100000_failed_bank_prompt_recovery.sql",
  ])
    await db.exec(readFileSync(file, "utf8"));
  await db.exec(
    "create table ai_test_runs(id uuid primary key,test_lead_id uuid,status text,manifest jsonb); create table statement_file_decisions(batch_id uuid,file_path text,action text);",
  );
  if (existsSync(migration)) await db.exec(readFileSync(migration, "utf8"));
  await db.exec(
    "alter table categorize_proposals add column id uuid default gen_random_uuid(), add column reused_from_proposal_id uuid;",
  );
  const downstream =
    "supabase/migrations/20261103121000_bank_source_proposal_binding.sql";
  if (existsSync(downstream)) await db.exec(readFileSync(downstream, "utf8"));
  const resume = "supabase/migrations/20261103122000_bank_source_resume.sql";
  if (existsSync(resume)) await db.exec(readFileSync(resume, "utf8"));
  const graphics =
    "supabase/migrations/20261103180000_bank_source_graphics_version.sql";
  if (existsSync(graphics)) await db.exec(readFileSync(graphics, "utf8"));
}, 20000);
beforeEach(async () => {
  await db.exec("begin");
  await db.query("insert into leads values($1,false)", [lead]);
  await db.query("insert into document_batches(id,lead_id) values($1,$2)", [
    batch,
    lead,
  ]);
  await db.query(
    "insert into documents(id,batch_id,lead_id,sha256,storage_path) values($1,$2,$3,$4,'synthetic.pdf')",
    [document, batch, lead, hash],
  );
  await db.query(
    "insert into document_parse_attempts(id,document_id,lead_id,outcome,recon_code,parsed) values($1,$2,$3,'failed','missing_balances',$4::jsonb)",
    [attempt, document, lead, JSON.stringify(sourceStatement())],
  );
});

it("audits and reenrolls saved evidence without resetting source attempts or AI budgets", async () => {
  await db.query(
    "insert into profiles values($1,'synthetic@example.invalid','admin')",
    [id(90)],
  );
  await db.query(
    "insert into document_pipeline_queue(batch_id,state,give_up_at) values($1,'blocked',now()-interval '1 day')",
    [batch],
  );
  const s = await snapshot();
  const claim = await begin(s);
  const resumed = await value(
    "select resume_bank_source_validation($1,$2::jsonb,$3) as value",
    [batch, JSON.stringify([s]), id(90)],
  );
  expect(resumed).toMatchObject({ kind: "queued" });
  expect(
    (
      await db.query(
        "select state,give_up_at>now() as active from document_pipeline_queue",
      )
    ).rows,
  ).toEqual([{ state: "pending", active: true }]);
  expect(
    (await db.query("select id from bank_source_validation_attempts")).rows,
  ).toEqual([{ id: claim.id }]);
  expect((await db.query("select action from admin_audit_log")).rows).toEqual([
    { action: "bank_source_validation_resumed" },
  ]);
  expect(
    (
      await db.query<{ count: number }>(
        "select count(*)::int as count from ai_api_requests",
      )
    ).rows[0].count,
  ).toBe(0);
});

it("refuses resume for terminal source evidence", async () => {
  await db.query(
    "insert into profiles values($1,'synthetic@example.invalid','admin')",
    [id(90)],
  );
  const s = await snapshot();
  const resume = () =>
    value("select resume_bank_source_validation($1,$2::jsonb,$3) as value", [
      batch,
      JSON.stringify([s]),
      id(90),
    ]);
  const claim = await begin(s);
  await finish(claim.id, { kind: "rejected", reason: "unsupported_pdf" });
  expect(await resume()).toMatchObject({ kind: "refused" });
  expect(
    (await db.query("select * from document_pipeline_queue")).rows,
  ).toHaveLength(0);
});

it.each([
  [
    "stale parse",
    `insert into document_parse_attempts(document_id,lead_id,parsed) values('${document}','${lead}',null)`,
  ],
  [
    "held source",
    `insert into statement_file_decisions values('${batch}','synthetic.pdf','hold')`,
  ],
  [
    "frozen return",
    `insert into return_authorizations(lead_id) values('${lead}')`,
  ],
  [
    "unread sibling",
    `insert into documents(id,batch_id,lead_id,sha256) values('${id(91)}','${batch}','${lead}','${hash}')`,
  ],
  [
    "requested parse retry",
    `insert into document_parse_retries(document_id,batch_id) values('${document}','${batch}')`,
  ],
])("refuses historical resume after %s", async (_name, mutation) => {
  await db.query(
    "insert into profiles values($1,'synthetic@example.invalid','admin')",
    [id(90)],
  );
  const s = await snapshot();
  await db.exec(mutation);
  expect(
    await value(
      "select resume_bank_source_validation($1,$2::jsonb,$3) as value",
      [batch, JSON.stringify([s]), id(90)],
    ),
  ).toMatchObject({ kind: "refused" });
  expect(
    (await db.query("select * from document_pipeline_queue")).rows,
  ).toHaveLength(0);
});
afterEach(async () => {
  await db.exec("rollback");
});
afterAll(async () => {
  await db?.close();
});

it("binds immutable verification to canonical evidence without another AI send", async () => {
  const s = await snapshot();
  expect(s).toMatchObject({
    documentId: document,
    attemptId: attempt,
    sha256: hash,
    recoveryGeneration: 0,
    testRunId: null,
  });
  const claim = await begin(s);
  expect(claim).toMatchObject({ kind: "claimed" });
  expect(await begin(s)).toMatchObject({ kind: "busy" });
  expect(await finish(claim.id)).toMatchObject({ kind: "verified" });
  expect(await begin(s)).toMatchObject({ kind: "verified" });
  expect(await current()).toMatchObject({
    kind: "available",
    validations: [{ snapshot: s, result: { kind: "verified" } }],
  });
  expect((await db.query("select * from ai_api_requests")).rows).toHaveLength(
    0,
  );
  expect(
    (await db.query("select * from bank_running_balance_validations")).rows,
  ).toHaveLength(1);
});
it.each([
  "sha256",
  "attemptId",
  "parseDigest",
  "manifestDigest",
  "recoveryGeneration",
  "testRunId",
])("rejects a changed %s at admission", async (key) => {
  const s = await snapshot();
  s[key] =
    key === "recoveryGeneration"
      ? 9
      : key.endsWith("Id")
        ? id(99)
        : "c".repeat(64);
  expect(await begin(s)).toMatchObject({
    kind: key === "testRunId" ? "unavailable" : "stale",
  });
  expect(
    (await db.query("select * from bank_source_validation_attempts")).rows,
  ).toHaveLength(0);
});
it.each([
  ["removed document", "update documents set removed_at=now()"],
  ["superseded batch", "update document_batches set superseded_at=now()"],
  ["wrong family", "update documents set document_type='credit_card'"],
  ["paid return", `insert into payments values('${lead}','succeeded')`],
  ["authorised return", `insert into return_authorizations values('${lead}')`],
  [
    "processing hold",
    `insert into document_processing_holds(document_id,lead_id,family,sha256,reason) values('${document}','${lead}','bank','${hash}','uncertain_ai')`,
  ],
  [
    "customer hold",
    `insert into statement_file_decisions values('${batch}','synthetic.pdf','hold')`,
  ],
  ["test/live mismatch", "update leads set is_test=true"],
])("refuses %s without accepting evidence", async (_label, sql) => {
  const s = await snapshot();
  await db.exec(sql);
  expect((await begin(s)).kind).not.toBe("claimed");
  expect(
    (await db.query("select * from bank_running_balance_validations")).rows,
  ).toHaveLength(0);
});
it("does not accept underneath an uncertain physical AI transmission", async () => {
  const s = await snapshot();
  await db.query(
    "insert into ai_api_requests(id,operation_id,attempt_number,lead_id,document_id,batch_id,stage,requested_model,started_at) values($1,$1,0,$2,$3,$4,'bank_parse','model',now())",
    [id(20), lead, document, batch],
  );
  expect(await begin(s)).toMatchObject({ kind: "unavailable" });
});
it("invalidates a result after any new attempt, including parsed-null", async () => {
  const claim = await begin(await snapshot());
  await finish(claim.id);
  await db.query(
    "insert into document_parse_attempts(document_id,lead_id,outcome,parsed) values($1,$2,'failed',null)",
    [document, lead],
  );
  expect(await current()).toMatchObject({ kind: "available", validations: [] });
  expect(
    (await db.query("select * from bank_running_balance_validations")).rows,
  ).toHaveLength(1);
});
it.each(["hash", "manifest", "generation", "attempt"])(
  "rejects completion if %s changes during extraction",
  async (kind) => {
    const claim = await begin(await snapshot());
    if (kind === "hash")
      await db.exec(`update documents set sha256='${"d".repeat(64)}'`);
    if (kind === "manifest")
      await db.query(
        "insert into documents(id,batch_id,lead_id,sha256,storage_path) values($1,$2,$3,$4,'extra.pdf')",
        [id(8), batch, lead, hash],
      );
    if (kind === "generation")
      await db.exec(
        "update document_batches set bank_prompt_recovery_generation=1",
      );
    if (kind === "attempt")
      await db.query(
        "insert into document_parse_attempts(document_id,lead_id,outcome,parsed) values($1,$2,'failed',null)",
        [document, lead],
      );
    expect(await finish(claim.id)).toMatchObject({ kind: "stale" });
    expect(
      (await db.query("select * from bank_running_balance_validations")).rows,
    ).toHaveLength(0);
  },
);
it("terminates deterministic rejection without repeated extraction", async () => {
  const s = await snapshot();
  const claim = await begin(s);
  expect(
    await finish(claim.id, { kind: "rejected", reason: "unsupported_layout" }),
  ).toMatchObject({ kind: "rejected" });
  expect(await begin(s)).toMatchObject({ kind: "rejected" });
  expect(
    (await db.query("select * from bank_source_validation_attempts")).rows,
  ).toHaveLength(1);
});
it("bounds transient local work at two attempts and records exhaustion", async () => {
  const s = await snapshot();
  const first = await begin(s);
  expect(await finish(first.id, { kind: "transient" })).toMatchObject({
    kind: "retry",
  });
  const second = await begin(s);
  expect(second.kind).toBe("claimed");
  expect(await finish(second.id, { kind: "transient" })).toMatchObject({
    kind: "rejected",
    reason: "technical_exhaustion",
  });
  expect(await begin(s)).toMatchObject({
    kind: "rejected",
    reason: "technical_exhaustion",
  });
  expect(
    (await db.query("select * from bank_source_validation_attempts")).rows,
  ).toHaveLength(2);
});
it("bounds recovery of terminated Workers using before-work expiring claims", async () => {
  const s = await snapshot();
  for (let i = 0; i < 2; i++) {
    expect(await begin(s)).toMatchObject({ kind: "claimed" });
    // Database clock simulation; production updates remain forbidden.
    await db.exec(
      "alter table bank_source_validation_attempts disable trigger bank_source_attempt_guard; update bank_source_validation_attempts set expires_at=now()-interval '1 second'; alter table bank_source_validation_attempts enable trigger bank_source_attempt_guard;",
    );
  }
  expect(await begin(s)).toMatchObject({
    kind: "rejected",
    reason: "technical_exhaustion",
  });
});
it("separates synthetic test-run scope from live evidence", async () => {
  await db.exec("update leads set is_test=true");
  await db.query("insert into ai_test_runs values($1,$2,'running',$3::jsonb)", [
    run,
    lead,
    JSON.stringify([{ documentId: document, batchId: batch, sha256: hash }]),
  ]);
  await db.query("update document_parse_attempts set test_run_id=$1", [run]);
  const s = await value("select bank_source_snapshot($1,$2,$3,$4) as value", [
    batch,
    document,
    run,
    version,
  ]);
  const claim = await begin(s);
  expect(claim.kind).toBe("claimed");
  await finish(claim.id);
  expect(await current()).toMatchObject({ kind: "available", validations: [] });
});
it("keeps results immutable and API roles unable to submit successful verdicts", async () => {
  const claim = await begin(await snapshot());
  await finish(claim.id);
  const grants = await db.query<{ allowed: boolean }>(
    "select has_function_privilege('anon','finish_bank_source_validation(uuid,jsonb)','EXECUTE') or has_function_privilege('authenticated','begin_bank_source_validation(jsonb)','EXECUTE') as allowed",
  );
  expect(grants.rows[0].allowed).toBe(false);
  await db.exec("savepoint immutable");
  await expect(
    db.exec("delete from bank_running_balance_validations"),
  ).rejects.toThrow(/immutable/);
  await db.exec("rollback to immutable");
});

it.each(["pageCount", "rowCount", "currency", "orderedRowsDigest"])(
  "refuses null %s in successful evidence",
  async (field) => {
    const claim = await begin(await snapshot());
    const evidence = {
      validatorVersion: version,
      pageCount: 1,
      rowCount: 5,
      currency: "GBP",
      orderedRowsDigest: "b".repeat(64),
      [field]: null,
    };
    await expect(
      finish(claim.id, { kind: "verified", evidence }),
    ).rejects.toThrow(/Invalid bank source evidence/);
  },
);

it("requires current source evidence on categorisation and refuses stale commits", async () => {
  const claim = await begin(await snapshot());
  const verified = await finish(claim.id);
  await db.exec("savepoint legacy");
  await expect(
    db.query("insert into categorize_proposals(batch_id) values($1)", [batch]),
  ).rejects.toThrow(/source evidence/);
  await db.exec("rollback to legacy");
  await db.query(
    "insert into categorize_proposals(batch_id,bank_source_validation_ids) values($1,$2::uuid[])",
    [batch, [verified.validationId]],
  );
  await db.query(
    "insert into document_parse_attempts(document_id,lead_id,outcome,parsed) values($1,$2,'failed',null)",
    [document, lead],
  );
  await db.exec("savepoint stale");
  await expect(
    db.query(
      "insert into categorize_proposals(batch_id,bank_source_validation_ids) values($1,$2::uuid[])",
      [batch, [verified.validationId]],
    ),
  ).rejects.toThrow(/source evidence/);
  await db.exec("rollback to stale");
});

it("keeps verified input usable while categorisation reserves its own AI slot", async () => {
  const claim = await begin(await snapshot());
  await finish(claim.id);
  await db.query(
    "insert into statement_ai_admissions(id,lead_id,batch_id,stage,state,reserved_nano_usd,expires_at) values($1,$2,$3,'merchant_category','prepared',1,now()+interval '5 minutes')",
    [id(60), lead, batch],
  );
  expect(await current()).toMatchObject({
    kind: "available",
    validations: [{ result: { kind: "verified" } }],
  });
});

it("refuses authorisation from source evidence invalidated during figure assembly", async () => {
  const claim = await begin(await snapshot());
  const verified = await finish(claim.id);
  await db.exec("savepoint no_binding");
  await expect(
    db.query("insert into return_authorizations(lead_id) values($1)", [lead]),
  ).rejects.toThrow(/document revision is stale/);
  await db.exec("rollback to no_binding");
  await db.query(
    "insert into document_parse_attempts(document_id,lead_id,outcome,parsed) values($1,$2,'failed',null)",
    [document, lead],
  );
  await db.exec("savepoint invalidated");
  await expect(
    db.query(
      "insert into return_authorizations(lead_id,bank_source_validation_ids) values($1,$2::uuid[])",
      [lead, [verified.validationId]],
    ),
  ).rejects.toThrow(/document revision is stale/);
  await db.exec("rollback to invalidated");
});
it("freezes current source evidence with authorisation", async () => {
  const claim = await begin(await snapshot());
  const verified = await finish(claim.id);
  await db.query(
    "insert into return_authorizations(lead_id,bank_source_validation_ids) values($1,$2::uuid[])",
    [lead, [verified.validationId]],
  );
  expect(
    (
      await db.query(
        "select bank_source_validation_ids from return_authorizations",
      )
    ).rows,
  ).toEqual([{ bank_source_validation_ids: [verified.validationId] }]);
});

it("refuses laundering a source-bound proposal through replacement reuse", async () => {
  const claim = await begin(await snapshot());
  const verified = await finish(claim.id);
  const inserted = await db.query<{ id: string }>(
    "insert into categorize_proposals(batch_id,bank_source_validation_ids) values($1,$2::uuid[]) returning id",
    [batch, [verified.validationId]],
  );
  await db.query("insert into document_batches(id,lead_id) values($1,$2)", [
    id(80),
    lead,
  ]);
  await expect(
    db.query(
      "insert into categorize_proposals(batch_id,reused_from_proposal_id) values($1,$2)",
      [id(80), inserted.rows[0].id],
    ),
  ).rejects.toThrow(/source evidence/);
});

it("refuses ambiguous latest attempts with identical timestamps", async () => {
  await db.query(
    "insert into document_parse_attempts(id,document_id,lead_id,outcome,parsed,parsed_at) select '00000000-0000-4000-8000-000000000000',document_id,lead_id,'failed',null,parsed_at from document_parse_attempts where id=$1",
    [attempt],
  );
  expect(await snapshot()).toBeNull();
});

it("refuses failed-prompt recovery once running balances have source evidence", async () => {
  await db.query(
    "insert into ai_prompt_versions values($1,'bank_parse',1,'published',false,$3,'old'),($2,'bank_parse',2,'published',true,$4,'new')",
    [id(90), id(91), "c".repeat(64), "d".repeat(64)],
  );
  await db.query("update document_batches set prompt_version_ids=$1::jsonb", [
    JSON.stringify({ bank_parse: id(90) }),
  ]);
  expect(
    await value("select review_failed_bank_prompt_recovery($1) as value", [
      batch,
    ]),
  ).toMatchObject({ kind: "eligible" });
  const claim = await begin(await snapshot());
  await finish(claim.id);
  expect(
    await value("select review_failed_bank_prompt_recovery($1) as value", [
      batch,
    ]),
  ).toEqual({ kind: "refused", reason: "source_verified_evidence" });
});

it.each(["rejected", "verified"])(
  "reenrolls old %s snapshots under the new validator without reusing evidence or sending AI",
  async (kind) => {
    const old = await value(
      "select bank_source_snapshot($1,$2,null,$3) as value",
      [batch, document, "2026-11-03.1"],
    );
    const claim = await begin(old);
    await finish(
      claim.id,
      kind === "rejected"
        ? { kind, reason: "unsupported_pdf" }
        : {
            kind,
            evidence: {
              validatorVersion: "2026-11-03.1",
              pageCount: 1,
              rowCount: 5,
              pageNumberCue: true,
              currency: "GBP",
              periodStart: "2026-05-01",
              periodEnd: "2026-05-31",
              accountNumberLast4: "0099",
              openingBalancePrinted: false,
              closingBalancePrinted: false,
              orderedRowsDigest: "b".repeat(64),
            },
          },
    );
    expect(
      (
        await db.query(
          "select current_bank_source_validation_ids($1,null) as ids",
          [batch],
        )
      ).rows,
    ).toEqual([{ ids: [] }]);
    expect(
      (
        await db.query(
          "select current_lead_bank_source_validation_ids($1) as ids",
          [lead],
        )
      ).rows,
    ).toEqual([{ ids: [] }]);
    await db.query(
      "insert into profiles values($1,'synthetic@example.invalid','admin')",
      [id(90)],
    );
    const next = await snapshot();
    expect(
      await value(
        "select resume_bank_source_validation($1,$2::jsonb,$3) as value",
        [batch, JSON.stringify([next]), id(90)],
      ),
    ).toMatchObject({ kind: "queued" });
    const fresh = await begin(next);
    expect(fresh).toMatchObject({ kind: "claimed" });
    expect(fresh.id).not.toBe(claim.id);
    expect(
      (
        await db.query(
          "select count(*)::int as count from bank_source_validation_attempts",
        )
      ).rows,
    ).toEqual([{ count: 2 }]);
    expect(
      (
        await db.query(
          "select count(*)::int as count from bank_running_balance_validations",
        )
      ).rows,
    ).toEqual([{ count: 1 }]);
    expect(
      (
        await db.query(
          "select count(*)::int as count from document_parse_attempts",
        )
      ).rows,
    ).toEqual([{ count: 1 }]);
    expect(
      (await db.query("select count(*)::int as count from ai_api_requests"))
        .rows,
    ).toEqual([{ count: 0 }]);
    expect(await finish(fresh.id)).toMatchObject({ kind: "verified" });
    expect((await current()).validations).toHaveLength(1);
  },
);
