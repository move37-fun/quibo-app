import { describe, expect, it } from "vitest";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { Answer } from "@/lib/live-questions/types";
import { recomputeInputFromAnswers } from "./from-answers";

const applied: AppliedAnswers = {
  confirmed: [],
  excluded: [],
  outstanding: [],
  // No group is line-editable in these fixtures: none of them exercises the
  // ledger, and an empty set declines every per-line control (fail-closed).
  lineEditableMerchantKeys: new Set<string>(),
  groupWorkShareByMerchantKey: new Map(),
};

const turnoverAnswer: Answer = {
  questionId: "turnover_declared",
  kind: "turnover_declared",
  turnoverPence: 3_000_000,
  cisDeductedPence: 600_000,
};

function build(answers: readonly Answer[]) {
  return recomputeInputFromAnswers({
    applied,
    answers,
    taxYear: "2025/26",
    region: "rest_of_uk",
  });
}

describe("recomputeInputFromAnswers", () => {
  it("reports the turnover question as missing rather than assuming zero", () => {
    // A zero turnover would reach recompute as `missing_turnover`, which reads
    // as a data fault; this says plainly that a question is unanswered.
    expect(build([])).toEqual({ ok: false, missing: "turnover_declared" });
  });

  it("carries the declared figures through", () => {
    const out = build([turnoverAnswer]);
    if (!out.ok) throw new Error("expected ok");
    expect(out.input.turnoverPence).toBe(3_000_000);
    expect(out.input.cisDeductedPence).toBe(600_000);
  });
});
