import { describe, expect, it } from "vitest";
import type { Question } from "@/lib/live-questions/types";
import { buildExpenseForm } from "./build";
import { reviewProgress } from "./review-progress";

describe("reviewProgress", () => {
  it("leaves CIS-owned questions to their confirmation gate instead of inventing a cost action", () => {
    const form = buildExpenseForm({
      proposals: [],
      answers: [
        { questionId: "vehicle_roster", kind: "vehicle_roster", vehicles: [] },
      ],
      taxYear: "2025/26",
    });
    const cis: Question = {
      id: "turnover_declared",
      kind: "turnover_declared",
    };
    const progress = reviewProgress(form, [cis], [], [cis]);
    expect(progress.hasRequiredActions).toBe(false);
    expect(progress.costQuestionCount).toBe(0);
  });
});
