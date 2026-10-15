import type { AuthorizedFigures } from "@/lib/recompute/authorization-store";
import {
  AMENDMENT_GUIDANCE,
  AMENDMENT_GUIDANCE_URL,
  REVISED_BEFORE_FILING_GUIDANCE,
  type RevisionPdfContext,
  revisionTitle,
} from "@/lib/return-revisions/filing-guidance";
import { parseCalculationBreakdown } from "./calculation-breakdown";
import {
  type CalculationReportBlock,
  calculationReportBlocks,
} from "./calculation-report";
import { expenseCalculationGroups } from "./expense-calculation-groups";
import type { FormCalculationRow } from "./form-calculation-explanation";
import {
  coverSheetTitleFor,
  HANDWRITTEN_BLANKS_NOTICE,
  type PreparedReturn,
  postChecklistFor,
} from "./sa103s-return";

export type PrintModel = Readonly<{
  title: string;
  taxYear: string;
  business: string;
  declarationVersion: string;
  blanksNotice: string | null;
  checklist: readonly string[];
  guidance: string | null;
  guidanceUrl: string | null;
  filed: boolean;
  rows: readonly FormCalculationRow[];
  groups: readonly {
    rowId: string;
    categories: ReturnType<typeof expenseCalculationGroups>;
  }[];
  blocks: readonly CalculationReportBlock[];
  answers: readonly string[];
}>;

/** Project saved evidence into print sections without consulting live documents or rates. */
export function buildPrintModel(
  prepared: PreparedReturn,
  snapshot: AuthorizedFigures,
  revision?: RevisionPdfContext,
): PrintModel {
  const answers = snapshot.answerSummary ?? [];
  const blocks = calculationReportBlocks(prepared, answers, snapshot, revision);
  const breakdown =
    snapshot.calculationBreakdown === undefined
      ? null
      : parseCalculationBreakdown(snapshot.calculationBreakdown);
  if (snapshot.calculationBreakdown !== undefined && !breakdown)
    throw new Error("invalid_calculation_breakdown");
  const rows = breakdown?.rows ?? [];
  return {
    title: revision
      ? revisionTitle(revision)
      : coverSheetTitleFor(prepared.sa100.identifiers),
    taxYear: prepared.sa100.taxYear,
    business: prepared.sa100.businessDescription,
    declarationVersion: prepared.declarationVersion,
    blanksNotice:
      prepared.sa100.identifiers === "handwritten"
        ? HANDWRITTEN_BLANKS_NOTICE
        : null,
    checklist: postChecklistFor(prepared.sa100.identifiers),
    guidance: revision
      ? revision.filingStatus === "filed"
        ? AMENDMENT_GUIDANCE
        : REVISED_BEFORE_FILING_GUIDANCE
      : null,
    guidanceUrl:
      revision?.filingStatus === "filed" ? AMENDMENT_GUIDANCE_URL : null,
    filed: revision?.filingStatus === "filed",
    rows,
    groups: rows.map((row) => ({
      rowId: row.id,
      categories: expenseCalculationGroups(row.expenseDetails ?? []),
    })),
    // Structured rows carry their own body; retain the report's shared introduction only.
    blocks: breakdown
      ? blocks.slice(
          0,
          revision ? (revision.filingStatus === "filed" ? 5 : 4) : 2,
        )
      : blocks,
    answers,
  };
}
