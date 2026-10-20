import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";

let db: PGlite;
const lead = "10000000-0000-4000-8000-000000000001";
const otherLead = "10000000-0000-4000-8000-000000000002";
const id = "20000000-0000-4000-8000-000000000001";
const result = {
  state: "completed",
  completedAt: "2026-10-20T12:01:00Z",
  returnedModel: "claude-opus-5",
  messageId: "msg_1",
  stopReason: "end_turn",
  errorCode: null,
  usage: {
    inputTokens: 1000,
    outputTokens: 100,
    cacheReadTokens: 0,
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: 0,
  },
  profile: {
    serviceTier: "standard",
    inferenceGeo: "global",
    speed: "standard",
    hasServerToolCharges: false,
  },
  quote: {
    status: "priced",
    costNanoUsd: "7500000",
    rates: { version: "fixture" },
  },
};
beforeAll(async () => {
  db = new PGlite();
  await db.exec(
    "create role anon; create role authenticated; create role service_role bypassrls; alter default privileges in schema public grant all on tables to anon, authenticated, service_role;",
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/20261020160000_ai_api_request_costs.sql",
      "utf8",
    ),
  );
}, 20000);
afterAll(async () => {
  await db?.close();
});

async function insert(
  requestId: string,
  leadId = lead,
  operationId = requestId,
) {
  await db.query(
    "insert into ai_api_requests(id,operation_id,attempt_number,lead_id,stage,requested_model,started_at) values ($1,$2,0,$3,'bank_parse','claude-opus-5','2026-10-20T12:00:00.123456Z')",
    [requestId, operationId, leadId],
  );
}
async function finish(requestId: string, value = result) {
  return (
    await db.query<{ ok: boolean }>(
      "select finalize_ai_api_request($1,$2::jsonb) as ok",
      [requestId, JSON.stringify(value)],
    )
  ).rows[0].ok;
}
async function read(leadId = lead, cursor?: { startedAt: string; id: string }) {
  return (
    await db.query<{
      value: {
        summary: {
          totalNanoUsd: string;
          requestCount: number;
          excludedRequestCount: number;
        };
        requests: { id: string }[];
        nextCursor: { startedAt: string; id: string } | null;
      };
    }>("select read_lead_ai_costs($1,$2,$3,25) as value", [
      leadId,
      cursor?.startedAt ?? null,
      cursor?.id ?? null,
    ])
  ).rows[0].value;
}
it("finalises once, rejects changed evidence and retains attribution without source foreign keys", async () => {
  await insert(id);
  expect(await finish(id)).toBe(true);
  expect(await finish(id)).toBe(true);
  expect(
    await finish(id, {
      ...result,
      quote: { ...result.quote, costNanoUsd: "1" },
    }),
  ).toBe(false);
  await expect(
    db.query("update ai_api_requests set lead_id=$1 where id=$2", [
      otherLead,
      id,
    ]),
  ).rejects.toThrow();
  await expect(
    db.query("delete from ai_api_requests where id=$1", [id]),
  ).rejects.toThrow();
  expect((await read()).summary.totalNanoUsd).toBe("7500000");
});
it("rejects duplicate attempts, duplicate provider IDs and invalid usage", async () => {
  const next = "20000000-0000-4000-8000-000000000002";
  await expect(insert(next, lead, id)).rejects.toThrow();
  await insert(next);
  await db.query(
    "update ai_api_requests set provider_request_id='req_unique' where id=$1",
    [next],
  );
  const third = "20000000-0000-4000-8000-000000000003";
  await insert(third);
  await expect(
    db.query(
      "update ai_api_requests set provider_request_id='req_unique' where id=$1",
      [third],
    ),
  ).rejects.toThrow();
  await expect(
    finish(third, { ...result, usage: { ...result.usage, outputTokens: -1 } }),
  ).rejects.toThrow();
  expect((await read()).summary.excludedRequestCount).toBe(2);
});
it("denies browser roles access while allowing the service role", async () => {
  for (const role of ["anon", "authenticated"]) {
    const grants = await db.query<{ allowed: boolean }>(
      "select has_table_privilege($1,'ai_api_requests','SELECT') as allowed",
      [role],
    );
    expect(grants.rows[0].allowed).toBe(false);
    const rpc = await db.query<{ allowed: boolean }>(
      "select has_function_privilege($1,'read_lead_ai_costs(uuid,timestamptz,uuid,integer)','EXECUTE') as allowed",
      [role],
    );
    expect(rpc.rows[0].allowed).toBe(false);
  }
  expect(
    (
      await db.query<{ enabled: boolean }>(
        "select relrowsecurity as enabled from pg_class where oid='ai_api_requests'::regclass",
      )
    ).rows[0].enabled,
  ).toBe(true);
  await db.exec("set role service_role");
  expect((await read()).summary.requestCount).toBe(3);
  await db.exec("reset role");
});
it("aggregates beyond row caps and safe JS integers and pages microsecond ties without loss", async () => {
  await db.query(
    `insert into ai_api_requests(id,operation_id,attempt_number,lead_id,stage,requested_model,started_at)
    select ('30000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid, ('30000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,0,$1,'bank_parse','claude-opus-5','2026-10-20T12:00:00.123456Z' from generate_series(1,2005) n`,
    [otherLead],
  );
  const large = {
    ...result,
    quote: { ...result.quote, costNanoUsd: "5000000000000000" },
  };
  await db.query(
    "select finalize_ai_api_request(id,$1::jsonb) from ai_api_requests where lead_id=$2",
    [JSON.stringify(large), otherLead],
  );
  const page = await read(otherLead);
  expect(page.summary.totalNanoUsd).toBe("10025000000000000000");
  expect(page.summary.requestCount).toBe(2005);
  const ids = page.requests.map((row) => row.id);
  let cursor = page.nextCursor;
  expect(cursor?.startedAt).toContain(".123456");
  while (cursor) {
    const next = await read(otherLead, cursor);
    expect(next.summary.totalNanoUsd).toBe(page.summary.totalNanoUsd);
    ids.push(...next.requests.map((row) => row.id));
    cursor = next.nextCursor;
  }
  expect(ids).toHaveLength(2005);
  expect(new Set(ids).size).toBe(2005);
  expect((await read()).summary.totalNanoUsd).toBe("7500000");
  await expect(
    db.query("select read_lead_ai_costs($1,now(),null,25)", [lead]),
  ).rejects.toThrow();
});

it("denies destructive service-role operations under Supabase default grants", async () => {
  await db.exec("set role service_role");
  try {
    await expect(db.exec("truncate public.ai_api_requests")).rejects.toThrow(
      /permission denied/,
    );
    await expect(db.exec("delete from public.ai_api_requests")).rejects.toThrow(
      /permission denied/,
    );
    for (const privilege of ["SELECT", "INSERT", "UPDATE"]) {
      const allowed = await db.query<{ allowed: boolean }>(
        "select has_table_privilege('service_role','ai_api_requests',$1) as allowed",
        [privilege],
      );
      expect(allowed.rows[0].allowed).toBe(true);
    }
    const requestId = "40000000-0000-4000-8000-000000000001";
    const freshLead = "40000000-0000-4000-8000-000000000002";
    await insert(requestId, freshLead);
    await db.query(
      "update ai_api_requests set provider_request_id='req_service_role' where id=$1",
      [requestId],
    );
    expect(await finish(requestId)).toBe(true);
    expect((await read(freshLead)).summary.totalNanoUsd).toBe("7500000");
  } finally {
    await db.exec("reset role");
  }
  expect((await read()).summary.totalNanoUsd).toBe("7500000");
  expect((await read(otherLead)).summary.requestCount).toBe(2005);
});
