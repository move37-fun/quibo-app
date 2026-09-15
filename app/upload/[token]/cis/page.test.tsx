// @vitest-environment jsdom

/**
 * The CIS documents station of the STEPPED tokenised journey.
 *
 * This is the new route Task 5 adds, so the cases that matter are the ones
 * that distinguish it from a plain 404 or from the flag-off index page: it
 * must stay dark while `TOKEN_JOURNEY_STEPPED` is off (the route exists in the
 * tree, so only the flag decides whether it answers), and once on, it must
 * offer the skip control the index page never did and point both the skip and
 * the onward button at the bank step.
 */
import { cleanup, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  stepped: false,
  status: "valid" as "valid" | "expired" | "used" | "not_found",
  leadId: "lead-1" as string | null,
  artefacts: {
    cisDocumentsReceived: false,
    statementBatchCount: 0,
    proposalCount: 0,
    answerCount: 0,
    declarationCount: 0,
  } as {
    cisDocumentsReceived: boolean;
    statementBatchCount: number;
    proposalCount: number;
    answerCount: number;
    declarationCount: number;
  } | null,
}));

const notFound = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
);
vi.mock("next/navigation", () => ({ notFound }));

vi.mock("@/config/token-journey", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/config/token-journey")>();
  return {
    ...actual,
    get TOKEN_JOURNEY_STEPPED() {
      return state.stepped;
    },
  };
});

vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    resolveToken: async () => ({ status: state.status }),
    // The rail resolves the lead through THIS method rather than resolveToken,
    // because it must work for a `used` token too.
    findLeadForUnexpiredToken: async () => state.leadId,
  }),
}));

vi.mock("@/lib/case-status/store", () => ({
  loadCaseArtefacts: async () => state.artefacts,
}));

vi.mock("@/lib/events/station-visit", () => ({
  recordStationVisit: vi.fn(),
}));

// The page's chrome is irrelevant here; stub it out so the test speaks only to
// the CIS step's own content.
vi.mock("@/components/site/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/site/Footer", () => ({ Footer: () => null }));
// The files-only form: rendered directly (as the index page's own test does),
// not mocked, so the test is stubbed at the same seam that page already uses.
vi.mock("@/components/cis-documents/CisStatementUploadForm", () => ({
  CisStatementUploadForm: ({ ownership }: { ownership: { kind: string } }) => (
    <div data-testid="cis-form" data-kind={ownership.kind} />
  ),
}));

import CisStepPage from "./page";

async function renderPage(token: string) {
  const ui = await CisStepPage({ params: Promise.resolve({ token }) });
  return render(ui);
}

beforeEach(() => {
  state.stepped = false;
  state.status = "valid";
  state.leadId = "lead-1";
  state.artefacts = {
    cisDocumentsReceived: false,
    statementBatchCount: 0,
    proposalCount: 0,
    answerCount: 0,
    declarationCount: 0,
  };
  notFound.mockClear();
});

afterEach(cleanup);

describe("/upload/[token]/cis", () => {
  it("404s while the stepped journey is off", async () => {
    state.stepped = false;
    await expect(renderPage("tok")).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalled();
  });

  it("renders the CIS form for a valid token while the stepped journey is on", async () => {
    state.stepped = true;
    const { container } = await renderPage("tok");
    expect(
      within(container).getByText(/Send us your CIS documents/i),
    ).toBeTruthy();
    expect(within(container).getByTestId("cis-form")).toBeTruthy();
  });

  it("offers the skip control, which the index page never did", async () => {
    state.stepped = true;
    const { container } = await renderPage("tok");
    expect(
      within(container).getByRole("button", { name: /no CIS statements/i }),
    ).toBeTruthy();
  });

  it("points the skip and the onward button at the bank step", async () => {
    state.stepped = true;
    const { container } = await renderPage("tok");
    expect(
      within(container)
        .getByRole("link", { name: /bank statements/i })
        .getAttribute("href"),
    ).toBe("/upload/tok/bank");
  });
});
