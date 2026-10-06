// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "../../test/dom-stubs";
import type { QuestionSubmission } from "@/lib/question-submissions/store";
import { LeadAnswers } from "./LeadAnswers";

afterEach(cleanup);

const submission = (
  seq: number,
  entries: QuestionSubmission["entries"],
): QuestionSubmission => ({
  id: `submission-${seq}`,
  seq,
  leadId: "lead-1",
  profileId: null,
  taxYear: "2025/26",
  source: seq === 1 ? "capture" : "questions",
  submittedAt: `2026-10-0${seq}T10:00:00.000Z`,
  entries,
});

describe("LeadAnswers", () => {
  it("shows current values and keeps timestamped corrections", () => {
    render(
      <LeadAnswers
        submissions={[
          submission(1, [
            {
              type: "capture",
              questionId: "capture.monthly_pay_net_cis",
              value: 3000,
              unit: "GBP_per_month_net_of_CIS",
              prompt: "What's your average monthly pay?",
              questionVersion: "1",
            },
            {
              type: "capture",
              questionId: "capture.materials",
              value: 5000,
              unit: "GBP_per_year",
              prompt: "Materials shown on your CIS statements",
              questionVersion: "1",
            },
          ]),
          submission(2, [
            {
              type: "capture",
              questionId: "capture.monthly_pay_net_cis",
              value: 3200,
              unit: "GBP_per_month_net_of_CIS",
              prompt: "What's your average monthly pay?",
              questionVersion: "1",
            },
          ]),
        ]}
      />,
    );
    expect(screen.getAllByText(/£3,200.00/)).toHaveLength(2);
    expect(screen.getByText(/£3,000.00/)).toBeTruthy();
    expect(screen.getAllByText(/£5,000.00 per year/)).toHaveLength(2);
    expect(screen.getByText("Submission history")).toBeTruthy();
  });

  it("shows a decision and a vehicle from the same history", () => {
    render(
      <LeadAnswers
        submissions={[
          submission(1, [
            {
              type: "vehicle",
              vehicleId: "v-1",
              label: "White van",
              kind: "van",
            },
          ]),
          submission(2, [
            {
              type: "disposition",
              lineKey: "line-1",
              batchId: "batch-1",
              merchantKey: "Screwfix",
              category: null,
              workUsePercent: 0,
              exclusionReason: "declined",
              decidedBy: "line",
              ruleVersion: "3.3",
            },
          ]),
        ]}
      />,
    );
    expect(screen.getAllByText(/White van/)).toHaveLength(2);
    expect(screen.getAllByText(/Not for the business/)).toHaveLength(2);
  });
});
