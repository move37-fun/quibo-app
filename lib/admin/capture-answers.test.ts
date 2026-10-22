import { describe, expect, it } from "vitest";
import type {
  QuestionSubmission,
  SubmissionEntry,
} from "@/lib/question-submissions/store";
import { displayTradeFor } from "./capture-answers";

const trade = (value: string): SubmissionEntry => ({
  type: "capture",
  questionId: "capture.selfDescribedTrade",
  value,
  prompt: null,
  questionVersion: null,
});
const submission = (
  entries: SubmissionEntry[],
  seq = 1,
): QuestionSubmission => ({
  id: String(seq),
  seq,
  leadId: "lead-1",
  profileId: null,
  taxYear: "2025/26",
  source: "capture",
  submittedAt: "2026-10-20T10:00:00Z",
  entries,
});

describe("displayTradeFor", () => {
  it("uses the customer's Other text instead of the calculator category", () => {
    expect(displayTradeFor([submission([trade("Stone mason")])], "other")).toBe(
      "Stone mason",
    );
  });
  it("uses a listed trade's saved label too", () => {
    expect(displayTradeFor([submission([trade("Plumber")])], "other")).toBe(
      "Plumber",
    );
  });
  it("uses the latest answer and respects a later clear", () => {
    const history = [
      submission([trade("Plumber")]),
      submission([trade("Stone mason")], 2),
    ];
    expect(displayTradeFor(history, "other")).toBe("Stone mason");
    expect(
      displayTradeFor(
        [
          ...history,
          submission(
            [
              {
                type: "clear",
                target: "capture",
                questionId: "capture.selfDescribedTrade",
              },
            ],
            3,
          ),
        ],
        "other",
      ),
    ).toBe("Other");
  });
  it("falls back for historical, blank or unavailable trade answers", () => {
    expect(displayTradeFor([], "brickie")).toBe("Bricklayer");
    expect(displayTradeFor([submission([trade("  ")])], "other")).toBe("Other");
    expect(displayTradeFor([], null)).toBeNull();
  });
});
