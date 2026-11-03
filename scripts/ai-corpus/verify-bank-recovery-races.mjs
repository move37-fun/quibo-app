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
const database = `recovery_test_${Date.now()}`;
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
const manifest = JSON.stringify([{ id: id(3), sha256: hash }]);
const recover = `select recover_failed_bank_prompt('${id(2)}','${id(5)}','${id(6)}','${manifest}','${id(4)}','Reviewed synthetic concurrency test');`;
const request = `insert into ai_api_requests(id,operation_id,attempt_number,lead_id,document_id,batch_id,stage,requested_model,started_at) values('${id(20)}','${id(20)}',0,'${id(1)}','${id(3)}','${id(2)}','bank_parse','claude-opus-5',clock_timestamp());`;
function seed() {
  sql(`truncate bank_parse_executions,document_parse_attempts,ai_api_requests,statement_ai_admissions,
    document_processing_holds,statement_send_permits,document_pipeline_steps,document_pipeline_queue,
    document_parse_retries,documents,document_batches,ai_prompt_versions,admin_audit_log,leads,profiles cascade;
    insert into profiles values('${id(4)}','synthetic-admin@example.invalid','admin');
    insert into leads values('${id(1)}',false);
    insert into ai_prompt_versions values('${id(5)}','bank_parse',1,'published',false,'${"b".repeat(64)}','old'),('${id(6)}','bank_parse',2,'published',true,'${"c".repeat(64)}','new');
    insert into document_batches(id,lead_id,prompt_version_ids) values('${id(2)}','${id(1)}','{"bank_parse":"${id(5)}"}');
    insert into documents(id,batch_id,lead_id,sha256,storage_path) values('${id(3)}','${id(2)}','${id(1)}','${hash}','synthetic.pdf');
    insert into document_parse_attempts(document_id,lead_id,outcome,parsed,prompt_sha256) values('${id(3)}','${id(1)}','failed','{}','${"b".repeat(64)}');`);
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
execFileSync("docker", [
  "exec",
  container,
  "createdb",
  "-U",
  "postgres",
  database,
]);
try {
  const schema = readFileSync(
    "test/fixtures/bank-prompt-recovery/schema.sql",
    "utf8",
  ).replaceAll(
    /create role (\w+)([^;]*);/g,
    (_, role, flags) =>
      `do $$ begin if not exists(select 1 from pg_roles where rolname='${role}') then create role ${role}${flags}; end if; end $$;`,
  );
  sql(schema);
  for (const name of [
    "20261013160000_canonical_document_pipeline",
    "20261020160000_ai_api_request_costs",
    "20261022100000_durable_statement_holds",
    "20261022110000_guarded_statement_requests",
    "20261022170000_statement_ai_admission",
    "20261103100000_failed_bank_prompt_recovery",
  ])
    sql(readFileSync(`supabase/migrations/${name}.sql`, "utf8"));

  seed();
  let release = await hold(request);
  assert.equal(JSON.parse(sql(recover)).reason, "busy");
  await release();
  assert.equal(JSON.parse(sql(recover)).reason, "uncertain_transmission");
  console.log(
    "PASS: legacy request first blocks concurrent and subsequent recovery.",
  );

  seed();
  release = await hold(recover);
  assert.throws(() => sql(request), /busy|lock/i);
  await release();
  assert.throws(() => sql(request), /current execution evidence/i);
  assert.equal(sql("select count(*) from ai_api_requests"), "0");
  console.log(
    "PASS: recovery first blocks a legacy send both before and after commit.",
  );

  seed();
  release = await hold(
    `update documents set sha256='${"d".repeat(64)}' where id='${id(3)}';`,
  );
  assert.equal(JSON.parse(sql(recover)).reason, "busy");
  await release();
  assert.equal(JSON.parse(sql(recover)).reason, "review_changed");
  console.log(
    "PASS: a concurrent document change cannot bypass the reviewed manifest.",
  );

  seed();
  sql(
    `insert into document_parse_retries(document_id,batch_id) values('${id(3)}','${id(2)}');`,
  );
  release = await hold(
    `select claim_budgeted_bank_pipeline_step('${id(2)}','parse','${id(3)}',0,0,'${id(40)}');`,
  );
  assert.equal(JSON.parse(sql(recover)).reason, "busy");
  await release();
  assert.equal(
    sql("select count(*) from document_pipeline_steps where outcome='claimed'"),
    "1",
  );
  assert.equal(JSON.parse(sql(recover)).kind, "refused");
  console.log(
    "PASS: an actual automatic claim and admission prevent recovery.",
  );

  seed();
  const e = JSON.parse(
    sql(`select begin_bank_parse_execution('${id(2)}','${id(3)}','${hash}');`),
  );
  sql(
    request
      .replace("started_at)", "started_at,bank_parse_execution_id)")
      .replace("clock_timestamp());", `clock_timestamp(),'${e.id}');`),
  );
  sql(
    "update ai_api_requests set state='completed',completed_at=clock_timestamp()",
  );
  release = await hold(
    `insert into document_parse_attempts(document_id,lead_id,outcome,parsed,prompt_sha256,bank_parse_execution_id) values('${id(3)}','${id(1)}','failed','{}','${"b".repeat(64)}','${e.id}');`,
  );
  assert.equal(JSON.parse(sql(recover)).reason, "busy");
  await release();
  assert.equal(JSON.parse(sql(recover)).reason, "active_execution");
  assert.equal(
    JSON.parse(sql(`select finish_bank_parse_execution('${e.id}');`)).kind,
    "finished",
  );
  assert.equal(JSON.parse(sql(recover)).kind, "recovered");
  console.log(
    "PASS: recovery waits for durable attempt persistence and execution finish.",
  );
  const reviewFailures = [];
  seed();
  const prepare = `select prepare_statement_ai_admission('${id(50)}','${id(1)}','${id(2)}','${id(3)}','bank_parse','claude-opus-5',64000);`;
  release = await hold(prepare);
  try {
    assert.equal(JSON.parse(sql(recover)).reason, "busy");
  } catch (error) {
    reviewFailures.push(
      `Admission reservation crossed recovery: ${error.message}`,
    );
  }
  await release();
  console.log(
    "CHECK: an uncommitted admission reservation must block recovery.",
  );

  seed();
  release = await hold(recover);
  // A later admission must wait for the recovery transaction's admission lock.
  try {
    assert.throws(
      () => sql(`set lock_timeout='100ms'; ${prepare}`),
      /lock timeout/,
    );
  } catch (error) {
    reviewFailures.push(`Later admission was not serialized: ${error.message}`);
  }
  await release();
  console.log("PASS: recovery serializes a later reservation until commit.");

  seed();
  const migration = readFileSync(
    "supabase/migrations/20261103100000_failed_bank_prompt_recovery.sql",
    "utf8",
  );
  const reviewFunction = migration.slice(
    migration.indexOf(
      "create function public.review_failed_bank_prompt_recovery",
    ),
    migration.indexOf(
      "revoke all on function public.review_failed_bank_prompt_recovery",
    ),
  );
  // Scheduling instrumentation only, in this disposable database. Pause before
  // acquiring document locks so an independent committed hash change is reproducible.
  sql(
    reviewFunction
      .replace("create function", "create or replace function")
      .replace(
        "  for d in select",
        "  perform pg_sleep(1);\n  for d in select",
      ),
  );
  const child = spawn("docker", args, { stdio: ["pipe", "pipe", "pipe"] });
  let raceOutput = "",
    raceError = "";
  child.stdout.on("data", (chunk) => {
    raceOutput += chunk;
  });
  child.stderr.on("data", (chunk) => {
    raceError += chunk;
  });
  const ended = new Promise((resolve, reject) =>
    child.once("exit", (code) =>
      code ? reject(new Error(raceError)) : resolve(),
    ),
  );
  child.stdin.end(
    `set application_name='bank_recovery_manifest_race'; ${recover}`,
  );
  const deadline = Date.now() + 10000;
  while (
    sql(
      "select count(*) from pg_stat_activity where application_name='bank_recovery_manifest_race' and wait_event='PgSleep'",
    ) !== "1"
  ) {
    if (Date.now() > deadline)
      throw new Error("Manifest scheduling pause not reached");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  sql(`update documents set sha256='${"d".repeat(64)}' where id='${id(3)}';`);
  await ended;
  try {
    assert.equal(JSON.parse(raceOutput.trim()).reason, "review_changed");
    assert.equal(sql("select count(*) from admin_audit_log"), "0");
  } catch (error) {
    reviewFailures.push(
      `Manifest changed before document locks: ${error.message}`,
    );
  }
  if (reviewFailures.length) throw new Error(reviewFailures.join("\n"));
  console.log("PASS: manifest is compared and audited only from locked rows.");
} finally {
  execFileSync("docker", [
    "exec",
    container,
    "dropdb",
    "-U",
    "postgres",
    "--force",
    database,
  ]);
}
