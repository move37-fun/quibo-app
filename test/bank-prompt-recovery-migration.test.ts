import { existsSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";

let db: PGlite;
const id = (n: number) =>
  `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const lead = id(1),
  batch = id(2),
  document = id(3),
  actor = id(4),
  old = id(5),
  next = id(6),
  category = id(7);
const hash = "a".repeat(64),
  oldHash = "b".repeat(64),
  nextHash = "c".repeat(64);
const manifest = [{ id: document, sha256: hash }];
const migration =
  "supabase/migrations/20261103100000_failed_bank_prompt_recovery.sql";
async function value(sql: string, params: unknown[] = []) {
  return (await db.query<{ value: Record<string, unknown> }>(sql, params))
    .rows[0].value;
}
const review = () =>
  value("select review_failed_bank_prompt_recovery($1) as value", [batch]);
const recover = (
  overrides: {
    old?: string;
    next?: string;
    manifest?: unknown;
    actor?: string;
  } = {},
) =>
  value(
    "select recover_failed_bank_prompt($1,$2,$3,$4::jsonb,$5,$6) as value",
    [
      batch,
      overrides.old ?? old,
      overrides.next ?? next,
      JSON.stringify(overrides.manifest ?? manifest),
      overrides.actor ?? actor,
      "Reviewed failed synthetic batch against approved prompt",
    ],
  );
const begin = () =>
  value("select begin_bank_parse_execution($1,$2,$3) as value", [
    batch,
    document,
    hash,
  ]);
async function request(execution?: string) {
  await db.query(
    `insert into ai_api_requests(id,operation_id,attempt_number,lead_id,document_id,batch_id,stage,requested_model,started_at${execution ? ",bank_parse_execution_id" : ""})
    values($1,$1,0,$2,$3,$4,'bank_parse','claude-opus-5',clock_timestamp()${execution ? ",$5" : ""})`,
    [id(20), lead, document, batch, ...(execution ? [execution] : [])],
  );
}

beforeAll(async () => {
  db = new PGlite();
  for (const file of [
    "test/fixtures/bank-prompt-recovery/schema.sql",
    "supabase/migrations/20261013160000_canonical_document_pipeline.sql",
    "supabase/migrations/20261020160000_ai_api_request_costs.sql",
    "supabase/migrations/20261022100000_durable_statement_holds.sql",
    "supabase/migrations/20261022110000_guarded_statement_requests.sql",
    "supabase/migrations/20261022170000_statement_ai_admission.sql",
  ])
    await db.exec(readFileSync(file, "utf8"));
  if (existsSync(migration)) await db.exec(readFileSync(migration, "utf8"));
}, 20000);
beforeEach(async () => {
  await db.exec("begin");
  await db.query(
    "insert into profiles values($1,'synthetic-admin@example.invalid','admin')",
    [actor],
  );
  await db.query("insert into leads values($1,false)", [lead]);
  await db.query(
    "insert into ai_prompt_versions values($1,'bank_parse',1,'published',false,$3,'old'),($2,'bank_parse',2,'published',true,$4,'new')",
    [old, next, oldHash, nextHash],
  );
  await db.query(
    "insert into document_batches(id,lead_id,prompt_version_ids) values($1,$2,$3)",
    [
      batch,
      lead,
      JSON.stringify({ bank_parse: old, merchant_category: category }),
    ],
  );
  await db.query(
    "insert into documents(id,batch_id,lead_id,sha256,storage_path) values($1,$2,$3,$4,'synthetic.pdf')",
    [document, batch, lead, hash],
  );
  await db.query(
    "insert into document_parse_attempts(document_id,lead_id,outcome,recon_code,parsed,prompt_sha256) values($1,$2,'failed','missing_balances','{}',$3)",
    [document, lead, oldHash],
  );
});
afterEach(async () => {
  await db.exec("rollback");
});
afterAll(async () => {
  await db?.close();
});

it("installs the governed recovery contract", async () => {
  const row = await db.query<{ name: string | null }>(
    "select to_regprocedure('recover_failed_bank_prompt(uuid,uuid,uuid,jsonb,uuid,text)')::text as name",
  );
  expect(row.rows[0].name).not.toBeNull();
});

it("repins only bank extraction and atomically audits the exact reviewed manifest", async () => {
  expect(await review()).toMatchObject({
    kind: "eligible",
    manifest,
    oldPrompt: { id: old },
    newPrompt: { id: next },
  });
  expect(await recover()).toMatchObject({ kind: "recovered", generation: 1 });
  const b = await db.query<{
    prompt_version_ids: unknown;
    bank_prompt_recovery_generation: number;
  }>(
    "select prompt_version_ids,bank_prompt_recovery_generation from document_batches",
  );
  expect(b.rows[0]).toEqual({
    prompt_version_ids: { bank_parse: next, merchant_category: category },
    bank_prompt_recovery_generation: 1,
  });
  const audit = await db.query<{
    actor_id: string;
    actor_email: string;
    metadata: unknown;
  }>("select actor_id,actor_email,metadata from admin_audit_log");
  expect(audit.rows).toHaveLength(1);
  expect(audit.rows[0]).toMatchObject({
    actor_id: actor,
    actor_email: "synthetic-admin@example.invalid",
    metadata: {
      manifest,
      oldPromptId: old,
      newPromptId: next,
      oldPromptHash: oldHash,
      newPromptHash: nextHash,
    },
  });
  expect(
    (await db.query("select * from document_parse_attempts")).rows,
  ).toHaveLength(1);
});

it.each([
  ["changed hash", { manifest: [{ id: document, sha256: "d".repeat(64) }] }],
  ["omitted document", { manifest: [] }],
  ["duplicate document", { manifest: [...manifest, ...manifest] }],
  ["changed old pin", { old: id(99) }],
  ["changed active prompt", { next: id(99) }],
  ["non-admin", { actor: id(99) }],
])(
  "refuses %s without mutation or successful audit",
  async (_name, overrides) => {
    expect(await recover(overrides)).toMatchObject({ kind: "refused" });
    expect((await db.query("select * from admin_audit_log")).rows).toHaveLength(
      0,
    );
    expect(
      (
        await db.query<{ pin: string }>(
          "select prompt_version_ids->>'bank_parse' as pin from document_batches",
        )
      ).rows[0].pin,
    ).toBe(old);
  },
);

it.each([
  ["mixed batch", "update documents set document_type='credit_card'"],
  ["test case", "update leads set is_test=true"],
  ["superseded batch", "update document_batches set superseded_at=now()"],
  ["missing fingerprint", "update documents set sha256=null"],
  [
    "reconciled history",
    "update document_parse_attempts set outcome='reconciled'",
  ],
  [
    "proposals",
    `insert into categorize_proposals(batch_id) values('${batch}')`,
  ],
  [
    "unresolved claim",
    `insert into document_pipeline_steps(id,batch_id,document_id,file_path,step,file_index,hop,outcome,lease_expires_at) values('${id(30)}','${batch}','${document}','synthetic.pdf','bank_parse',0,0,'claimed',now()-interval '1 day')`,
  ],
  ["paid return", `insert into payments values('${lead}','succeeded')`],
  ["authorized return", `insert into return_authorizations values('${lead}')`],
  [
    "uncertain admission",
    `insert into statement_ai_admissions(id,lead_id,batch_id,document_id,stage,state,reserved_nano_usd,expires_at) values('${id(30)}','${lead}','${batch}','${document}','bank_parse','uncertain',1,now())`,
  ],
  [
    "unresolved hold",
    `insert into document_processing_holds(document_id,lead_id,family,sha256,reason) values('${document}','${lead}','bank','${hash}','uncertain_ai')`,
  ],
])("refuses %s", async (_name, sql) => {
  await db.exec(sql);
  expect(await review()).toMatchObject({ kind: "refused" });
  expect(await recover()).toMatchObject({ kind: "refused" });
});

it("refuses known executions even after the provider ledger has completed", async () => {
  const e = await begin();
  await request(String(e.id));
  await db.exec(
    "update ai_api_requests set state='completed',completed_at=clock_timestamp()",
  );
  expect(await recover()).toMatchObject({ kind: "refused" });
  expect(
    await value("select finish_bank_parse_execution($1) as value", [e.id]),
  ).toMatchObject({ kind: "unfinished" });
});

it("finishes only after result persistence, then permits recovery", async () => {
  const e = await begin();
  await request(String(e.id));
  await db.exec(
    "update ai_api_requests set state='completed',completed_at=clock_timestamp()",
  );
  await db.query(
    "insert into document_parse_attempts(document_id,lead_id,outcome,parsed,prompt_sha256,bank_parse_execution_id) values($1,$2,'failed','{}',$3,$4)",
    [document, lead, oldHash, e.id],
  );
  expect(
    await value("select finish_bank_parse_execution($1) as value", [e.id]),
  ).toMatchObject({ kind: "finished" });
  expect(await recover()).toMatchObject({ kind: "recovered" });
});

it("a legacy pending request committed first prevents recovery", async () => {
  await request();
  expect(await recover()).toMatchObject({ kind: "refused" });
});

it("recovery committed first prevents legacy request and result writes", async () => {
  expect(await recover()).toMatchObject({ kind: "recovered" });
  await db.exec("savepoint rejected_request");
  await expect(request()).rejects.toThrow(/execution|recovery/i);
  await db.exec("rollback to rejected_request");
  await db.exec("savepoint rejected_attempt");
  await expect(
    db.query(
      "insert into document_parse_attempts(document_id,lead_id,outcome,parsed,prompt_sha256) values($1,$2,'failed','{}',$3)",
      [document, lead, oldHash],
    ),
  ).rejects.toThrow(/execution|recovery/i);
  await db.exec("rollback to rejected_attempt");
});

it("a recovered batch accepts only current registered execution evidence", async () => {
  const stale = await begin();
  await value("select finish_bank_parse_execution($1) as value", [stale.id]);
  await recover();
  await db.exec("savepoint stale");
  await expect(request(String(stale.id))).rejects.toThrow(
    /execution|recovery/i,
  );
  await db.exec("rollback to stale");
  const fresh = await begin();
  expect(fresh).toMatchObject({
    generation: 1,
    promptVersionId: next,
    promptSha256: nextHash,
  });
  await request(String(fresh.id));
  expect((await db.query("select * from ai_api_requests")).rows).toHaveLength(
    1,
  );
});

it("audit insertion failure rolls back the pin and generation", async () => {
  await db.exec(
    "create function reject_recovery_audit() returns trigger language plpgsql as $$ begin raise exception 'audit unavailable'; end $$; create trigger reject_audit before insert on admin_audit_log for each row execute function reject_recovery_audit(); savepoint audit",
  );
  await expect(recover()).rejects.toThrow("audit unavailable");
  await db.exec("rollback to audit");
  expect(
    (
      await db.query<{ pin: string }>(
        "select prompt_version_ids->>'bank_parse' as pin from document_batches",
      )
    ).rows[0].pin,
  ).toBe(old);
});

it("denies browser roles mutation RPCs and execution evidence", async () => {
  for (const role of ["anon", "authenticated"]) {
    const r = await db.query<{ rpc: boolean; table: boolean }>(
      "select has_function_privilege($1,'recover_failed_bank_prompt(uuid,uuid,uuid,jsonb,uuid,text)','EXECUTE') as rpc,has_table_privilege($1,'bank_parse_executions','SELECT') as table",
      [role],
    );
    expect(r.rows[0]).toEqual({ rpc: false, table: false });
  }
});

it.each([false, true])(
  "preserves existing guarded admission with controlled=%s",
  async (controlled) => {
    await recover();
    const execution = await begin();
    const req = {
      id: id(40),
      operationId: id(41),
      attemptNumber: 0,
      documentId: document,
      leadId: lead,
      batchId: batch,
      stage: "bank_parse",
      requestedModel: "claude-opus-5",
      startedAt: new Date().toISOString(),
      sha256: hash,
    };
    if (controlled)
      await value(
        "select prepare_statement_ai_admission($1,$2,$3,$4,'bank_parse','claude-opus-5',64000) as value",
        [req.id, lead, batch, document],
      );
    expect(
      await value(
        "select begin_bank_execution_request($1,$2::jsonb,$3) as value",
        [execution.id, JSON.stringify(req), controlled],
      ),
    ).toMatchObject({ kind: "begun" });
    const rows = await db.query<{ bank_parse_execution_id: string }>(
      "select bank_parse_execution_id from ai_api_requests",
    );
    expect(rows.rows[0].bank_parse_execution_id).toBe(execution.id);
    if (controlled)
      expect(
        (
          await db.query<{ state: string }>(
            "select state from statement_ai_admissions",
          )
        ).rows[0].state,
      ).toBe("transmitted");
  },
);

it("does not bypass an unresolved hold through the versioned request wrapper", async () => {
  await recover();
  const execution = await begin();
  await db.query(
    "select record_processing_hold($1,$2,'bank',$3,'uncertain_ai',null,null)",
    [document, lead, hash],
  );
  const req = {
    id: id(40),
    operationId: id(41),
    attemptNumber: 0,
    documentId: document,
    leadId: lead,
    batchId: batch,
    stage: "bank_parse",
    requestedModel: "claude-opus-5",
    startedAt: new Date().toISOString(),
    sha256: hash,
  };
  expect(
    await value(
      "select begin_bank_execution_request($1,$2::jsonb,false) as value",
      [execution.id, JSON.stringify(req)],
    ),
  ).toMatchObject({ kind: "needs_review" });
  expect((await db.query("select * from ai_api_requests")).rows).toHaveLength(
    0,
  );
});

it.each([null, oldHash])(
  "rejects a saved parsed payload without current prompt hash: %s",
  async (prompt) => {
    await recover();
    const execution = await begin();
    await db.exec("savepoint bad_prompt");
    await expect(
      db.query(
        "insert into document_parse_attempts(document_id,lead_id,outcome,parsed,prompt_sha256,bank_parse_execution_id) values($1,$2,'failed','{}',$3,$4)",
        [document, lead, prompt, execution.id],
      ),
    ).rejects.toThrow(/prompt/i);
    await db.exec("rollback to bad_prompt");
  },
);

it("refuses a changed active prompt after review and a same-pin no-op", async () => {
  const snapshot = await review();
  expect(snapshot.kind).toBe("eligible");
  await db.exec("update ai_prompt_versions set is_active=not is_active");
  expect(await recover()).toMatchObject({
    kind: "refused",
    reason: "already_current",
  });
  expect((await db.query("select * from admin_audit_log")).rows).toHaveLength(
    0,
  );
});

it("a canonical move after review cannot recover the old batch manifest", async () => {
  await db.query(
    "insert into document_batches(id,lead_id,prompt_version_ids) select $1,lead_id,prompt_version_ids from document_batches where id=$2",
    [id(50), batch],
  );
  await db.query("update documents set batch_id=$1 where id=$2", [
    id(50),
    document,
  ]);
  expect(await recover()).toMatchObject({
    kind: "refused",
    reason: "empty_batch",
  });
});
