import { describe, expect, it } from "vitest";

describe("answer-ownership aliases", () => {
  it("re-exports the shared parser rather than a copy of it", async () => {
    const { parseAnswerOwnership } = await import("./answer-ownership");
    const { parseCaseOwnership } = await import("@/lib/upload/case-ownership");
    // Identity, not equivalence: two parsers that merely agree today are the
    // drift this move exists to prevent.
    expect(parseAnswerOwnership).toBe(parseCaseOwnership);
  });
});
