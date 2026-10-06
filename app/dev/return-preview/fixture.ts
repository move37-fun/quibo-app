import { applyAnswers } from "@/lib/live-questions/apply";
import type { Answer } from "@/lib/live-questions/types";
import type { AuthorizedFigures } from "@/lib/recompute/authorization-store";
import { recompute } from "@/lib/recompute/recompute";

// Fabricated records only. The same engine supplies the fixture card and its PDF.
export const demoAnswers: readonly Answer[] = [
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
        workPence: 500000,
      },
    ],
  },
];
export const demoApplied = applyAnswers([], demoAnswers);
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
};
