import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { parseLeadAiCosts } from "@/lib/ai-costs/response";
import { getAiRequestLedger } from "@/lib/ai-costs/store";
import type { AiStage } from "@/lib/ai-costs/types";
import {
  renderPromptTemplate,
  seedPromptTemplate,
} from "@/lib/ai-testing/prompt-template";
import type { ResolvedPromptVersion } from "@/lib/ai-testing/prompts";
import { sendGroupsForCategorize } from "@/lib/anthropic/categorize-groups";
import { sendStatementForParse } from "@/lib/anthropic/parse-statement";
import { createTrackedMessage } from "@/lib/anthropic/tracked-message";
import { parseBankStatementResponse } from "@/lib/statement-parse/bank-statement";
import { anthropicSse } from "./helpers/anthropic-sse";

let db: PGlite;
const leadId = "10000000-0000-4000-8000-000000000001";
beforeEach(async () => {
  db = new PGlite();
  await db.exec(
    "create role anon; create role authenticated; create role service_role bypassrls;",
  );
  await db.exec(
    readFileSync(
      "supabase/migrations/20261020160000_ai_api_request_costs.sql",
      "utf8",
    ),
  );
}, 20000);
afterEach(async () => {
  await db?.close();
});

/** Test-only PostgREST wire adapter: all accounting SQL and all SDK stream assembly remain real. */
function client(failFinalisation = false): SupabaseClient {
  return {
    from(table: string) {
      if (table !== "ai_api_requests") throw new Error("Unexpected table");
      return {
        insert(row: Record<string, unknown>) {
          return {
            select: () => ({
              single: async () => {
                try {
                  const keys = Object.keys(row);
                  const result = await db.query(
                    `insert into ai_api_requests(${keys.join(",")}) values (${keys.map((_, i) => `$${i + 1}`).join(",")}) returning id`,
                    Object.values(row),
                  );
                  return { data: result.rows[0], error: null };
                } catch {
                  return {
                    data: null,
                    error: { message: "fixture database unavailable" },
                  };
                }
              },
            }),
          };
        },
        update(row: {
          http_status: number;
          provider_request_id: string | null;
        }) {
          let id: string;
          const query = {
            eq: (key: string, value: string) => {
              if (key === "id") id = value;
              return query;
            },
            select: async () => ({
              data: (
                await db.query(
                  "update ai_api_requests set http_status=$1,provider_request_id=$2 where id=$3 and state='pending' returning id",
                  [row.http_status, row.provider_request_id, id],
                )
              ).rows,
              error: null,
            }),
          };
          return query;
        },
      };
    },
    async rpc(name: string, input: { p_id: string; p_result: unknown }) {
      if (name !== "finalize_ai_api_request") throw new Error("Unexpected RPC");
      if (failFinalisation)
        return {
          data: null,
          error: { message: "fixture finalisation unavailable" },
        };
      return {
        data: (
          await db.query<{ ok: boolean }>(
            "select finalize_ai_api_request($1,$2::jsonb) as ok",
            [input.p_id, JSON.stringify(input.p_result)],
          )
        ).rows[0].ok,
        error: null,
      };
    },
  } as unknown as SupabaseClient;
}
async function costs() {
  const raw = (
    await db.query<{ result: Record<string, unknown> }>(
      "select read_lead_ai_costs($1) as result",
      [leadId],
    )
  ).rows[0].result;
  return parseLeadAiCosts({ ...raw, status: "available" });
}
function prompt(kind: ResolvedPromptVersion["kind"]): ResolvedPromptVersion {
  const template = seedPromptTemplate(kind);
  return {
    id: kind,
    kind,
    version: 1,
    status: "published",
    template,
    text: renderPromptTemplate(kind, template),
    contentSha256: "fixture",
  };
}
it("keeps rejected parse usage and charges one categorisation call for several assignments", async () => {
  const ledger = getAiRequestLedger(client());
  const tracked =
    (stage: AiStage) =>
    (params: Parameters<typeof createTrackedMessage>[0]["params"]) =>
      createTrackedMessage(
        { apiKey: "fixture", context: { leadId }, stage, params },
        {
          ledger,
          fetch: async () =>
            anthropicSse(
              `req_${stage}`,
              "end_turn",
              false,
              stage === "bank_parse"
                ? "{}"
                : '{"assignments":[{"merchantKey":"a"},{"merchantKey":"b"},{"merchantKey":"c"}]}',
            ),
        },
      );
  const parsed = await sendStatementForParse({
    apiKey: "fixture",
    bytes: new Uint8Array([1]),
    mime: "application/pdf",
    promptVersion: prompt("bank_parse"),
    client: tracked("bank_parse"),
  });
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw new Error("Expected transport response");
  expect(parseBankStatementResponse(parsed.text).ok).toBe(false);
  const categorized = await sendGroupsForCategorize({
    apiKey: "fixture",
    groups: ["a", "b", "c"].map((merchantKey) => ({
      merchantKey,
      exampleDescription: "Synthetic merchant",
      lines: [],
      totalPence: 100,
    })),
    promptVersion: prompt("merchant_category"),
    client: tracked("merchant_category"),
  });
  if (!categorized.ok) throw new Error("Expected category response");
  expect(JSON.parse(categorized.text).assignments).toHaveLength(3);
  expect(await costs()).toMatchObject({
    status: "available",
    summary: {
      requestCount: 2,
      pricedRequestCount: 2,
      totalNanoUsd: "15000000",
      parsingNanoUsd: "7500000",
      categorizationNanoUsd: "7500000",
    },
  });
});
it("retains pending unknown usage and the completed response when final accounting is lost", async () => {
  const fetch = vi.fn(async () => anthropicSse());
  const response = await createTrackedMessage(
    {
      apiKey: "fixture",
      context: { leadId },
      stage: "bank_parse",
      params: {
        model: "claude-opus-5",
        max_tokens: 1000,
        messages: [{ role: "user", content: "fixture" }],
      },
    },
    { ledger: getAiRequestLedger(client(true)), fetch },
  );
  expect(response.stop_reason).toBe("end_turn");
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(await costs()).toMatchObject({
    status: "available",
    summary: {
      totalNanoUsd: "0",
      requestCount: 1,
      pricedRequestCount: 0,
      excludedRequestCount: 1,
    },
    requests: [{ state: "pending", usage: null, costNanoUsd: null }],
  });
});
it("withholds the physical send when the additive ledger schema is absent", async () => {
  await db.exec("drop table ai_api_requests cascade");
  const fetch = vi.fn();
  await expect(
    createTrackedMessage(
      {
        apiKey: "fixture",
        context: { leadId },
        stage: "bank_parse",
        params: {
          model: "claude-opus-5",
          max_tokens: 1000,
          messages: [{ role: "user", content: "fixture" }],
        },
      },
      { ledger: getAiRequestLedger(client()), fetch },
    ),
  ).rejects.toThrow("AI cost tracking unavailable");
  expect(fetch).not.toHaveBeenCalled();
});
