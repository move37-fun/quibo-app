import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";

// getProposalsForBatch/recordProposals call getServiceSupabase() internally (not
// injected), so mock the module to control "unconfigured" (null) vs a fake client
// per test — same pattern as lib/bank-statements/parsed-store.test.ts.
vi.mock("@/lib/supabase/server", () => ({ getServiceSupabase: vi.fn() }));

import {
  buildProposalInsert,
  getProposalsForBatch,
  type ProposalRow,
  recordProposals,
} from "@/lib/bank-statements/proposal-store";
import { getServiceSupabase } from "@/lib/supabase/server";

const mockGetClient = vi.mocked(getServiceSupabase);
const source = vi.hoisted(() => ({ enabled: false, validations: vi.fn() }));
vi.mock("@/config/bank-source-validation", () => ({
  isBankSourceValidationEnabled: () => source.enabled,
}));
vi.mock("./source-validation-store", () => ({
  getCurrentBankValidations: source.validations,
}));
afterEach(() => {
  source.enabled = false;
});

const base: ProposalRow = {
  batchId: "b1",
  leadId: "l1",
  taxYear: "2025/26",
  merchantKey: "screwfix",
  outcome: "proposed",
  category: "tools_and_equipment",
  confidence: "high",
  reason: "Trade tool merchant.",
  matched: null,
  model: "claude-opus-5",
  usage: { inputTokens: 10, outputTokens: 20 },
};

describe("buildProposalInsert", () => {
  it("maps every domain field to its snake_case column", () => {
    expect(buildProposalInsert(base)).toEqual({
      batch_id: "b1",
      lead_id: "l1",
      tax_year: "2025/26",
      test_run_id: null,
      merchant_key: "screwfix",
      outcome: "proposed",
      category: "tools_and_equipment",
      confidence: "high",
      reason: "Trade tool merchant.",
      personal_reason: null,
      matched: null,
      model: "claude-opus-5",
      model_category: null,
      model_confidence: null,
      model_reason: null,
      model_personal_reason: null,
      code_override: null,
      usage: { inputTokens: 10, outputTokens: 20 },
      // NULL means the MODEL proposed this — the resting state, and not the same
      // as an unknown human. An admin override sets it to their email.
      proposed_by: null,
      prompt_sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      schema_sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      rule_version: expect.stringMatching(/^2026-10-02:[a-f0-9]{16}$/),
      source_proposal_id: null,
      model_proposal_id: null,
      review_error_type: null,
      review_note: null,
    });
  });

  it("stores a structured personal reason without changing the tax category", () => {
    const insert = buildProposalInsert({
      ...base,
      outcome: "personal",
      category: null,
      personalReason: "ordinary_clothing",
    });
    expect(insert.personal_reason).toBe("ordinary_clothing");
    expect(insert.category).toBeNull();
  });

  it("links a human review to the exact proposal and model baseline", () => {
    const insert = buildProposalInsert({
      ...base,
      model: "admin-override",
      proposedBy: "reviewer@example.test",
      sourceProposalId: "source-1",
      modelProposalId: "model-1",
      reviewErrorType: "wrong_category",
      reviewNote: "The invoice is for materials, not vehicle costs.",
    });
    expect(insert).toMatchObject({
      source_proposal_id: "source-1",
      model_proposal_id: "model-1",
      review_error_type: "wrong_category",
      review_note: "The invoice is for materials, not vehicle costs.",
      prompt_sha256: null,
      schema_sha256: null,
      rule_version: null,
    });
  });

  it("sends an override's author, and NULL when the model proposed it", () => {
    // The column exists so a human edit is distinguishable from a model's row.
    // Both undefined (the categorise route, which never sets it) and an explicit
    // null must land as NULL, or "written by the model" becomes ambiguous.
    expect(buildProposalInsert(base).proposed_by).toBeNull();
    expect(
      buildProposalInsert({ ...base, proposedBy: null }).proposed_by,
    ).toBeNull();
    expect(
      buildProposalInsert({ ...base, proposedBy: "staff@quibo.co.uk" })
        .proposed_by,
    ).toBe("staff@quibo.co.uk");
  });

  it("writes NO amount column — amounts stay in parsed_statements", () => {
    // Duplicating amounts here would double the retention surface of the most
    // sensitive field for no new answer.
    const keys = Object.keys(buildProposalInsert(base));
    expect(keys).not.toContain("total_pence");
    expect(keys).not.toContain("amount");
    expect(JSON.stringify(buildProposalInsert(base))).not.toContain("4599");
  });

  it("carries the deny-list entry and no category for never_allowable", () => {
    const insert = buildProposalInsert({
      ...base,
      outcome: "never_allowable",
      category: null,
      confidence: null,
      reason: null,
      matched: "parking fine",
    });
    expect(insert.matched).toBe("parking fine");
    expect(insert.category).toBeNull();
  });

  it("carries only reason, with category/confidence/matched all null, for unplaceable", () => {
    // unplaceable is a merchant the model couldn't place at all — it becomes a
    // question for the customer, not a proposal, so nothing but the reason fills.
    const insert = buildProposalInsert({
      ...base,
      outcome: "unplaceable",
      category: null,
      confidence: null,
      reason: "No matching category for this merchant.",
      matched: null,
    });
    expect(insert.reason).toBe("No matching category for this merchant.");
    expect(insert.category).toBeNull();
    expect(insert.confidence).toBeNull();
    expect(insert.matched).toBeNull();
  });
});

/** Minimal fake covering the insert and select→eq→order chains this module uses. */
function fakeClient(result: {
  data: unknown;
  error: { message: string } | null;
}): SupabaseClient {
  const chain: Record<string, unknown> = {
    insert: () => Promise.resolve(result),
    select: () => chain,
    eq: () => chain,
    order: () => Promise.resolve(result),
  };
  return { from: () => chain } as unknown as SupabaseClient;
}

it("reads proposals through a run ID filter and does not use legacy fallback", async () => {
  const filters: unknown[][] = [];
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = (...args: unknown[]) => {
    filters.push(args);
    return chain;
  };
  chain.order = async () => ({ data: [], error: null });
  mockGetClient.mockReturnValue({
    from: () => chain,
  } as unknown as SupabaseClient);
  expect(await getProposalsForBatch("batch-1", "run-2")).toEqual([]);
  expect(filters).toContainEqual(["batch_id", "batch-1"]);
  expect(filters).toContainEqual(["test_run_id", "run-2"]);
});

describe("recordProposals", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it("returns true for an empty array WITHOUT calling getServiceSupabase", async () => {
    // No merchants to record means nothing to write — and nothing to configure
    // either; a caller with Supabase unset must not be penalised for an empty batch.
    await expect(recordProposals([])).resolves.toBe(true);
    expect(mockGetClient).not.toHaveBeenCalled();
  });

  it("keeps model proposals writable before the review migration", async () => {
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

    await expect(recordProposals([base])).resolves.toBe(true);
    expect(insert).toHaveBeenCalledTimes(2);
    expect(insert.mock.calls[0]?.[0]?.[0].prompt_sha256).toBeDefined();
    expect(insert.mock.calls[1]?.[0]?.[0].prompt_sha256).toBeUndefined();
    expect(insert.mock.calls[1]?.[0]?.[0].merchant_key).toBe("screwfix");
  });

  it("does not discard a human correction's provenance on an old schema", async () => {
    const insert = vi.fn().mockResolvedValue({
      error: {
        code: "PGRST204",
        message:
          "Could not find the 'source_proposal_id' column in the schema cache",
      },
    });
    mockGetClient.mockReturnValue({
      from: () => ({ insert }),
    } as unknown as SupabaseClient);
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    await expect(
      recordProposals([
        {
          ...base,
          proposedBy: "admin@example.test",
          sourceProposalId: "source-1",
        },
      ]),
    ).resolves.toBe(false);
    expect(insert).toHaveBeenCalledTimes(1);
    consoleError.mockRestore();
  });
});

describe("getProposalsForBatch", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it("returns null (a read FAILURE, not an empty batch) when Supabase is unconfigured", async () => {
    mockGetClient.mockReturnValue(null);

    await expect(getProposalsForBatch("b1")).resolves.toBeNull();
  });

  it("returns null (never throws, and never []) when the query errors", async () => {
    // [] is reserved for "this batch genuinely has zero rows" — see the doc comment.
    // A caller must be able to tell a read failure apart from that, or a transient
    // error gets reported as "nothing was ever sent", which would re-authorise
    // sending a customer's data to Anthropic a second time.
    mockGetClient.mockReturnValue(
      fakeClient({ data: null, error: { message: "JWT expired" } }),
    );

    await expect(getProposalsForBatch("b1")).resolves.toBeNull();
  });

  it("returns an empty array (not null) when the batch genuinely has no rows yet", async () => {
    mockGetClient.mockReturnValue(fakeClient({ data: [], error: null }));

    const rows = await getProposalsForBatch("b1");

    expect(rows).not.toBeNull();
    expect(rows).toEqual([]);
  });

  it("reads the existing proposal schema when review columns are absent", async () => {
    const select = vi.fn();
    const chain = {
      eq: () => chain,
      order: async () =>
        select.mock.calls.length === 1
          ? {
              data: null,
              error: {
                code: "42703",
                message: "column categorize_proposals.seq does not exist",
              },
            }
          : {
              data: [
                {
                  id: "model-1",
                  batch_id: "b1",
                  merchant_key: "screwfix",
                  proposed_at: "2026-01-01T00:00:00Z",
                  proposed_by: null,
                },
              ],
              error: null,
            },
    };
    select.mockImplementation(() => chain);
    mockGetClient.mockReturnValue({
      from: () => ({ select }),
    } as unknown as SupabaseClient);

    const rows = await getProposalsForBatch("b1");
    expect(select).toHaveBeenCalledTimes(2);
    expect(rows?.[0]?.id).toBe("model-1");
    expect(rows?.[0]?.seq).toBeUndefined();
  });

  it("preserves review ordering when only the new reuse column is absent", async () => {
    const select = vi.fn();
    const chain = {
      eq: () => chain,
      order: async () =>
        select.mock.calls.length === 1
          ? {
              data: null,
              error: {
                code: "42703",
                message:
                  "column categorize_proposals.reused_from_proposal_id does not exist",
              },
            }
          : {
              data: [
                {
                  id: "correction",
                  seq: 2,
                  batch_id: "b1",
                  merchant_key: "screwfix",
                  proposed_at: "2026-10-01",
                  proposed_by: "reviewer",
                },
              ],
              error: null,
            },
    };
    select.mockImplementation(() => chain);
    mockGetClient.mockReturnValue({
      from: () => ({ select }),
    } as unknown as SupabaseClient);
    const rows = await getProposalsForBatch("b1");
    expect(select.mock.calls[1][0]).toContain("seq");
    expect(rows?.[0]?.seq).toBe(2);
  });

  it("maps snake_case columns to the domain shape, including proposed_at → proposedAt", async () => {
    mockGetClient.mockReturnValue(
      fakeClient({
        data: [
          {
            batch_id: "b1",
            lead_id: "l1",
            tax_year: "2025/26",
            merchant_key: "screwfix",
            outcome: "proposed",
            category: "tools_and_equipment",
            confidence: "high",
            reason: "Trade tool merchant.",
            matched: null,
            model: "claude-opus-5",
            usage: { inputTokens: 1, outputTokens: 2 },
            proposed_at: "2026-01-01T00:00:00.000Z",
          },
        ],
        error: null,
      }),
    );

    const rows = await getProposalsForBatch("b1");

    expect(rows).not.toBeNull();
    expect(rows).toHaveLength(1);
    expect(rows?.[0]).toEqual({
      id: undefined,
      seq: undefined,
      batchId: "b1",
      leadId: "l1",
      taxYear: "2025/26",
      merchantKey: "screwfix",
      outcome: "proposed",
      category: "tools_and_equipment",
      confidence: "high",
      reason: "Trade tool merchant.",
      personalReason: null,
      matched: null,
      model: "claude-opus-5",
      usage: { inputTokens: 1, outputTokens: 2 },
      proposedAt: "2026-01-01T00:00:00.000Z",
      // Always present on a read, unlike the write shape where it is optional.
      // Null here because this fixture row has no proposed_by column value.
      proposedBy: null,
      sourceProposalId: null,
      modelProposalId: null,
      reviewErrorType: null,
      reviewNote: null,
    });
  });

  it("never logs a row or a merchant_key on error — only the message", async () => {
    // merchant_key is transcribed customer narrative; only error.message may reach a log.
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    mockGetClient.mockReturnValue(
      fakeClient({
        data: null,
        error: { message: "permission denied for table categorize_proposals" },
      }),
    );

    await getProposalsForBatch("b1");

    for (const call of consoleError.mock.calls) {
      for (const arg of call) {
        expect(arg).not.toContain("screwfix");
        if (typeof arg === "object" && arg !== null) {
          expect(JSON.stringify(arg)).not.toContain("merchant_key");
        }
      }
    }
    consoleError.mockRestore();
  });
});

it("binds proposal writes to source validation IDs", () => {
  expect(
    buildProposalInsert({ ...base, bankSourceValidationIds: ["validation-1"] }),
  ).toHaveProperty("bank_source_validation_ids", ["validation-1"]);
});
it("excludes stale and feature-off source proposals from all downstream readers", async () => {
  const row = {
    ...buildProposalInsert(base),
    id: "proposal-1",
    proposed_at: "2026-11-03",
    bank_source_validation_ids: ["validation-1"],
  };
  mockGetClient.mockReturnValue(fakeClient({ data: [row], error: null }));
  expect(await getProposalsForBatch("b1")).toEqual([]);
  source.enabled = true;
  source.validations.mockResolvedValue([
    { id: "validation-1", result: { kind: "verified" } },
  ]);
  expect(await getProposalsForBatch("b1")).toHaveLength(1);
  source.validations.mockResolvedValue([
    { id: "validation-2", result: { kind: "verified" } },
  ]);
  expect(await getProposalsForBatch("b1")).toEqual([]);
  source.validations.mockResolvedValue(null);
  expect(await getProposalsForBatch("b1")).toBeNull();
});
