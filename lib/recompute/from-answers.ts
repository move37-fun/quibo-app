/**
 * Assemble a `RecomputeInput` from what the customer has actually answered.
 *
 * PURE, like the rest of `lib/recompute/` — the caller does the I/O and hands
 * the loaded answers in. This is the seam between the live-questions flow and
 * recompute, and it exists so neither side has to know the other's shape.
 *
 * It reads ONLY case-level answers. The per-merchant answers have already been
 * folded into `AppliedAnswers` by `applyAnswers`, which is the only thing that
 * mints `Confirmed`.
 */
import type { TaxRegion } from "@/config/tax-rates";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { Answer } from "@/lib/live-questions/types";
import type { RecomputeInput } from "./types";

export type RecomputeInputOutcome =
  | { ok: true; input: RecomputeInput }
  /**
   * Turnover has not been declared yet, so there is nothing to compute. A
   * distinct outcome rather than a zero turnover: recompute would refuse the
   * zero anyway, but as `missing_turnover`, which reads as a data fault rather
   * than an unanswered question.
   */
  | { ok: false; missing: "turnover_declared" };

/** The case-level answer of a kind, if the customer has given it. */
function caseAnswer(
  answers: readonly Answer[],
  kind: Answer["kind"],
): Answer | undefined {
  return answers.find((a) => a.kind === kind);
}

export function recomputeInputFromAnswers({
  applied,
  answers,
  taxYear,
  region,
}: {
  applied: AppliedAnswers;
  answers: readonly Answer[];
  taxYear: string;
  region: TaxRegion;
}): RecomputeInputOutcome {
  const turnover = caseAnswer(answers, "turnover_declared");
  if (turnover?.kind !== "turnover_declared") {
    return { ok: false, missing: "turnover_declared" };
  }

  // null, not 0, when unanswered — see RecomputeInput's doc. Zero would assert
  // they worked no months from home rather than withholding the component.
  const months = caseAnswer(answers, "use_of_home_months");
  const monthsWorkedFromHome =
    months?.kind === "use_of_home_months" ? months.monthsWorkedFromHome : null;

  return {
    ok: true,
    input: {
      taxYear,
      region,
      turnoverPence: turnover.turnoverPence,
      cisDeductedPence: turnover.cisDeductedPence,
      applied,
      answers,
      monthsWorkedFromHome,
    },
  };
}
