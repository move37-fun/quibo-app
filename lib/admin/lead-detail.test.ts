import { afterEach, describe, expect, it, vi } from "vitest";

// Mock the two collaborators `summariseBatchParse` calls, rather than the whole
// aggregator's Supabase reads (fetchById/fetchWhere/listProfiles/...): this keeps the
// test scoped to the one guard under review — degrading a throw to a read-failure
// shape — without standing up the entire lead-detail read path.
vi.mock("@/lib/bank-statements/parsed-store", () => ({
  getParsedStatementsForBatch: vi.fn(),
}));
vi.mock("@/lib/bank-statements/parsed-status", () => ({
  summariseParsedFiles: vi.fn(),
}));

import { summariseBatchParse } from "@/lib/admin/lead-detail";
import { summariseParsedFiles } from "@/lib/bank-statements/parsed-status";
import { getParsedStatementsForBatch } from "@/lib/bank-statements/parsed-store";

const mockGetRows = vi.mocked(getParsedStatementsForBatch);
const mockSummarise = vi.mocked(summariseParsedFiles);

describe("summariseBatchParse", () => {
  afterEach(() => {
    mockGetRows.mockReset();
    mockSummarise.mockReset();
  });

  it("degrades to a read-failure shape when summariseParsedFiles throws on a malformed stored row", async () => {
    // Simulates a legacy/malformed `parsed_statements.parsed` jsonb value that doesn't
    // match ParsedBankStatement — summariseParsedFiles (via reconcileBankStatement)
    // does unguarded property access on it and throws.
    mockGetRows.mockResolvedValue([]);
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
    expect(result).toEqual({ batchId: "batch-1", files: [], readFailed: true });
  });

  it("returns the summarised files when nothing throws", async () => {
    mockGetRows.mockResolvedValue([]);
    mockSummarise.mockReturnValue([{ kind: "unparsed" }]);

    const result = await summariseBatchParse("batch-2", [
      { path: "lead-1/batch-2/statement.pdf", name: "statement.pdf" },
    ]);

    expect(result.batchId).toBe("batch-2");
    expect(result.readFailed).toBe(false);
    expect(result.files).toHaveLength(1);
  });

  it("returns the read-failure shape when the store read itself fails, without calling summariseParsedFiles", async () => {
    mockGetRows.mockResolvedValue(null);

    const result = await summariseBatchParse("batch-3", [
      { path: "lead-1/batch-3/statement.pdf" },
    ]);

    expect(result).toEqual({ batchId: "batch-3", files: [], readFailed: true });
    expect(mockSummarise).not.toHaveBeenCalled();
  });
});
