// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildLeadActivity } from "@/lib/admin/lead-activity";
import type { SubmissionEntry } from "@/lib/question-submissions/store";
import "../../test/dom-stubs";
import { LeadActivity } from "./LeadActivity";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const decision: SubmissionEntry = {
  type: "disposition",
  lineKey: "same",
  batchId: "b1",
  merchantKey: "screwfix",
  category: "tools_and_equipment",
  workUsePercent: 80,
  exclusionReason: null,
  decidedBy: "line",
  ruleVersion: "3.3",
};
const entries: SubmissionEntry[] = [
  {
    type: "capture",
    questionId: "capture.monthly_pay_net_cis",
    value: 2800,
    prompt: "Monthly pay",
    questionVersion: "1",
    unit: "GBP_per_month_net_of_CIS",
  },
  { type: "clear", target: "answer", questionId: "phone", reason: "Replaced" },
  {
    type: "answer",
    questionId: "turnover",
    prompt: "Turnover",
    answer: {
      kind: "turnover_declared",
      turnoverPence: 1000000,
      cisDeductedPence: 100000,
    },
    scopeDigest: null,
    scopeLineCount: null,
    ruleVersion: null,
  },
  decision,
  decision,
  { type: "vehicle", vehicleId: "v1", label: "Transit", kind: "van" },
  {
    type: "method_lock",
    vehicleId: "v1",
    method: "mileage",
    firstTaxYear: "2025-26",
    chosenAt: "2026-10-01T10:00:00Z",
  },
];

describe("LeadActivity", () => {
  it("consolidates notes, outcomes, filing choices and expandable submission details in chronological order", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const items = buildLeadActivity("lead-1", {
      customerName: "Riley Smith",
      notes: [
        {
          id: "n1",
          body: "Called the lead\nAwaiting statements",
          authorName: "Alex",
          createdAt: "2026-10-01T12:00:00Z",
        },
      ],
      auditTrail: [
        {
          id: "a1",
          action: "message_sent",
          outcome: "failed",
          actorName: "Sam",
          createdAt: "2026-10-01T11:00:00Z",
          metadata: { channel: "sms" },
        },
      ],
      events: [
        {
          id: "e1",
          type: "filing_route_chosen",
          created_at: "2026-10-01T10:30:00Z",
          payload: { route: "post" },
        },
      ],
      submissions: [
        {
          id: "s1",
          source: "questions",
          profileId: "p1",
          submittedAt: "2026-10-01T10:00:00Z",
          entries,
        },
        {
          id: "s0",
          source: "capture",
          profileId: null,
          submittedAt: "2026-09-30T10:00:00Z",
          entries: [],
        },
      ],
    });
    render(<LeadActivity items={items} />);
    const timeline = screen.getByRole("list", { name: "Activity" });
    expect(timeline.tagName).toBe("OL");
    expect(screen.queryByRole("table")).toBeNull();
    const rows = within(timeline).getAllByRole("listitem");
    expect(rows).toHaveLength(5);
    expect(rows.map((row) => row.querySelector("time")?.dateTime)).toEqual(
      items.map((item) => item.createdAt),
    );
    expect(
      screen.getByText("Called the lead Awaiting statements"),
    ).toBeTruthy();
    expect(screen.getByText("Alex")).toBeTruthy();
    expect(rows[0].querySelector("blockquote")?.textContent).toBe(
      "Called the lead\nAwaiting statements",
    );
    expect(
      rows[0].querySelector('[data-slot="avatar-fallback"]')?.textContent,
    ).toBe("A");
    expect(
      rows[1].querySelector('[data-slot="avatar-fallback"]')?.textContent,
    ).toBe("S");
    expect(screen.getByText("Sam")).toBeTruthy();
    expect(screen.getByText("Failed")).toBeTruthy();
    expect(screen.getByText("Action could not be completed.")).toBeTruthy();
    expect(screen.getByText("Chose paper post")).toBeTruthy();
    const details = rows[3].querySelector("details");
    if (!details) throw new Error("Missing submission disclosure");
    expect(details.open).toBe(false);
    fireEvent.click(within(details).getByText("View 7 recorded items"));
    expect(details.open).toBe(true);
    expect(screen.getByText("Source: questions")).toBeTruthy();
    expect(screen.getAllByText("Riley Smith")).toHaveLength(3);
    expect(screen.getByText("Signed-in customer")).toBeTruthy();
    expect(screen.getByText("Customer · Via calculator")).toBeTruthy();
    expect(screen.queryByText("Upload link or capture")).toBeNull();
    expect(screen.getByText("£2,800.00 per month, net of CIS")).toBeTruthy();
    expect(screen.getByText("Answer cleared: Replaced")).toBeTruthy();
    expect(
      screen.getByText("Paid £10,000.00, CIS deducted £1,000.00"),
    ).toBeTruthy();
    expect(screen.getAllByText("Payment decision · screwfix")).toHaveLength(2);
    expect(
      screen.getAllByText(
        "tools_and_equipment · 80% work use · individual payment",
      ),
    ).toHaveLength(2);
    expect(screen.getByText("Transit · van")).toBeTruthy();
    expect(screen.getByText("mileage · first used in 2025-26")).toBeTruthy();
    expect(rows[3].id).toBe("submission-s1");
    expect(
      screen.queryByRole("link", { name: "Submitted answers" }),
    ).toBeNull();
    expect(error.mock.calls.flat().join(" ")).not.toMatch(
      /same key|unique key/i,
    );
  });
  it("shows an empty state and handles missing timestamps", () => {
    const { rerender } = render(<LeadActivity items={[]} />);
    expect(screen.getByText("No activity has been recorded yet.")).toBeTruthy();
    rerender(
      <LeadActivity
        items={[
          {
            id: "n1",
            kind: "note",
            title: "Lead update",
            actor: "Staff member",
            actorType: "staff",
            createdAt: null,
            detail: "Called",
          },
        ]}
      />,
    );
    expect(screen.getByText("Not recorded")).toBeTruthy();
  });
  it("finds collapsed answer values, opens matching details, reports counts and clears a no-match search", async () => {
    const items = buildLeadActivity("lead-1", {
      customerName: "Riley Smith",
      notes: [
        { id: "n1", body: "Called", createdAt: null, authorName: "Alex" },
      ],
      auditTrail: [],
      events: [],
      submissions: [
        {
          id: "s1",
          source: "questions",
          profileId: null,
          submittedAt: "2026-10-02T09:00:00Z",
          entries,
        },
      ],
    });
    render(<LeadActivity items={items} />);
    const search = screen.getByRole("searchbox", { name: "Search activity" });
    expect(screen.getByRole("status").textContent).toBe(
      "Showing 2 of 2 activities",
    );
    expect(
      screen.getByText("View 7 recorded items").closest("details")?.open,
    ).toBe(false);
    fireEvent.change(search, { target: { value: "TRANSIT riley" } });
    expect(screen.getByRole("status").textContent).toBe(
      "Showing 1 of 2 activities",
    );
    expect(screen.queryByText("Alex")).toBeNull();
    await waitFor(() =>
      expect(
        screen.getByText("View 7 recorded items").closest("details")?.open,
      ).toBe(true),
    );
    fireEvent.change(search, { target: { value: "nothing-matches" } });
    expect(
      screen.getByText("No activity matches your search and filters."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByRole("status").textContent).toBe(
      "Showing 2 of 2 activities",
    );
    expect(search.getAttribute("value")).toBe("");
  });

  it("uses shadcn calendar popovers, validates reversed date ranges and resets dates", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-07T12:00:00Z"));
    const items = buildLeadActivity("lead-1", {
      notes: [
        {
          id: "n1",
          body: "Called",
          createdAt: "2026-10-02T09:00:00Z",
          authorName: "Alex",
        },
      ],
      auditTrail: [],
      events: [],
      submissions: [],
    });
    render(<LeadActivity items={items} />);
    fireEvent.click(screen.getByRole("button", { name: "From date" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Saturday, 3 October 2026" }),
    );
    expect(
      screen.getByRole("button", { name: "From date" }).textContent,
    ).toContain("3 Oct 2026");
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Thursday, 1 October 2026" }),
      ).toBeNull(),
    );
    fireEvent.click(screen.getByRole("button", { name: "To date" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Thursday, 1 October 2026" }),
    );
    expect(screen.getByRole("alert").textContent).toContain(
      "Start date must be on or before end date.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.getByRole("button", { name: "From date" }).textContent,
    ).toContain("Pick a date");
    expect(
      screen.getByRole("button", { name: "To date" }).textContent,
    ).toContain("Pick a date");
    expect(screen.getByText("Alex")).toBeTruthy();
  });
});
