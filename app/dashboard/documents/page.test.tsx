// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ enabled: true, taxonomy: true }));
const cases = vi.hoisted(() => vi.fn());
const loadDocuments = vi.hoisted(() => vi.fn());
const loadArtifacts = vi.hoisted(() => vi.fn());
const authorization = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());

vi.mock("@/config/customer-dashboard", () => ({
  get CUSTOMER_DASHBOARD_ENABLED() {
    return state.enabled;
  },
}));
vi.mock("@/config/expense-categories", () => ({
  get EXPENSE_TAXONOMY_SIGNED_OFF() {
    return state.taxonomy;
  },
}));
vi.mock("@/lib/auth/customer-session", () => ({
  requireCustomerSession: async () => ({ email: "owned@example.com" }),
}));
vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: (email: string) => cases(email),
}));
vi.mock("@/lib/dashboard/documents", () => ({
  loadCaseDocuments: (leadId: string) => loadDocuments(leadId),
}));
vi.mock("@/lib/case-status/store", () => ({
  loadCaseArtefacts: (leadId: string) => loadArtifacts(leadId),
}));
vi.mock("@/lib/recompute/authorization-store", () => ({
  getAuthorizationStore: () => ({ latestForLead: authorization }),
}));
vi.mock("@/components/dashboard/CaseDocuments", () => ({
  CaseDocuments: ({
    leadId,
    allowRemoval,
  }: {
    leadId: string;
    allowRemoval: boolean;
  }) => (
    <p>
      Documents for {leadId}; removal {allowRemoval ? "enabled" : "disabled"}
    </p>
  ),
}));
vi.mock("@/components/upload/DocumentUploadCard", () => ({
  DocumentUploadCard: ({
    ownership,
    onSubmitted,
  }: {
    ownership: { leadId: string };
    onSubmitted: () => void;
  }) => (
    <div>
      Upload for {ownership.leadId}
      <button type="button" onClick={onSubmitted}>
        Simulate upload
      </button>
    </div>
  ),
}));
vi.mock("@/lib/events/station-visit", () => ({
  recordStationVisit: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
  useRouter: () => ({ refresh }),
}));

import DocumentsPage from "./page";

afterEach(cleanup);
beforeEach(() => {
  state.enabled = true;
  state.taxonomy = true;
  cases.mockReset().mockResolvedValue([{ leadId: "mine" }]);
  loadDocuments
    .mockReset()
    .mockResolvedValue({ statements: [], cis: [], readFailed: false });
  loadArtifacts.mockReset().mockResolvedValue({
    cisDocumentsReceived: false,
    statementBatchCount: 0,
    proposalCount: 0,
    answerCount: 0,
    declarationCount: 0,
  });
  authorization.mockReset().mockResolvedValue(null);
  refresh.mockClear();
});

describe("dashboard Documents step", () => {
  it("shows the signed-in customer's documents and a route to Questions", async () => {
    render(
      await DocumentsPage({ searchParams: Promise.resolve({ case: "mine" }) }),
    );
    expect(cases).toHaveBeenCalledWith("owned@example.com");
    expect(loadDocuments).toHaveBeenCalledWith("mine");
    expect(loadArtifacts).toHaveBeenCalledWith("mine");
    expect(screen.getByRole("region", { name: "Your progress" })).toBeTruthy();
    expect(
      screen.getByText("Documents for mine; removal enabled"),
    ).toBeTruthy();
    expect(screen.getByText("Upload for mine")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Simulate upload" }));
    expect(refresh).toHaveBeenCalledOnce();
    expect(
      screen.getByRole("link", { name: /questions/i }).getAttribute("href"),
    ).toBe("/dashboard/questions?case=mine");
  });

  it("withholds document removal after the return was authorised", async () => {
    authorization.mockResolvedValue({ id: "authorised" });
    render(
      await DocumentsPage({ searchParams: Promise.resolve({ case: "mine" }) }),
    );
    expect(
      screen.getByText("Documents for mine; removal disabled"),
    ).toBeTruthy();
    expect(screen.queryByText("Upload for mine")).toBeNull();
  });

  it("rejects a case that is not in the session's adoptable cases", async () => {
    await expect(
      DocumentsPage({ searchParams: Promise.resolve({ case: "other" }) }),
    ).rejects.toThrow("NEXT_REDIRECT:/dashboard");
    expect(loadDocuments).not.toHaveBeenCalled();
  });

  it("keeps the station dark when the dashboard or taxonomy is disabled", async () => {
    state.enabled = false;
    await expect(
      DocumentsPage({ searchParams: Promise.resolve({ case: "mine" }) }),
    ).rejects.toThrow("NEXT_NOT_FOUND");
    state.enabled = true;
    state.taxonomy = false;
    await expect(
      DocumentsPage({ searchParams: Promise.resolve({ case: "mine" }) }),
    ).rejects.toThrow("NEXT_NOT_FOUND");
  });
});

const paymentState = vi.hoisted(() => ({ paid: false }));
vi.mock("@/lib/billing/store", () => ({
  getPaymentStore: () => ({
    successfulPaymentForLead: async () =>
      paymentState.paid ? { id: "paid" } : null,
  }),
}));
afterEach(() => {
  paymentState.paid = false;
});
it("redirects paid Documents to the completed form before showing uploads", async () => {
  paymentState.paid = true;
  await expect(
    DocumentsPage({ searchParams: Promise.resolve({ case: "mine" }) }),
  ).rejects.toThrow("NEXT_REDIRECT:/dashboard/return?case=mine");
});
