import { describe, expect, it } from "vitest";
import { classifyBatch } from "@/app/api/admin/bank-statements/[batchId]/parse/route";

describe("classifyBatch", () => {
  it("is reconciled only when every file reconciled AND the chain held", () => {
    expect(classifyBatch({ total: 3, reconciled: 3, chainHeld: true })).toBe(
      "reconciled",
    );
  });

  it("is partial when some files reconciled and some did not", () => {
    expect(classifyBatch({ total: 4, reconciled: 3, chainHeld: false })).toBe(
      "partial",
    );
  });

  it("is failed when nothing reconciled", () => {
    expect(classifyBatch({ total: 3, reconciled: 0, chainHeld: false })).toBe(
      "failed",
    );
  });

  it("is partial when every file reconciled but the batch chain broke", () => {
    // A missing month leaves each statement individually valid while the run has a
    // hole in it. Calling that "reconciled" would let a year with a gap flow onward.
    expect(classifyBatch({ total: 3, reconciled: 3, chainHeld: false })).toBe(
      "partial",
    );
  });

  it("is failed for an empty batch", () => {
    // An empty batch is not a reconciled year — the library's own empty_batch rule.
    expect(classifyBatch({ total: 0, reconciled: 0, chainHeld: false })).toBe(
      "failed",
    );
  });
});
