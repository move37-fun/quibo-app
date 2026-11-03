/** Real, independent PostgreSQL sessions. Never accepts a remote database URL. */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";

const container = "quibo-bank-recovery-postgres";
const inspect = JSON.parse(
  execFileSync("docker", ["inspect", container], { encoding: "utf8" }),
)[0];
assert.deepEqual(inspect.NetworkSettings.Ports["5432/tcp"], [
  { HostIp: "127.0.0.1", HostPort: "55442" },
]);
const database = `source_test_${Date.now()}`;
const args = [
  "exec",
  "-i",
  container,
  "psql",
  "-U",
  "postgres",
  "-d",
  database,
  "-qAt",
  "-v",
  "ON_ERROR_STOP=1",
];
const sql = (text) =>
  execFileSync("docker", args, {
    input: text,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();
const id = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const hash = "a".repeat(64);
const source = JSON.parse(
  readFileSync(
    "test/fixtures/ai-intake-corpus/12-running-balance-statements/01-separate-columns/inputs/source.json",
    "utf8",
  ),
).statement;
const manifest = JSON.stringify([{ id: id(3), sha256: hash }]);
const recover = `select recover_failed_bank_prompt('${id(2)}','${id(5)}','${id(6)}','${manifest}','${id(4)}','Reviewed synthetic concurrency test');`;
const request = `insert into ai_api_requests(id,operation_id,attempt_number,lead_id,document_id,batch_id,stage,requested_model,started_at) values('${id(20)}','${id(20)}',0,'${id(1)}','${id(3)}','${id(2)}','bank_parse','claude-opus-5',clock_timestamp());`;
function seed() {
  sql(`truncate payments,return_authorizations,statement_file_decisions,bank_parse_executions,document_parse_attempts,ai_api_requests,statement_ai_admissions,
    document_processing_holds,statement_send_permits,document_pipeline_steps,document_pipeline_queue,
    document_parse_retries,documents,document_batches,ai_prompt_versions,admin_audit_log,leads,profiles cascade;
    insert into profiles values('${id(4)}','synthetic-admin@example.invalid','admin');
    insert into leads values('${id(1)}',false);
    insert into ai_prompt_versions values('${id(5)}','bank_parse',1,'published',false,'${"b".repeat(64)}','old'),('${id(6)}','bank_parse',2,'published',true,'${"c".repeat(64)}','new');
    insert into document_batches(id,lead_id,prompt_version_ids) values('${id(2)}','${id(1)}','{"bank_parse":"${id(5)}"}');
    insert into documents(id,batch_id,lead_id,sha256,storage_path) values('${id(3)}','${id(2)}','${id(1)}','${hash}','synthetic.pdf');
    insert into document_parse_attempts(document_id,lead_id,outcome,parsed,prompt_sha256) values('${id(3)}','${id(1)}','failed','${JSON.stringify(source)}','${"b".repeat(64)}');`);
}
async function hold(statements) {
  const child = spawn("docker", args, { stdio: ["pipe", "pipe", "pipe"] });
  let output = "",
    error = "";
  child.stderr.on("data", (d) => {
    error += d;
  });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error(`Lock setup timed out: ${error}`));
    }, 10000);
    child.stdout.on("data", (d) => {
      output += d;
      if (output.includes("LOCK_HELD")) {
        clearTimeout(timeout);
        resolve();
      }
    });
    child.once("exit", (code) => {
      clearTimeout(timeout);
      if (code) reject(new Error(error));
    });
    child.stdin.write(`begin; ${statements} select 'LOCK_HELD';\n`);
  });
  return async (command = "commit") => {
    await new Promise((resolve, reject) => {
      child.once("exit", (code) =>
        code ? reject(new Error(error)) : resolve(),
      );
      child.stdin.end(`${command};\n`);
    });
  };
}
const snapshot = () =>
  JSON.parse(
    sql(
      `select bank_source_snapshot('${id(2)}','${id(3)}',null,'2026-11-03.2');`,
    ),
  );
const begin = (s) =>
  `select begin_bank_source_validation('${JSON.stringify(s)}'::jsonb);`;
const result = {
  kind: "verified",
  evidence: {
    validatorVersion: "2026-11-03.2",
    pageCount: 1,
    rowCount: 5,
    currency: "GBP",
    orderedRowsDigest: "e".repeat(64),
  },
};
const finish = (claim) =>
  `select finish_bank_source_validation('${claim}','${JSON.stringify(result)}');`;
execFileSync("docker", [
  "exec",
  container,
  "createdb",
  "-U",
  "postgres",
  database,
]);
try {
  sql(
    readFileSync(
      "test/fixtures/bank-prompt-recovery/schema.sql",
      "utf8",
    ).replaceAll(
      /create role (\w+)([^;]*);/g,
      (_, role, flags) =>
        `do $$ begin if not exists(select 1 from pg_roles where rolname='${role}') then create role ${role}${flags}; end if; end $$;`,
    ),
  );
  for (const name of [
    "20261013160000_canonical_document_pipeline",
    "20261020160000_ai_api_request_costs",
    "20261022100000_durable_statement_holds",
    "20261022110000_guarded_statement_requests",
    "20261022170000_statement_ai_admission",
    "20261103100000_failed_bank_prompt_recovery",
  ])
    sql(readFileSync(`supabase/migrations/${name}.sql`, "utf8"));
  sql(
    "create table ai_test_runs(id uuid primary key,test_lead_id uuid,status text,manifest jsonb); create table statement_file_decisions(batch_id uuid,file_path text,action text);",
  );
  sql(
    readFileSync(
      "supabase/migrations/20261103120000_bank_source_validation.sql",
      "utf8",
    ),
  );

  sql(
    "alter table categorize_proposals add column id uuid default gen_random_uuid(), add column reused_from_proposal_id uuid;",
  );
  sql(
    readFileSync(
      "supabase/migrations/20261103121000_bank_source_proposal_binding.sql",
      "utf8",
    ),
  );
  sql(
    readFileSync(
      "supabase/migrations/20261103122000_bank_source_resume.sql",
      "utf8",
    ),
  );
  sql(
    readFileSync(
      "supabase/migrations/20261103180000_bank_source_graphics_version.sql",
      "utf8",
    ),
  );
  seed();
  let s = snapshot();
  let release = await hold(request);
  assert.equal(JSON.parse(sql(begin(s))).kind, "busy");
  await release();
  assert.equal(JSON.parse(sql(begin(s))).kind, "unavailable");
  console.log(
    "PASS: in-flight and uncertain AI request cannot be accepted underneath.",
  );

  seed();
  s = snapshot();
  release = await hold(begin(s));
  assert.throws(() => sql(request), /busy|lock/i);
  await release();
  const claim = JSON.parse(sql(begin(s)));
  assert.equal(claim.kind, "busy");
  console.log(
    "PASS: validation claim serialises with request admission and duplicate delivery.",
  );

  for (const [name, mutation, expected] of [
    [
      "parse",
      `insert into document_parse_attempts(document_id,lead_id,outcome,parsed) values('${id(3)}','${id(1)}','failed','${JSON.stringify(source)}');`,
      "stale",
    ],
    ["prompt recovery", recover, "stale"],
    [
      "replacement",
      `update documents set sha256='${"f".repeat(64)}' where id='${id(3)}';`,
      "stale",
    ],
    [
      "removal",
      `update documents set removed_at=now() where id='${id(3)}';`,
      "unavailable",
    ],
    [
      "authorisation",
      `select pg_advisory_xact_lock(hashtextextended('${id(1)}',9172026)); insert into return_authorizations(lead_id) values('${id(1)}');`,
      "unavailable",
    ],
  ]) {
    seed();
    s = snapshot();
    release = await hold(mutation);
    assert.equal(JSON.parse(sql(begin(s))).kind, "busy", name);
    await release();
    assert.equal(JSON.parse(sql(begin(s))).kind, expected, name);
    assert.equal(
      sql("select count(*) from bank_running_balance_validations"),
      "0",
    );
    console.log(`PASS: concurrent ${name} cannot accept a stale snapshot.`);
  }

  seed();
  s = snapshot();
  release = await hold(begin(s));
  assert.throws(
    () =>
      sql(
        `insert into statement_file_decisions values('${id(2)}','synthetic.pdf','hold');`,
      ),
    /busy|lock/i,
  );
  await release();
  console.log("PASS: a concurrent customer hold shares the validation lock.");

  seed();
  const proposalClaim = JSON.parse(sql(begin(snapshot())));
  const validated = JSON.parse(sql(finish(proposalClaim.id)));
  release = await hold(
    `insert into document_parse_attempts(document_id,lead_id,outcome,parsed) values('${id(3)}','${id(1)}','failed',null);`,
  );
  assert.throws(
    () =>
      sql(
        `insert into categorize_proposals(batch_id,bank_source_validation_ids) values('${id(2)}',array['${validated.validationId}']::uuid[]);`,
      ),
    /busy|lock/i,
  );
  await release();
  assert.throws(
    () =>
      sql(
        `insert into categorize_proposals(batch_id,bank_source_validation_ids) values('${id(2)}',array['${validated.validationId}']::uuid[]);`,
      ),
    /source evidence/i,
  );
  assert.throws(
    () =>
      sql(
        `insert into return_authorizations(lead_id,bank_source_validation_ids) values('${id(1)}',array['${validated.validationId}']::uuid[]);`,
      ),
    /document revision is stale/i,
  );
  console.log(
    "PASS: concurrent parse invalidation refuses proposal commit and authorisation.",
  );

  for (const [name, mutation] of [
    [
      "processing hold",
      `select record_processing_hold('${id(3)}','${id(1)}','bank','${hash}','uncertain_ai');`,
    ],
    ["bank request", request],
  ]) {
    seed();
    const claimed = JSON.parse(sql(begin(snapshot())));
    const verified = JSON.parse(sql(finish(claimed.id)));
    release = await hold(mutation);
    try {
      for (const table of ["categorize_proposals", "return_authorizations"]) {
        const column =
          table === "categorize_proposals" ? "batch_id" : "lead_id";
        const identity = table === "categorize_proposals" ? id(2) : id(1);
        const insert = `insert into ${table}(bank_source_validation_ids,${column}) values(array['${verified.validationId}']::uuid[],'${identity}');`;
        assert.throws(
          () => sql(insert),
          /busy|lock/i,
          `${name}: ${table} must serialize before the mutation commits`,
        );
      }
    } finally {
      await release();
    }
    assert.equal(
      sql(
        `select cardinality(current_lead_bank_source_validation_ids('${id(1)}'));`,
      ),
      "0",
    );
    assert.equal(sql("select count(*) from return_authorizations"), "0");
    console.log(
      `PASS: uncommitted ${name} refuses stale proposals and authorizations.`,
    );
  }

  seed();
  s = snapshot();
  const accepted = JSON.parse(sql(begin(s)));
  release = await hold(finish(accepted.id));
  assert.equal(JSON.parse(sql(begin(s))).kind, "busy");
  await release();
  assert.equal(JSON.parse(sql(begin(s))).kind, "verified");
  assert.equal(
    sql("select count(*) from bank_running_balance_validations"),
    "1",
  );
  console.log(
    "PASS: concurrent completion is idempotent with one durable result.",
  );
} finally {
  execFileSync("docker", [
    "exec",
    container,
    "dropdb",
    "--force",
    "-U",
    "postgres",
    database,
  ]);
}
