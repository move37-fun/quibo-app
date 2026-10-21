import { asProposal } from "@/lib/expense-categorize/types";
import { filingAnswerSummary } from "@/lib/filing/answer-summary";
import { buildCalculationBreakdown } from "@/lib/filing/calculation-breakdown";
import { applyAnswers } from "@/lib/live-questions/apply";
import type { Answer } from "@/lib/live-questions/types";
import type { AuthorizedFigures } from "@/lib/recompute/authorization-store";
import { recompute } from "@/lib/recompute/recompute";

// Fabricated records only. The same engine supplies the fixture card and its PDF.
export const demoAnswers: readonly Answer[] = [
  {
    questionId: "confirm_batch:phone",
    kind: "confirm_batch",
    accepted: true,
    category: "phone_and_internet",
  },
  {
    questionId: "apportionment:phone",
    kind: "apportionment",
    privateUsePercent: 20,
  },
  {
    questionId: "confirm_group:personal",
    kind: "confirm_group",
    accepted: false,
    category: null,
  },
  {
    questionId: "additional_expenses",
    kind: "additional_expenses",
    items: [
      {
        id: "demo-insurance",
        label: "Public liability insurance",
        group: "professional_fees",
        category: "professional_fees",
        month: "2025-09",
        workPence: 492000,
      },
    ],
  },
];
export const demoProposals = [
  asProposal({
    group: {
      merchantKey: "phone",
      exampleDescription: "DEMO MOBILE BILL",
      totalPence: 10000,
      lines: [
        {
          date: "2025-09-01",
          description: "DEMO MOBILE BILL",
          moneyOutPence: 10000,
        },
      ],
    },
    outcome: {
      kind: "proposed",
      category: "phone_and_internet",
      confidence: "high",
      reason: "Phone bill",
    },
  }),
  asProposal({
    group: {
      merchantKey: "personal",
      exampleDescription: "DEMO PERSONAL SHOPPING",
      totalPence: 2000,
      lines: [
        {
          date: "2025-09-02",
          description: "DEMO PERSONAL SHOPPING",
          moneyOutPence: 2000,
        },
      ],
    },
    outcome: {
      kind: "proposed",
      category: "materials",
      confidence: "low",
      reason: "Customer confirmed personal spending",
    },
  }),
];
export const demoApplied = applyAnswers(demoProposals, demoAnswers);
const outcome = recompute({
  taxYear: "2025/26",
  region: "rest_of_uk",
  turnoverPence: 3000000,
  cisDeductedPence: 600000,
  applied: demoApplied,
  answers: demoAnswers,
});
if (!outcome.ok) throw new Error("Invalid return demo fixture");
export const demoResult = outcome.result;
export const demoSnapshot: AuthorizedFigures = {
  taxYear: "2025/26",
  taxRegion: "rest_of_uk",
  box9: demoResult.boxes.box9,
  box10: demoResult.boxes.box10 ?? 0,
  box20: demoResult.boxes.box20,
  box25: demoResult.boxes.box25,
  box24_1: demoResult.boxes.box24_1,
  box38: demoResult.boxes.box38,
  overpaidPence: demoResult.overpaidPence,
  taxDuePence: demoResult.taxDuePence,
  calculationBreakdown: buildCalculationBreakdown(
    demoResult,
    "rest_of_uk",
    "2025/26",
    demoAnswers,
    demoApplied,
  ),
  answerSummary: filingAnswerSummary(demoAnswers),
};

/** Fabricated loss case for reviewing the online filing handover locally. */
export const demoLossSnapshot: AuthorizedFigures = {
  taxYear: "2025/26",
  taxRegion: "rest_of_uk",
  box9: 3_312,
  box10: 0,
  box20: 21_242,
  box25: null,
  box24_1: null,
  box38: 663,
  overpaidPence: 66_300,
  taxDuePence: 0,
};

// A second real recomputation keeps the demo's explanation and PDF consistent.
export const demoRevisedAnswers: readonly Answer[] = demoAnswers.map(
  (answer) =>
    answer.kind === "apportionment"
      ? { ...answer, privateUsePercent: 0 }
      : answer,
);
const revisedApplied = applyAnswers(demoProposals, demoRevisedAnswers);
const revisedOutcome = recompute({
  taxYear: "2025/26",
  region: "rest_of_uk",
  turnoverPence: 3000000,
  cisDeductedPence: 600000,
  applied: revisedApplied,
  answers: demoRevisedAnswers,
});
if (!revisedOutcome.ok) throw new Error("Invalid revised demo fixture");
export const demoRevisedSnapshot: AuthorizedFigures = {
  ...demoSnapshot,
  box20: revisedOutcome.result.boxes.box20,
  overpaidPence: revisedOutcome.result.overpaidPence,
  taxDuePence: revisedOutcome.result.taxDuePence,
  answerSummary: filingAnswerSummary(demoRevisedAnswers),
  calculationBreakdown: buildCalculationBreakdown(
    revisedOutcome.result,
    "rest_of_uk",
    "2025/26",
    demoRevisedAnswers,
    revisedApplied,
  ),
};
export const demoRevisionDigest = "a".repeat(64);
