import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// getParsedStatementsForBatch calls getServiceSupabase() internally (not injected),
// so mock the module to control "unconfigured" (null) vs a fake client per test —
// same pattern as lib/content/store.test.ts.
vi.mock("@/lib/supabase/server", () => ({ getServiceSupabase: vi.fn() }));
vi.mock("@/lib/bank-statements/file-decision-store", () => ({
  listHeldFileDecisions: vi.fn().mockResolvedValue([]),
}));

import { listHeldFileDecisions } from "@/lib/bank-statements/file-decision-store";
import {
  buildParsedStatementInsert,
  getParsedStatementsForBatch,
  recordParsedStatement,
} from "@/lib/bank-statements/parsed-store";
import type { ParsedBankStatement } from "@/lib/statement-parse/types";
import { getServiceSupabase } from "@/lib/supabase/server";

const mockGetClient = vi.mocked(getServiceSupabase);
const mockListHolds = vi.mocked(listHeldFileDecisions);

// A minimal but fully-typed ParsedBankStatement fixture — `parsed` is typed
// ParsedBankStatement | null (not unknown), so a raw/partial object no longer
// type-checks here; this is what the tightened type is for.
const emptyParsedStatement: ParsedBankStatement = {
  accountLabel: null,
  accountNumberLast4: null,
  periodStart: null,
  periodEnd: null,
  openingBalancePence: null,
  closingBalancePence: null,
  transactions: [],
  unreadable: [],
};

it("records a parsed statement on the previous schema when review columns are absent", async () => {
  const insert = vi
    .fn()
    .mockResolvedValueOnce({
      error: {
        code: "PGRST204",
        message:
          "Could not find the 'prompt_sha256' column in the schema cache",
      },
    })
    .mockResolvedValueOnce({ error: null });
  mockGetClient.mockReturnValue({
    from: () => ({ insert }),
  } as unknown as SupabaseClient);
  const recorded = await recordParsedStatement({
    batchId: "b1",
    leadId: "l1",
    filePath: "l1/b1/jan.pdf",
    outcome: "reconciled",
    reconCode: null,
    sourceType: "bank",
    detail: null,
    parsed: emptyParsedStatement,
    model: "claude-opus-5",
    usage: null,
  });
  expect(recorded).toBe(true);
  expect(insert).toHaveBeenCalledTimes(2);
  expect(insert.mock.calls[1]?.[0]?.prompt_sha256).toBeUndefined();
  expect(insert.mock.calls[1]?.[0]?.file_path).toBe("l1/b1/jan.pdf");
});

describe("buildParsedStatementInsert", () => {
  it("maps a reconciled outcome with no code", () => {
    const row = buildParsedStatementInsert({
      batchId: "b1",
      leadId: "l1",
      filePath: "l1/b1/jan.pdf",
      outcome: "reconciled",
      reconCode: null,
      sourceType: "bank",
      detail: null,
      parsed: emptyParsedStatement,
      model: "claude-opus-5",
      usage: { inputTokens: 10, outputTokens: 2 },
    });
    expect(row.batch_id).toBe("b1");
    expect(row.outcome).toBe("reconciled");
    expect(row.recon_code).toBeNull();
    expect(row.source_type).toBe("bank");
    expect(row.model).toBe("claude-opus-5");
    expect(row.usage).toEqual({ inputTokens: 10, outputTokens: 2 });
  });

  it("carries the recon code and detail on a failure, for the credit-card family too", () => {
    // sourceType: "credit_card" here (rather than repeating "bank") is what proves
    // buildParsedStatementInsert carries EITHER value of the CHECK constraint through
    // to the insert payload, not just the default.
    const row = buildParsedStatementInsert({
      batchId: "b1",
      leadId: null,
      filePath: "l1/b1/mar.pdf",
      outcome: "failed",
      reconCode: "balance_mismatch",
      sourceType: "credit_card",
      detail: "Discrepancy of 4250 pence",
      parsed: null,
      model: "claude-opus-5",
      usage: null,
    });
    expect(row.outcome).toBe("failed");
    expect(row.recon_code).toBe("balance_mismatch");
    expect(row.source_type).toBe("credit_card");
    expect(row.detail).toBe("Discrepancy of 4250 pence");
    expect(row.lead_id).toBeNull();
  });

  it("never carries a raw model response field", () => {
    // Storing the raw text would be the same financial data in a second shape.
    const row = buildParsedStatementInsert({
      batchId: "b1",
      leadId: "l1",
      filePath: "p",
      outcome: "reconciled",
      reconCode: null,
      sourceType: "bank",
      detail: null,
      parsed: emptyParsedStatement,
      model: "claude-opus-5",
      usage: null,
    });
    expect(Object.keys(row)).not.toContain("raw");
    expect(Object.keys(row)).not.toContain("response");
    expect(Object.keys(row)).not.toContain("text");
  });
});

/** Minimal fake covering the select→eq→order chain this function uses. */
function fakeClient(result: {
  data: unknown;
  error: { message: string } | null;
}): SupabaseClient {
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: () => chain,
    order: () => Promise.resolve(result),
  };
  return { from: () => chain } as unknown as SupabaseClient;
}

describe("getParsedStatementsForBatch", () => {
  beforeEach(() => {
    mockListHolds.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  it("returns null (a read FAILURE, not an empty batch) when Supabase is unconfigured", async () => {
    mockGetClient.mockReturnValue(null);

    await expect(getParsedStatementsForBatch("b1")).resolves.toBeNull();
  });

  it("returns null (never throws, and never []) when the query errors", async () => {
    // [] is reserved for "this batch genuinely has zero rows" — see the doc comment.
    // A caller (the chain route) must be able to tell a read failure apart from that,
    // or a transient error gets reported as "every file unparsed".
    mockGetClient.mockReturnValue(
      fakeClient({ data: null, error: { message: "JWT expired" } }),
    );

    await expect(getParsedStatementsForBatch("b1")).resolves.toBeNull();
  });

  it("returns an empty array (not null) when the batch genuinely has no rows yet", async () => {
    mockGetClient.mockReturnValue(fakeClient({ data: [], error: null }));

    const rows = await getParsedStatementsForBatch("b1");

    expect(rows).not.toBeNull();
    expect(rows).toEqual([]);
  });

  it("maps snake_case columns to the domain shape, oldest first, including source_type", async () => {
    // "credit_card" here (not "bank") is what proves the READ side actually
    // carries the column through, rather than merely matching a coincidental
    // default.
    mockGetClient.mockReturnValue(
      fakeClient({
        data: [
          {
            batch_id: "b1",
            lead_id: "l1",
            file_path: "l1/b1/jan.pdf",
            outcome: "reconciled",
            recon_code: null,
            source_type: "credit_card",
            detail: null,
            parsed: emptyParsedStatement,
            model: "claude-opus-5",
            usage: { inputTokens: 1, outputTokens: 2 },
            parsed_at: "2026-01-01T00:00:00.000Z",
          },
        ],
        error: null,
      }),
    );

    const rows = await getParsedStatementsForBatch("b1");

    expect(rows).not.toBeNull();
    expect(rows).toHaveLength(1);
    expect(rows?.[0]).toEqual({
      batchId: "b1",
      leadId: "l1",
      filePath: "l1/b1/jan.pdf",
      outcome: "reconciled",
      reconCode: null,
      sourceType: "credit_card",
      detail: null,
      parsed: emptyParsedStatement,
      model: "claude-opus-5",
      usage: { inputTokens: 1, outputTokens: 2 },
      parsedAt: "2026-01-01T00:00:00.000Z",
    });
  });

  it("appends held decisions as terminal read records", async () => {
    mockGetClient.mockReturnValue(fakeClient({ data: [], error: null }));
    mockListHolds.mockResolvedValue([
      {
        leadId: "l1",
        batchId: "b1",
        fileIndex: 0,
        filePath: "l1/b1/jan.pdf",
        sourceType: "bank",
        decidedAt: "2026-01-02T00:00:00.000Z",
      },
    ]);

    const rows = await getParsedStatementsForBatch("b1");

    expect(rows?.[0]).toMatchObject({
      outcome: "held",
      filePath: "l1/b1/jan.pdf",
      sourceType: "bank",
      parsed: null,
    });
  });

  it("never logs a row on error — only the message", async () => {
    // A row carries transcribed financial data; only error.message may reach a log.
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    mockGetClient.mockReturnValue(
      fakeClient({
        data: null,
        error: { message: "permission denied for table parsed_statements" },
      }),
    );

    await getParsedStatementsForBatch("b1");

    for (const call of consoleError.mock.calls) {
      expect(call).not.toContain(emptyParsedStatement);
    }
    consoleError.mockRestore();
  });
});
