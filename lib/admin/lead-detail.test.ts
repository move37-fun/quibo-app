import { afterEach, describe, expect, it, vi } from "vitest";

// Mock the collaborators `summariseBatchParse` calls, rather than the whole
// aggregator's Supabase reads (fetchById/fetchWhere/listProfiles/...): this keeps the
// test scoped to the guards under review — degrading a throw/read-failure to a safe
// shape — without standing up the entire lead-detail read path.
vi.mock("@/lib/bank-statements/parsed-store", () => ({
  getParsedStatementsForBatch: vi.fn(),
}));
vi.mock("@/lib/bank-statements/parsed-status", () => ({
  summariseParsedFiles: vi.fn(),
}));
// getProposalsForBatch feeds alreadyCategorised. Mocked (not left to hit the real
// Supabase client) so its default null-vs-[] behaviour is under this test's control,
// same as the parse-side collaborators above.
vi.mock("@/lib/bank-statements/proposal-store", () => ({
  getProposalsForBatch: vi.fn(),
}));

import type {
  BankBatchParse,
  BankParseFile,
} from "@/lib/admin/bank-parse-view";
import {
  categoriseDisabledReason,
  summariseBatchParse,
} from "@/lib/admin/lead-detail";
import { summariseParsedFiles } from "@/lib/bank-statements/parsed-status";
import { getParsedStatementsForBatch } from "@/lib/bank-statements/parsed-store";
import { getProposalsForBatch } from "@/lib/bank-statements/proposal-store";

const mockGetRows = vi.mocked(getParsedStatementsForBatch);
const mockSummarise = vi.mocked(summariseParsedFiles);
const mockGetProposals = vi.mocked(getProposalsForBatch);

describe("summariseBatchParse", () => {
  afterEach(() => {
    mockGetRows.mockReset();
    mockSummarise.mockReset();
    mockGetProposals.mockReset();
  });

  it("degrades to a read-failure shape when summariseParsedFiles throws on a malformed stored row", async () => {
    // Simulates a legacy/malformed `parsed_statements.parsed` jsonb value that doesn't
    // match ParsedBankStatement — summariseParsedFiles (via reconcileBankStatement)
    // does unguarded property access on it and throws.
    mockGetRows.mockResolvedValue([]);
    mockGetProposals.mockResolvedValue([]);
    mockSummarise.mockImplementation(() => {
      throw new TypeError(
        "Cannot read properties of undefined (reading 'length')",
      );
    });

    const result = await summariseBatchParse("batch-1", [
      { path: "lead-1/batch-1/statement.pdf", name: "statement.pdf" },
    ]);

    // Mirrors the `rows === null` read-failure branch: withholds files and flags
    // readFailed so the UI shows "Couldn't load parse state" and hides the Parse
    // button, instead of throwing and taking the whole admin lead page down.
    expect(result).toEqual({
      batchId: "batch-1",
      files: [],
      readFailed: true,
      alreadyCategorised: false,
    });
  });

  it("returns the summarised files when nothing throws", async () => {
    mockGetRows.mockResolvedValue([]);
    mockGetProposals.mockResolvedValue([]);
    mockSummarise.mockReturnValue([{ kind: "unparsed" }]);

    const result = await summariseBatchParse("batch-2", [
      { path: "lead-1/batch-2/statement.pdf", name: "statement.pdf" },
    ]);

    expect(result.batchId).toBe("batch-2");
    expect(result.readFailed).toBe(false);
    expect(result.files).toHaveLength(1);
    expect(result.alreadyCategorised).toBe(false);
  });

  it("returns the read-failure shape when the store read itself fails, without calling summariseParsedFiles", async () => {
    mockGetRows.mockResolvedValue(null);
    mockGetProposals.mockResolvedValue([]);

    const result = await summariseBatchParse("batch-3", [
      { path: "lead-1/batch-3/statement.pdf" },
    ]);

    expect(result).toEqual({
      batchId: "batch-3",
      files: [],
      readFailed: true,
      alreadyCategorised: false,
    });
    expect(mockSummarise).not.toHaveBeenCalled();
  });

  it("reports alreadyCategorised when any categorise_proposals row exists for the batch", async () => {
    mockGetRows.mockResolvedValue([]);
    mockSummarise.mockReturnValue([{ kind: "unparsed" }]);
    mockGetProposals.mockResolvedValue([
      {
        batchId: "batch-4",
        leadId: "lead-1",
        taxYear: "2025/26",
        merchantKey: "sentinel-merchant",
        outcome: "proposed",
        category: "tools_and_equipment",
        confidence: "high",
        reason: "sentinel reason",
        matched: null,
        model: "sentinel-model",
        usage: null,
        proposedAt: "2026-08-11T00:00:00.000Z",
      },
    ]);

    const result = await summariseBatchParse("batch-4", [
      { path: "lead-1/batch-4/statement.pdf", name: "statement.pdf" },
    ]);

    expect(result.alreadyCategorised).toBe(true);
  });

  it("treats a categorise_proposals read failure as NOT categorised, never crashing", async () => {
    // getProposalsForBatch returns null on a genuine read failure (never []). The
    // button is one caller among several, so this degrades to a false negative
    // (skip the confirm) rather than blocking on an unknown state — the route's own
    // 409 already_categorised guard still fires if the batch really was attempted.
    mockGetRows.mockResolvedValue([]);
    mockSummarise.mockReturnValue([{ kind: "unparsed" }]);
    mockGetProposals.mockResolvedValue(null);

    const result = await summariseBatchParse("batch-5", [
      { path: "lead-1/batch-5/statement.pdf", name: "statement.pdf" },
    ]);

    expect(result.alreadyCategorised).toBe(false);
    expect(result.readFailed).toBe(false);
  });
});

/** A fully-reconciled, single-file batch — the baseline every test below mutates. */
function reconciledFile(): BankParseFile {
  return {
    path: "lead-1/batch-1/statement.pdf",
    name: "statement.pdf",
    status: "reconciled",
    reconCode: null,
    detail: null,
  };
}

function parse(over: Partial<BankBatchParse>): BankBatchParse {
  return {
    batchId: "batch-1",
    files: [reconciledFile()],
    readFailed: false,
    alreadyCategorised: false,
    ...over,
  };
}

describe("categoriseDisabledReason", () => {
  it("is null (enabled) when the tax year is present and every file reconciled", () => {
    expect(categoriseDisabledReason(parse({}), "2025/26")).toBeNull();
  });

  it("names the missing tax year, independently of the reconciled state", () => {
    // Files are still fully reconciled here — isolating the tax-year condition
    // from the reconciled-files condition, per the Minor-3 instruction to test
    // each condition independently.
    expect(categoriseDisabledReason(parse({}), null)).toBe(
      "This lead has no tax year on file, so it cannot be categorised yet.",
    );
    expect(categoriseDisabledReason(parse({}), undefined)).toBe(
      "This lead has no tax year on file, so it cannot be categorised yet.",
    );
  });

  it("names an unreadable parse state, when the tax year IS present", () => {
    expect(
      categoriseDisabledReason(
        parse({ readFailed: true, files: [] }),
        "2025/26",
      ),
    ).toBe("Couldn't check this batch's reconciled state — retry.");
  });

  it("names an unreconciled file, when the tax year IS present and the read succeeded", () => {
    expect(
      categoriseDisabledReason(
        parse({
          files: [
            reconciledFile(),
            { ...reconciledFile(), status: "unparsed" },
          ],
        }),
        "2025/26",
      ),
    ).toBe("Every file in this batch must be reconciled first.");
  });

  it("names an unreconciled batch for an empty file list too", () => {
    expect(categoriseDisabledReason(parse({ files: [] }), "2025/26")).toBe(
      "Every file in this batch must be reconciled first.",
    );
  });

  it("names a missing parse lookup", () => {
    expect(categoriseDisabledReason(undefined, "2025/26")).toBe(
      "This batch's state hasn't loaded — retry.",
    );
  });

  it("orders the tax-year check BEFORE the reconciled-files check, matching the route's own step order", () => {
    // Both conditions fail here (no tax year AND an unreconciled file) — the
    // route's step 6 (tax year) runs before its step 7 (reconciled files), so
    // this must report the tax-year reason, never the reconciled-files one.
    const bothFail = parse({
      files: [{ ...reconciledFile(), status: "unparsed" }],
    });
    expect(categoriseDisabledReason(bothFail, null)).toBe(
      "This lead has no tax year on file, so it cannot be categorised yet.",
    );
  });
});
