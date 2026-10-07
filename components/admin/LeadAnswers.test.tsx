// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdminLeadAnswersData } from "@/lib/admin/lead-answers-data";
import { captureAnswersFor } from "@/lib/leads/capture-answers";
import type { QuestionSubmission } from "@/lib/question-submissions/store";
import { LeadAnswers } from "./LeadAnswers";

const CURRENT: AdminLeadAnswersData = {
  answerStatus: "ready",
  proposalStatus: "ready",
  expense: {
    status: "ready",
    groups: [
      {
        id: "tools_and_equipment",
        title: "Tools & equipment",
        merchants: [
          {
            id: "screwfix",
            name: "SCREWFIX LTD",
            totalPence: 3_800,
            decision: "included",
            transactions: [
              {
                id: "screwfix:line-1",
                date: "2025-04-21",
                description: "SCREWFIX LTD PURCHASE",
                amountPence: 3_800,
                category: "tools_and_equipment",
                workUsePercent: 80,
                decision: "included",
              },
            ],
          },
        ],
      },
      {
        id: "materials",
        title: "Materials",
        merchants: [],
      },
    ],
    excludedGroups: [],
  },
  taxAnswers: [
    {
      questionId: "turnover_declared",
      kind: "turnover_declared",
      turnoverPence: 1_000_000,
      cisDeductedPence: 100_000,
    },
  ],
  vehicleAnswers: [
    {
      questionId: "vehicle_roster",
      kind: "vehicle_roster",
      vehicles: [{ id: "vehicle-1", label: "Transit", kind: "van" }],
    },
  ],
  otherExpenseAnswers: [],
};

function submission(
  id: string,
  submittedAt: string,
  entries: QuestionSubmission["entries"],
): QuestionSubmission {
  return {
    id,
    seq: Number(id.replace(/\D/g, "")) || 1,
    leadId: "lead-1",
    profileId: null,
    taxYear: "2025-26",
    source: "questions",
    submittedAt,
    entries,
  };
}

const EMPTY: readonly QuestionSubmission[] = [];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("LeadAnswers", () => {
  it("renders captured pounds at their original scale in current answers and history", () => {
    const submissions = [
      submission("submission-1", "2026-10-07T12:00:00.000Z", [
        ...captureAnswersFor({
          monthlyPay: 2800,
          expenses: 1234.56,
          assetPurchases: 0,
        }),
        {
          type: "capture",
          questionId: "capture.amount",
          value: 19.99,
          prompt: "Amount",
          questionVersion: "1",
          unit: "GBP",
        },
      ]),
    ];
    render(<LeadAnswers data={CURRENT} submissions={submissions} />);

    for (const expected of [
      "£2,800.00 per month, net of CIS",
      "£1,234.56 per year",
      "£0.00 per year",
      "£19.99",
    ]) {
      expect(screen.getAllByText(expected)).toHaveLength(2);
    }
    expect(screen.queryByText("£28.00 per month, net of CIS")).toBeNull();
    // Statement transactions already store pence and retain their own scale.
    expect(screen.getAllByText("£38.00").length).toBeGreaterThan(0);
  });

  it("renders the supplied category order and expands a merchant into effective transaction details", () => {
    render(<LeadAnswers data={CURRENT} submissions={EMPTY} />);

    const headings = screen.getAllByRole("heading", { level: 3 });
    expect(headings.map((heading) => heading.textContent)).toContain(
      "Tools & equipment",
    );
    expect(headings.map((heading) => heading.textContent)).toContain(
      "Materials",
    );
    expect(
      headings.findIndex(
        (heading) => heading.textContent === "Tools & equipment",
      ),
    ).toBeLessThan(
      headings.findIndex((heading) => heading.textContent === "Materials"),
    );

    const merchantDisclosure = screen
      .getByText("SCREWFIX LTD")
      .closest("details");
    if (!merchantDisclosure)
      throw new Error("Merchant disclosure was not rendered");
    expect(merchantDisclosure?.hasAttribute("open")).toBe(false);
    fireEvent.click(within(merchantDisclosure).getByText("SCREWFIX LTD"));
    expect(merchantDisclosure?.hasAttribute("open")).toBe(true);
    expect(screen.getByText("2025-04-21")).toBeTruthy();
    expect(screen.getByText("SCREWFIX LTD PURCHASE")).toBeTruthy();
    expect(
      screen.getByText("Tools & equipment", { selector: "td" }),
    ).toBeTruthy();
    expect(screen.getByText("80% work use")).toBeTruthy();
    expect(screen.getAllByText("Included").length).toBeGreaterThan(0);
  });

  it.each([
    ["none", "No statement has been submitted"],
    ["awaiting_processing", "Statements are still being processed"],
    ["unavailable", "Transaction review is unavailable"],
  ] as const)("explains the %s statement state", (status, message) => {
    const data: AdminLeadAnswersData = {
      ...CURRENT,
      proposalStatus: status,
      expense: { status },
    };
    render(<LeadAnswers data={data} submissions={EMPTY} />);

    expect(screen.getByText(new RegExp(message, "i"))).toBeTruthy();
  });

  it("separates tax and vehicle answers and explains a ready but empty review", () => {
    const data: AdminLeadAnswersData = {
      ...CURRENT,
      expense: { status: "ready", groups: [], excludedGroups: [] },
    };
    render(<LeadAnswers data={data} submissions={EMPTY} />);

    expect(screen.getByRole("heading", { name: "Tax answers" })).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Vehicle answers" }),
    ).toBeTruthy();
    expect(
      screen.getByText("Paid £10,000.00, CIS deducted £1,000.00"),
    ).toBeTruthy();
    expect(screen.getByText("Transit")).toBeTruthy();
    expect(
      screen.getByText(
        "No transactions were found in the processed statements.",
      ),
    ).toBeTruthy();
  });

  it("keeps history newest first and renders duplicate line entries without duplicate-key warnings", () => {
    const duplicateDisposition = {
      type: "disposition" as const,
      lineKey: "line:same",
      batchId: "batch-1",
      merchantKey: "screwfix",
      category: "tools_and_equipment",
      workUsePercent: 100,
      exclusionReason: null,
      decidedBy: "line" as const,
      ruleVersion: "3.3",
    };
    const submissions = [
      submission("submission-1", "2025-04-01T12:00:00.000Z", [
        {
          type: "capture",
          questionId: "email",
          value: "old@example.com",
          prompt: "Email",
          questionVersion: null,
        },
      ]),
      submission("submission-2", "2025-04-02T12:00:00.000Z", [
        duplicateDisposition,
        duplicateDisposition,
      ]),
    ];
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { container } = render(
      <LeadAnswers data={CURRENT} submissions={submissions} />,
    );

    const history = screen
      .getByRole("heading", { name: "Submission history" })
      .closest('[data-slot="card"]');
    const entries = within(history as HTMLElement).getAllByRole("listitem");
    expect(entries).toHaveLength(2);
    expect(entries[0].querySelector("time")?.getAttribute("dateTime")).toBe(
      "2025-04-02T12:00:00.000Z",
    );
    expect(within(entries[0]).getAllByText(/Payment decision/)).toHaveLength(2);
    expect(container.textContent).toContain("upload link or capture");
    expect(error.mock.calls.flat().join(" ")).not.toMatch(
      /same key|unique key/i,
    );
  });

  it("keeps readable history when current answer data is unavailable", () => {
    const submissions = [
      submission("submission-1", "2025-04-01T12:00:00.000Z", [
        {
          type: "capture",
          questionId: "email",
          value: "lead@example.com",
          prompt: "Email",
          questionVersion: null,
        },
      ]),
    ];
    const data: AdminLeadAnswersData = {
      ...CURRENT,
      answerStatus: "unavailable",
      expense: { status: "unavailable" },
      taxAnswers: [],
      vehicleAnswers: [],
      otherExpenseAnswers: [],
    };
    render(<LeadAnswers data={data} submissions={submissions} />);

    expect(
      screen.getByText(/Current answers could not be loaded/i),
    ).toBeTruthy();
    expect(screen.getAllByText("lead@example.com")).toHaveLength(2);
    expect(
      screen.getByRole("heading", { name: "Submission history" }),
    ).toBeTruthy();
  });
});
