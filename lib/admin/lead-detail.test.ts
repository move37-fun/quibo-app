import { afterEach, describe, expect, it, vi } from "vitest";

// Mock the collaborators `summariseBatchParse` calls, rather than the whole
// aggregator's Supabase reads (fetchById/fetchWhere/listProfiles/...): this keeps the
// test scoped to the guards under review — degrading a throw/read-failure to a safe
// shape — without standing up the entire lead-detail read path.
vi.mock("@/lib/bank-statements/parsed-store", () => ({
  getParsedStatementsForBatch: vi.fn(),
}));
// assessBatchForGrouping feeds `chain`. Mocked alongside summariseParsedFiles for
// the same reason: its own gap/overlap behaviour is unit-tested next to
// reconcileBankBatch (lib/bank-statements/parsed-status.test.ts), so what is under
// test here is only that summariseBatchParse surfaces its verdict as a boolean.
vi.mock("@/lib/bank-statements/parsed-status", () => ({
  summariseParsedFiles: vi.fn(),
  assessBatchForGrouping: vi.fn(),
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
import {
  assessBatchForGrouping,
  summariseParsedFiles,
} from "@/lib/bank-statements/parsed-status";
import { getParsedStatementsForBatch } from "@/lib/bank-statements/parsed-store";
import { getProposalsForBatch } from "@/lib/bank-statements/proposal-store";

const mockGetRows = vi.mocked(getParsedStatementsForBatch);
const mockSummarise = vi.mocked(summariseParsedFiles);
const mockAssess = vi.mocked(assessBatchForGrouping);
const mockGetProposals = vi.mocked(getProposalsForBatch);

describe("summariseBatchParse", () => {
  afterEach(() => {
    mockGetRows.mockReset();
    mockSummarise.mockReset();
    mockGetProposals.mockReset();
    mockAssess.mockReset();
    // The default verdict: a complete, chained batch. Tests that care about the
    // chain override it explicitly.
    mockAssess.mockReturnValue({ kind: "ready", statements: [] });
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

    const result = await summariseBatchParse(
      "batch-1",
      [{ path: "lead-1/batch-1/statement.pdf", name: "statement.pdf" }],
      true,
    );

    // Mirrors the `rows === null` read-failure branch: withholds files and flags
    // readFailed so the UI shows "Couldn't load parse state" and hides the Parse
    // button, instead of throwing and taking the whole admin lead page down.
    expect(result).toEqual({
      batchId: "batch-1",
      files: [],
      readFailed: true,
      alreadyCategorised: false,
      // A batch whose state could not be determined must not look chained — that
      // is what keeps the categorise button withheld rather than offered.
      chain: "unknown",
      isNewest: true,
    });
  });

  it("returns the summarised files when nothing throws", async () => {
    mockGetRows.mockResolvedValue([]);
    mockGetProposals.mockResolvedValue([]);
    mockSummarise.mockReturnValue([{ kind: "unparsed" }]);

    const result = await summariseBatchParse(
      "batch-2",
      [{ path: "lead-1/batch-2/statement.pdf", name: "statement.pdf" }],
      true,
    );

    expect(result.batchId).toBe("batch-2");
    expect(result.readFailed).toBe(false);
    expect(result.files).toHaveLength(1);
    expect(result.alreadyCategorised).toBe(false);
    expect(result.chain).toBe("held");
    expect(result.isNewest).toBe(true);
  });

  it("reports the chain as broken when the batch does not chain, from the SAME statuses summariseParsedFiles produced", async () => {
    // The whole point of sharing assessBatchForGrouping: a batch every file of
    // which reconciled can still have a missing month or a duplicated one, and
    // this label is what stops the admin being offered a button whose route
    // would only 409 batch_unchained.
    mockGetRows.mockResolvedValue([]);
    mockGetProposals.mockResolvedValue([]);
    const STATUSES = [{ kind: "unparsed" as const }];
    mockSummarise.mockReturnValue(STATUSES);
    mockAssess.mockReturnValue({ kind: "unchained", reason: "broken" });

    const result = await summariseBatchParse(
      "batch-6",
      [{ path: "lead-1/batch-6/statement.pdf", name: "statement.pdf" }],
      true,
    );

    expect(result.chain).toBe("broken");
    expect(result.readFailed).toBe(false);
    // Fed the statuses, never a re-derived list of its own — a second derivation
    // is exactly the drift this function exists to prevent.
    expect(mockAssess).toHaveBeenCalledWith(STATUSES);
  });

  it("carries isNewest through untouched — the caller owns that ordering", async () => {
    mockGetRows.mockResolvedValue([]);
    mockGetProposals.mockResolvedValue([]);
    mockSummarise.mockReturnValue([{ kind: "unparsed" }]);

    const result = await summariseBatchParse(
      "batch-7",
      [{ path: "lead-1/batch-7/statement.pdf", name: "statement.pdf" }],
      false,
    );

    expect(result.isNewest).toBe(false);
  });

  it("returns the read-failure shape when the store read itself fails, without calling summariseParsedFiles", async () => {
    mockGetRows.mockResolvedValue(null);
    mockGetProposals.mockResolvedValue([]);

    const result = await summariseBatchParse(
      "batch-3",
      [{ path: "lead-1/batch-3/statement.pdf" }],
      true,
    );

    expect(result).toEqual({
      batchId: "batch-3",
      files: [],
      readFailed: true,
      alreadyCategorised: false,
      chain: "unknown",
      isNewest: true,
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
        proposedBy: null,
        confidence: "high",
        reason: "sentinel reason",
        matched: null,
        model: "sentinel-model",
        usage: null,
        proposedAt: "2026-08-11T00:00:00.000Z",
      },
    ]);

    const result = await summariseBatchParse(
      "batch-4",
      [{ path: "lead-1/batch-4/statement.pdf", name: "statement.pdf" }],
      true,
    );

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

    const result = await summariseBatchParse(
      "batch-5",
      [{ path: "lead-1/batch-5/statement.pdf", name: "statement.pdf" }],
      true,
    );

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
    chain: "held",
    isNewest: true,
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

  it("orders the reconciled-files check BEFORE the chain check", () => {
    // A batch with an unparsed file can't chain either (the chain is meaningless
    // across a file nobody transcribed), so both conditions fail together — the
    // actionable reason is the missing parse, not the chain it causes.
    expect(
      categoriseDisabledReason(
        parse({
          files: [{ ...reconciledFile(), status: "unparsed" }],
          chain: "broken",
        }),
        "2025/26",
      ),
    ).toBe("Every file in this batch must be reconciled first.");
  });

  it("names a batch that doesn't chain, when every file HAS reconciled", () => {
    // Not the same condition as the one above: per-file reconciliation is
    // satisfied here, and the batch still misstates the year (a missing month
    // under-claims, the same month twice over-claims). The copy names no file,
    // date or balance.
    expect(
      categoriseDisabledReason(parse({ chain: "broken" }), "2025/26"),
    ).toBe("These statements don't join up — check the batch chain first.");
  });

  it("names an unreadable period as its own reason, never as a missing month", () => {
    // A batch of ONE whose period line could not be read. The refusal stands —
    // nothing proves that statement covers the year — but the old copy sent an
    // operator looking for a statement that was never missing, because with a
    // single statement there is no pair that could fail to join.
    expect(
      categoriseDisabledReason(
        parse({ chain: "period_unreadable" }),
        "2025/26",
      ),
    ).toBe("Couldn't read this statement's period dates — re-parse the file.");
  });

  it("names a superseded batch, ahead of every other condition", () => {
    // Categorising an older batch transmits every merchant narrative for
    // proposals the customer-facing read (newest batch only) will never look at.
    // Checked first because nothing else about the batch can make that worth
    // doing — including a missing tax year, which is otherwise the first refusal.
    expect(
      categoriseDisabledReason(parse({ isNewest: false }), "2025/26"),
    ).toBe(
      "A newer upload supersedes this batch — categorise that one instead.",
    );
    expect(categoriseDisabledReason(parse({ isNewest: false }), null)).toBe(
      "A newer upload supersedes this batch — categorise that one instead.",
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
