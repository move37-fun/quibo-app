import { filingAnswerSummary } from "@/lib/filing/answer-summary";
import { buildCalculationBreakdown } from "@/lib/filing/calculation-breakdown";
import type { AuthorizedFigures } from "@/lib/recompute/authorization-store";
import type { LoadedCaseFigure } from "@/lib/recompute/load-case-figure";

/** The exact pre-authorisation snapshot used by preflight and draft restoration. */
export function snapshotFromCaseFigure(
  load: LoadedCaseFigure,
): AuthorizedFigures | null {
  if (load.kind !== "figure" || load.figure.kind !== "ready") return null;
  const { figure } = load;
  const boxes = figure.result.boxes;
  return {
    taxYear: load.taxYear,
    taxRegion: figure.region,
    box9: boxes.box9,
    box10: boxes.box10 ?? 0,
    box20: boxes.box20,
    box38: boxes.box38,
    box25: boxes.box25,
    box24_1: boxes.box24_1,
    taxDuePence: figure.result.taxDuePence,
    overpaidPence: figure.result.overpaidPence,
    answerSummary: filingAnswerSummary(load.scopedAnswers),
    calculationBreakdown: buildCalculationBreakdown(
      figure.result,
      figure.region,
      load.taxYear,
      load.scopedAnswers,
      figure.applied,
    ),
  };
}
