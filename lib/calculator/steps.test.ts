import { describe, expect, it } from "vitest";
import { CALC_STEPS, parseStep, STEP_PARAM } from "@/lib/calculator/steps";

describe("parseStep", () => {
  it("accepts every step in the vocabulary", () => {
    for (const step of CALC_STEPS) {
      expect(parseStep(step)).toBe(step);
    }
  });

  it("rejects anything outside the vocabulary", () => {
    // Exact match only — no trimming, no case-folding. A stale or hand-edited
    // token must be refused outright rather than coerced into a near-miss.
    for (const raw of [
      "Result",
      " result",
      "result ",
      "RESULT",
      "results",
      "prepare-return",
      "",
      "__proto__",
      "input,result",
    ]) {
      expect(parseStep(raw)).toBeNull();
    }
  });

  it("rejects an absent parameter", () => {
    expect(parseStep(null)).toBeNull();
    expect(parseStep(undefined)).toBeNull();
  });

  it("names the query parameter the URL uses", () => {
    expect(STEP_PARAM).toBe("step");
  });

  it("parses the CIS statement step", () => {
    expect(parseStep("cis")).toBe("cis");
  });

  it("lists the twelve journey steps, input first, with no duplicates", () => {
    // input must be first: it is the flow's entry point and the clamp's floor.
    expect(CALC_STEPS[0]).toBe("input");
    expect(CALC_STEPS).toHaveLength(12);
    // The count and the Set size are asserted separately on purpose: equal lengths
    // would still pass if a step were duplicated and another dropped.
    expect(new Set(CALC_STEPS).size).toBe(12);
    // Both out-of-scope gates are steps in their own right, so a stale URL token for
    // either is parseable and can be clamped rather than silently ignored.
    expect(CALC_STEPS).toContain("vat");
    expect(CALC_STEPS).toContain("region");
  });
});
