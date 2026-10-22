import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

const migration = readFileSync(
  "supabase/migrations/20261022150000_temporary_bank_card_daily_ceiling.sql",
  "utf8",
);

it("admits claims after 300 shared steps, stops at 900, and rearms prior pauses", async () => {
  const db = new PGlite();
  try {
    // Only the columns read or written by the claim function are needed here.
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema if not exists public;
      create table public.document_batches(id uuid primary key, lead_id uuid, intake_kind text);
      create table public.documents(id uuid primary key, batch_id uuid, file_index integer,
        removed_at timestamptz, document_type text, storage_path text);
      create table public.payments(lead_id uuid, status text);
      create table public.document_parse_attempts(document_id uuid);
      create table public.document_parse_retries(document_id uuid, claimed_at timestamptz);
      create table public.document_pipeline_steps(id uuid default gen_random_uuid(),
        batch_id uuid, document_id uuid, file_path text, lead_id uuid, step text,
        file_index integer, hop integer, outcome text, detail text,
        created_at timestamptz, claimed_at timestamptz, lease_expires_at timestamptz,
        finished_at timestamptz);
      create table public.document_pipeline_queue(batch_id uuid primary key, state text,
        reason text, next_attempt_at timestamptz, give_up_at timestamptz);
      insert into public.document_batches values
        ('bbbbbbbb-0000-4000-8000-000000000001',
         'cccccccc-0000-4000-8000-000000000001','statement'),
        ('bbbbbbbb-0000-4000-8000-000000000002',
         'cccccccc-0000-4000-8000-000000000002','statement');
      insert into public.documents(id,batch_id,file_index,document_type,storage_path)
        values ('dddddddd-0000-4000-8000-000000000001',
          'bbbbbbbb-0000-4000-8000-000000000001',0,'bank','bank.pdf');
      insert into public.document_pipeline_queue(batch_id,state,reason,next_attempt_at)
        values ('bbbbbbbb-0000-4000-8000-000000000002','paused','daily_allowance',
          now()+interval '1 day');
      insert into public.document_pipeline_steps(batch_id,lead_id,step,file_index,hop,
        outcome,created_at,claimed_at,lease_expires_at)
        select 'bbbbbbbb-0000-4000-8000-000000000002',
          'cccccccc-0000-4000-8000-000000000002','bank_parse',0,0,
          'succeeded',now(),now(),now() from generate_series(1,300);
    `);
    await db.exec(migration);

    const rearmed = await db.query<{ state: string; reason: string | null }>(
      "select state,reason from public.document_pipeline_queue where batch_id='bbbbbbbb-0000-4000-8000-000000000002'",
    );
    expect(rearmed.rows).toEqual([{ state: "pending", reason: null }]);

    const claim = () =>
      db.query<{
        result: { kind: string };
      }>(`select public.claim_canonical_bank_pipeline_step(
        'bbbbbbbb-0000-4000-8000-000000000001','parse',
        'dddddddd-0000-4000-8000-000000000001',0,0) as result`);
    expect((await claim()).rows[0].result.kind).toBe("claimed");

    await db.exec(`update public.document_pipeline_steps set outcome='succeeded'
      where batch_id='bbbbbbbb-0000-4000-8000-000000000001';
      insert into public.document_pipeline_steps(batch_id,lead_id,step,file_index,hop,
        outcome,created_at,claimed_at,lease_expires_at)
        select 'bbbbbbbb-0000-4000-8000-000000000002',
          'cccccccc-0000-4000-8000-000000000002','bank_parse',0,0,
          'succeeded',now(),now(),now() from generate_series(1,599);`);
    expect((await claim()).rows[0].result.kind).toBe("paused");
  } finally {
    await db.close();
  }
});
