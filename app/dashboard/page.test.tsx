// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JourneyArtifacts } from "@/lib/journey/stations";

const state = vi.hoisted(() => ({
  enabled: true,
  taxonomy: true,
  signedIn: true,
  paid: false,
  paper: true,
  cases: [
    {
      leadId: "mine",
      maskedName: "J*** S****",
      taxYear: "2025/26",
      capturedAt: "2026-10-01",
    },
  ] as unknown[],
  artifacts: null as JourneyArtifacts | null,
  proposalKind: "ready",
}));
const loadProposals = vi.hoisted(() => vi.fn());
const loadArtifacts = vi.hoisted(() => vi.fn());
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
vi.mock("@/config/paper-post", () => ({
  get PAPER_POST_FLOW_ENABLED() {
    return state.paper;
  },
}));
vi.mock("@/lib/auth/customer-session", () => ({
  requireCustomerSession: async () => {
    if (!state.signedIn) throw new Error("NEXT_REDIRECT:/login");
    return { id: "profile-1", email: "verified@example.com" };
  },
}));
vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: async () => state.cases,
}));
vi.mock("@/lib/live-questions/case-proposals", () => ({
  loadCaseProposals: loadProposals,
}));
vi.mock("@/lib/case-status/store", () => ({
  loadCaseArtefacts: loadArtifacts,
}));
vi.mock("@/lib/billing/store", () => ({
  getPaymentStore: () => ({
    successfulPaymentForLead: async () => (state.paid ? { id: "paid" } : null),
  }),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));

import DashboardPage from "./page";

const open = (selected: string | undefined = "mine") =>
  DashboardPage({ searchParams: Promise.resolve({ case: selected }) });
beforeEach(() => {
  vi.clearAllMocks();
  state.enabled = true;
  state.taxonomy = true;
  state.signedIn = true;
  state.paid = false;
  state.paper = true;
  state.cases = [
    {
      leadId: "mine",
      maskedName: "J*** S****",
      taxYear: "2025/26",
      capturedAt: "2026-10-01",
    },
  ];
  state.artifacts = {
    cisDocumentsReceived: false,
    statementBatchCount: 0,
    proposalCount: 0,
    answerCount: 0,
    declarationCount: 0,
  };
  loadArtifacts.mockImplementation(async () => state.artifacts);
  loadProposals.mockResolvedValue({ kind: "ready" });
});
afterEach(cleanup);
describe("account case resume", () => {
  it.each(["enabled", "taxonomy"] as const)(
    "keeps the entry closed when %s is off",
    async (flag) => {
      state[flag] = false;
      await expect(open()).rejects.toThrow("NEXT_NOT_FOUND");
      expect(loadArtifacts).not.toHaveBeenCalled();
    },
  );
  it("requires sign-in", async () => {
    state.signedIn = false;
    await expect(open()).rejects.toThrow("NEXT_REDIRECT:/login");
  });
  it("keeps the masked case confirmation before opening a case", async () => {
    render(await DashboardPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText("Is this you?")).toBeTruthy();
    expect(loadArtifacts).not.toHaveBeenCalled();
  });
  it("never resumes a foreign case selector", async () => {
    render(await open("foreign"));
    expect(screen.getByText("Is this you?")).toBeTruthy();
    expect(loadArtifacts).not.toHaveBeenCalled();
  });
  it("gives an unmatched email both contact and calculator routes", async () => {
    state.cases = [];
    render(await open());
    expect(
      screen.getByRole("link", { name: /get in touch/i }).getAttribute("href"),
    ).toBe("/contact");
    expect(
      screen.getByRole("link", { name: /check what/i }).getAttribute("href"),
    ).toBe("/#trades");
  });
  it("skips estimate and capture for an existing case with no documents", async () => {
    await expect(open()).rejects.toThrow(
      "NEXT_REDIRECT:/dashboard/documents?case=mine",
    );
  });
  it("resumes unfinished processing on Documents", async () => {
    Object.assign(state.artifacts ?? {}, {
      cisDocumentsReceived: true,
      statementBatchCount: 1,
    });
    await expect(open()).rejects.toThrow(
      "NEXT_REDIRECT:/dashboard/documents?case=mine#ai-review",
    );
  });
  it("resumes completed AI review on Questions", async () => {
    Object.assign(state.artifacts ?? {}, {
      cisDocumentsReceived: true,
      statementBatchCount: 1,
      aiReviewComplete: true,
    });
    await expect(open()).rejects.toThrow(
      "NEXT_REDIRECT:/dashboard/questions?case=mine",
    );
  });
  it("resumes answered cases on Form, whose own gate verifies completeness", async () => {
    Object.assign(state.artifacts ?? {}, {
      cisDocumentsReceived: true,
      statementBatchCount: 1,
      aiReviewComplete: true,
      answerCount: 1,
    });
    await expect(open()).rejects.toThrow(
      "NEXT_REDIRECT:/dashboard/return?case=mine",
    );
  });
  it("does not let old answers bypass new unfinished processing", async () => {
    Object.assign(state.artifacts ?? {}, {
      cisDocumentsReceived: true,
      statementBatchCount: 1,
      aiReviewComplete: true,
      answerCount: 1,
    });
    loadProposals.mockResolvedValue({ kind: "awaiting_processing" });
    await expect(open()).rejects.toThrow(
      "NEXT_REDIRECT:/dashboard/documents?case=mine#ai-review",
    );
  });
  it("keeps paid snapshots accessible before reading mutable state", async () => {
    state.paid = true;
    await expect(open()).rejects.toThrow(
      "NEXT_REDIRECT:/dashboard/return?case=mine",
    );
    expect(loadArtifacts).not.toHaveBeenCalled();
    expect(loadProposals).not.toHaveBeenCalled();
  });
  it("does not invent an empty case when artefacts cannot be read", async () => {
    state.artifacts = null;
    render(await open());
    expect(screen.getByText(/can’t load your case/i)).toBeTruthy();
  });
});
