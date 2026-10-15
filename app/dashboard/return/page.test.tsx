// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  cases: [{ leadId: "mine", taxYear: "2025/26", taxRegion: "rest_of_uk" }] as {
    leadId: string;
    taxYear: string;
    taxRegion: string;
  }[],
  authorization: null as unknown,
  figureKind: "ready" as "ready" | "outstanding" | "refused",
}));
const loadFigure = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));
vi.mock("@/config/customer-dashboard", () => ({
  CUSTOMER_DASHBOARD_ENABLED: true,
}));
vi.mock("@/config/expense-categories", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/config/expense-categories")>()),
  EXPENSE_TAXONOMY_SIGNED_OFF: true,
}));
vi.mock("@/config/paper-post", () => ({ PAPER_POST_FLOW_ENABLED: true }));
vi.mock("@/lib/auth/customer-session", () => ({
  requireCustomerSession: async () => ({
    id: "profile-1",
    email: "mine@example.com",
  }),
}));
vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: async () => state.cases,
}));
vi.mock("@/lib/recompute/load-case-figure", () => ({
  loadCaseFigure: loadFigure,
}));
vi.mock("@/lib/case-status/store", () => ({
  loadCaseArtefacts: async () => ({
    cisDocumentsReceived: true,
    statementBatchCount: 1,
    proposalCount: 1,
    answerCount: 6,
    declarationCount: 0,
  }),
}));
vi.mock("@/lib/filing/form-calculation-explanation", () => ({
  formCalculationExplanation: () => [],
}));
vi.mock("@/lib/events/station-visit", () => ({ recordStationVisit: vi.fn() }));
vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({ nameFor: async () => "Jane Smith" }),
}));
vi.mock("@/lib/recompute/authorization-store", () => ({
  getAuthorizationStore: () => ({
    latestForLead: async () => state.authorization,
  }),
}));
vi.mock("@/lib/billing/return-entitlement", () => ({
  returnEntitlement: async () => ({ kind: "ready" }),
}));
vi.mock("@/lib/billing/cohort", () => ({
  resolveCohortForLead: async () => "paid",
}));
vi.mock("@/config/billing", () => ({
  QUIBO_FEE_AMOUNT: 9900,
  isBillingEligible: () => true,
}));
vi.mock("@/lib/billing/fee-to-show", () => ({ feeToShowPence: () => null }));
vi.mock("@/lib/billing/store", () => ({
  getPaymentStore: () => ({
    pendingPaymentForLead: async () => null,
    latestMandateForLead: async () => null,
  }),
}));
vi.mock("@/components/upload/ReturnCloseBody", () => ({
  ReturnCloseBody: ({
    ownership,
    reviewHref,
    refundPence,
  }: {
    ownership: { kind: string; leadId: string };
    reviewHref: string;
    refundPence?: number;
  }) => (
    <div>
      Form for {ownership.kind}:{ownership.leadId}; back to {reviewHref}
      {refundPence !== undefined && <span>saved refund {refundPence}</span>}
    </div>
  ),
}));

import ReturnPage from "./page";

beforeEach(() => {
  state.cases = [
    { leadId: "mine", taxYear: "2025/26", taxRegion: "rest_of_uk" },
  ];
  state.figureKind = "ready";
  state.authorization = null;
  loadFigure.mockReset().mockImplementation(async () => ({
    kind: "figure",
    taxYear: "2025/26",
    ledgerRows: [],
    scopedAnswers: [],
    figure: {
      kind: state.figureKind,
      region: "rest_of_uk",
      result: {
        boxes: {
          box9: 30000,
          box10: null,
          box20: 5000,
          box38: 6000,
          box25: null,
          box24_1: null,
        },
      },
      applied: { confirmed: [], excluded: [], outstanding: [] },
      flags: [],
    },
  }));
});
afterEach(cleanup);

describe("dashboard Form step", () => {
  it("offers the same Form close before authorisation for an owned, ready case", async () => {
    render(
      await ReturnPage({ searchParams: Promise.resolve({ case: "mine" }) }),
    );
    expect(loadFigure).toHaveBeenCalledWith({
      kind: "profile",
      leadId: "mine",
      profileId: "profile-1",
      taxYear: "2025/26",
      taxRegion: "rest_of_uk",
    });
    expect(
      screen.getByText(
        "Form for session:mine; back to /dashboard/questions?case=mine",
      ),
    ).toBeTruthy();
  });

  it("rejects another customer's case before loading its figures", async () => {
    await expect(
      ReturnPage({ searchParams: Promise.resolve({ case: "theirs" }) }),
    ).rejects.toThrow("NEXT_REDIRECT:/dashboard");
    expect(loadFigure).not.toHaveBeenCalled();
  });

  it("sends an unfinished case back to Questions before payment", async () => {
    state.figureKind = "outstanding";
    await expect(
      ReturnPage({ searchParams: Promise.resolve({ case: "mine" }) }),
    ).rejects.toThrow("NEXT_REDIRECT:/dashboard/questions?case=mine");
  });
});

it.each(["outstanding", "processing", "changed-ready"])(
  "serves the purchased snapshot when the live case is %s",
  async () => {
    state.authorization = {
      taxYear: "2025/26",
      taxRegion: "rest_of_uk",
      box9: 30000,
      box10: 0,
      box20: 5000,
      box38: 6000,
      box25: null,
      box24_1: null,
      overpaidPence: 450000,
      taxDuePence: 150000,
    };
    loadFigure.mockResolvedValue({ kind: "awaiting_processing" });
    render(
      await ReturnPage({ searchParams: Promise.resolve({ case: "mine" }) }),
    );
    expect(screen.getByText("saved refund 450000")).toBeTruthy();
    expect(loadFigure).not.toHaveBeenCalled();
  },
);

const amendmentPage = vi.hoisted(() => ({
  enabled: false,
  render: vi.fn(async () => null),
}));
vi.mock("@/config/return-revisions", () => ({
  get RETURN_REVISIONS_ENABLED() {
    return amendmentPage.enabled;
  },
}));
vi.mock("@/lib/return-revisions/ownership", () => ({
  resolveRevisionOwnership: async (proof: unknown) => ({
    leadId: "lead",
    proof,
  }),
}));
vi.mock("@/components/return-revisions/PaidRevisionBody", () => ({
  paidRevisionBody: amendmentPage.render,
}));
afterEach(() => {
  amendmentPage.enabled = false;
  amendmentPage.render.mockClear();
});
it("passes the owned revision selector to the shared paid Form", async () => {
  amendmentPage.enabled = true;
  state.authorization = {
    taxYear: "2025/26",
    taxRegion: "rest_of_uk",
    box9: 30000,
    box10: 0,
    box20: 5000,
    box38: 6000,
    box25: null,
    box24_1: null,
  };
  await ReturnPage({
    searchParams: Promise.resolve({ case: "mine", revision: "draft-a" }),
  });
  expect(amendmentPage.render).toHaveBeenCalledWith(
    expect.objectContaining({
      proof: expect.objectContaining({ kind: "session" }),
    }),
    expect.any(String),
    expect.any(String),
    "draft-a",
  );
});

vi.mock("@/lib/live-questions/promote", () => ({
  promoteLeadArtefacts: async () => true,
}));
