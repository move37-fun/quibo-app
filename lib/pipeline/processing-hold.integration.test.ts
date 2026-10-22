import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const enabled = process.env.RUN_STATEMENT_DB_INTEGRATION === "1";
const container =
  process.env.STATEMENT_DB_CONTAINER ??
  "supabase_db_quibo_statement_integration";
const execFileAsync = promisify(execFile);

function sql(input: string): string {
  return execFileSync(
    "docker",
    [
      "exec",
      "-i",
      container,
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-At",
    ],
    { input, encoding: "utf8", timeout: 30_000 },
  );
}

describe.skipIf(!enabled)(
  "durable statement migration against disposable Postgres",
  () => {
    it("guards uncertain sends, preserves audited retry permits, and isolates families", () => {
      const output = sql(`
begin;
do $test$
declare
  v_lead uuid:=gen_random_uuid();
  v_batch uuid:=gen_random_uuid();
  v_bank uuid:=gen_random_uuid();
  v_card uuid:=gen_random_uuid();
  v_cis uuid:=gen_random_uuid();
  v_unfinished uuid:=gen_random_uuid();
  v_bank_request uuid:=gen_random_uuid();
  v_retry_request uuid:=gen_random_uuid();
  v_card_request uuid:=gen_random_uuid();
  v_unfinished_request uuid:=gen_random_uuid();
  v_hold uuid;
  v_audit uuid;
  v_actor uuid:=gen_random_uuid();
  v_sha text:=repeat('a',64);
  v_result jsonb;
begin
  insert into public.leads(id,product,source,name,mobile,email,consent,tax_year)
    values(v_lead,'cis','web','Integration Test','07000000000',v_lead::text||'@example.invalid',true,'2025/26');
  insert into public.document_batches(id,lead_id,intake_kind) values(v_batch,v_lead,'statement');
  insert into public.documents(id,lead_id,batch_id,document_type,file_index,storage_bucket,storage_path,name,sha256)
    values
    (v_bank,v_lead,v_batch,'bank',0,'bank-statements',v_bank::text,'synthetic-bank.pdf',v_sha),
    (v_card,v_lead,v_batch,'credit_card',1,'bank-statements',v_card::text,'synthetic-card.pdf',v_sha),
    (v_cis,v_lead,v_batch,'cis',2,'cis-statements',v_cis::text,'synthetic-cis.pdf',v_sha),
    (v_unfinished,v_lead,v_batch,'bank',3,'bank-statements',v_unfinished::text,'synthetic-unfinished.pdf',repeat('c',64));

  v_result:=public.begin_guarded_statement_request(v_bank_request,gen_random_uuid(),0,v_bank,v_lead,v_batch,'bank_parse','test-model',clock_timestamp()-interval '16 minutes',v_sha);
  if v_result->>'kind'<>'begun' then raise exception 'first bank begin: %',v_result; end if;
  update public.ai_api_requests set http_status=200 where id=v_bank_request;
  v_result:=public.assess_statement_transmission(v_bank,v_lead,'bank',v_sha);
  if v_result->>'kind'<>'needs_review' then raise exception 'uncertain HTTP 200 escaped: %',v_result; end if;
  select id into v_hold from public.document_processing_holds where document_id=v_bank and resolved_at is null;
  if v_hold is null then raise exception 'bank hold missing'; end if;
  v_result:=public.begin_guarded_statement_request(gen_random_uuid(),gen_random_uuid(),0,v_bank,v_lead,v_batch,'bank_parse','test-model',clock_timestamp(),v_sha);
  if v_result->>'kind'<>'needs_review' then raise exception 'duplicate bank send: %',v_result; end if;
  if (select count(*) from public.ai_api_requests where document_id=v_bank)<>1 then raise exception 'duplicate bank ledger row'; end if;

  insert into public.document_pipeline_queue(batch_id,state,reason)
    values(v_batch,'blocked','uncertain_ai');
  insert into public.admin_audit_log(actor_id,action,subject_type,subject_id,lead_id,outcome)
    values(v_actor,'statement_processing_hold_resolved','document_processing_hold',v_hold::text,v_lead,'success') returning id into v_audit;
  perform public.resolve_processing_hold(v_hold,v_actor,v_audit,'Synthetic result checked; staff approved one retry.',true);
  if not exists(select 1 from public.document_pipeline_queue q where q.batch_id=v_batch
    and q.state='pending' and q.reason is null and q.next_attempt_at<=clock_timestamp())
    then raise exception 'reviewed batch was not rearmed for sweep recovery'; end if;
  v_result:=public.assess_statement_transmission(v_bank,v_lead,'bank',v_sha);
  if v_result->>'kind'<>'safe_to_send' then raise exception 'resolved hold recreated before retry: %',v_result; end if;
  if public.reconcile_uncertain_statement_requests(1000)<>0 then raise exception 'recovery recreated resolved hold'; end if;
  v_result:=public.begin_guarded_statement_request(v_retry_request,gen_random_uuid(),0,v_bank,v_lead,v_batch,'bank_parse','test-model',clock_timestamp(),v_sha);
  if v_result->>'kind'<>'begun' then raise exception 'approved retry blocked: %',v_result; end if;
  if (select consumed_request_id from public.statement_send_permits where hold_id=v_hold) is distinct from v_retry_request then raise exception 'permit not consumed by retry'; end if;
  v_result:=public.begin_guarded_statement_request(gen_random_uuid(),gen_random_uuid(),0,v_bank,v_lead,v_batch,'bank_parse','test-model',clock_timestamp(),v_sha);
  if v_result->>'kind'<>'needs_review' then raise exception 'permit reused: %',v_result; end if;
  if (select count(*) from public.ai_api_requests where document_id=v_bank)<>2 then raise exception 'extra bank disclosure'; end if;

  v_result:=public.begin_guarded_statement_request(v_card_request,gen_random_uuid(),0,v_card,v_lead,v_batch,'card_parse','test-model',clock_timestamp(),v_sha);
  if v_result->>'kind'<>'begun' then raise exception 'bank hold blocked card: %',v_result; end if;
  insert into public.document_parse_attempts(document_id,document_type,lead_id,outcome,parsed,model,parsed_at)
    values(v_card,'credit_card',v_lead,'reconciled','{}'::jsonb,'test-model',clock_timestamp());
  v_result:=public.assess_statement_transmission(v_card,v_lead,'credit_card',v_sha);
  if v_result->>'kind'<>'safe_to_send' then raise exception 'saved parse treated as unfinished: %',v_result; end if;
  v_result:=public.begin_guarded_statement_request(gen_random_uuid(),gen_random_uuid(),0,v_cis,v_lead,v_batch,'cis_parse','test-model',clock_timestamp(),v_sha);
  if v_result->>'kind'<>'begun' then raise exception 'bank hold blocked CIS: %',v_result; end if;

  v_result:=public.begin_guarded_statement_request(v_unfinished_request,gen_random_uuid(),0,v_unfinished,v_lead,v_batch,'bank_parse','test-model',clock_timestamp()-interval '16 minutes',repeat('c',64));
  if v_result->>'kind'<>'begun' then raise exception 'unfinished begin: %',v_result; end if;
  update public.ai_api_requests set http_status=200 where id=v_unfinished_request;
  if public.reconcile_uncertain_statement_requests(1000)<>1 then raise exception 'expired HTTP 200 row not held'; end if;
  if not exists(select 1 from public.document_processing_holds where document_id=v_unfinished
    and source_request_id=v_unfinished_request and reason='uncertain_ai' and resolved_at is null)
    then raise exception 'recovery lost unfinished request evidence'; end if;
end $test$;
rollback;
select 'ok';
`);
      expect(output.trim().split("\n").at(-1)).toBe("ok");
    });

    it("serializes two concurrent claims so only one model disclosure can begin", async () => {
      const lead = randomUUID();
      const batch = randomUUID();
      const document = randomUUID();
      const sha = "b".repeat(64);
      sql(`
      insert into public.leads(id,product,source,name,mobile,email,consent,tax_year)
        values('${lead}','cis','web','Integration Race','07000000000','${lead}@example.invalid',true,'2025/26');
      insert into public.document_batches(id,lead_id,intake_kind) values('${batch}','${lead}','statement');
      insert into public.documents(id,lead_id,batch_id,document_type,file_index,storage_bucket,storage_path,name,sha256)
        values('${document}','${lead}','${batch}','bank',0,'bank-statements','${document}','synthetic-race.pdf','${sha}');
    `);
      const begin = async () => {
        const query = `select public.begin_guarded_statement_request('${randomUUID()}','${randomUUID()}',0,'${document}','${lead}','${batch}','bank_parse','test-model',clock_timestamp(),'${sha}')->>'kind'`;
        const { stdout } = await execFileAsync(
          "docker",
          [
            "exec",
            container,
            "psql",
            "-U",
            "postgres",
            "-d",
            "postgres",
            "-v",
            "ON_ERROR_STOP=1",
            "-Atc",
            query,
          ],
          { timeout: 30_000 },
        );
        return stdout.trim();
      };
      expect((await Promise.all([begin(), begin()])).sort()).toEqual([
        "begun",
        "needs_review",
      ]);
      expect(
        sql(
          `select count(*) from public.ai_api_requests where document_id='${document}'`,
        ).trim(),
      ).toBe("1");
    });
  },
);
