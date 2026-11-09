// @vitest-environment jsdom

/**
 * The CIS documents station of the STEPPED tokenised journey.
 *
 * This is the new route Task 5 adds, so the cases that matter are the ones
 * that distinguish it from a plain 404 or from the flag-off index page: it
 * must hand off to the flag-off Documents page when `TOKEN_JOURNEY_STEPPED` is
 * off, and render the consolidated Documents station when it is on.
 */
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JourneyArtifacts } from "@/lib/journey/stations";

const state = vi.hoisted(() => ({
  stepped: false,
  status: "valid" as "valid" | "expired" | "used" | "not_found",
  leadId: "lead-1" as string | null,
  bankReceived: false,
  marketingOffer: null as "when_ready_99" | null,
  // ⛔ ANNOTATED WITH THE REAL TYPE, NOT A HAND-KEPT COPY OF ITS FIELDS (FIX 7,
  // 15 Sep 2026, matching bank/page.test.tsx and the index page.test.tsx). An
  // inline structural cast listing the fields cannot drift loudly: a field
  // added to `JourneyArtifacts` is invisible to `tsc` here, so the mock
  // quietly stops being able to represent whatever that field describes.
  artefacts: {
    cisDocumentsReceived: false,
    statementBatchCount: 0,
    proposalCount: 0,
    answerCount: 0,
    declarationCount: 0,
  } as JourneyArtifacts | null,
}));

const notFound = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
);
// Distinguishable from notFound's throw so a test can assert WHICH one fired,
// and carries the target in the message so a wrong destination fails loudly
// rather than merely "some redirect happened".
const redirectMock = vi.hoisted(() =>
  vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
);
vi.mock("next/navigation", () => ({ notFound, redirect: redirectMock }));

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

vi.mock("@/lib/bank-statements/store", () => ({
  getBankStatementStore: () => ({}),
}));

vi.mock("@/lib/upload/statement-presence", () => ({
  hasPersistedBankStatements: async () => state.bankReceived,
}));

vi.mock("@/lib/leads/store", () => ({
  // `nameFor` is read by the journey header this page now renders above the rail.
  getLeadStore: () => ({
    taxYearFor: async () => "2025/26",
    nameFor: async () => "Dave Smith",
    marketingOfferFor: async () => state.marketingOffer,
  }),
}));

vi.mock("@/lib/marketing/offer-hero-video-store", () => ({
  loadOfferHeroVideo: async () => ({ url: null, available: true }),
}));

vi.mock("@/lib/events/station-visit", () => ({
  recordStationVisit: vi.fn(),
}));

// The page's chrome is irrelevant here; stub it out so the test speaks only to
// the CIS step's own content.
vi.mock("@/components/site/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/site/Footer", () => ({ Footer: () => null }));
vi.mock("@/components/upload/ParseProgressList", () => ({
  ParseProgressList: ({
    nextHref,
    presentation,
  }: {
    nextHref?: string | null;
    presentation?: string;
  }) => (
    <div
      data-testid="document-upload-card"
      data-review-href={nextHref ?? ""}
      data-presentation={presentation ?? "review"}
    />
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
  state.bankReceived = false;
  state.marketingOffer = null;
  state.artefacts = {
    cisDocumentsReceived: false,
    statementBatchCount: 0,
    proposalCount: 0,
    answerCount: 0,
    declarationCount: 0,
  };
  notFound.mockClear();
  redirectMock.mockClear();
});

afterEach(cleanup);

describe("/upload/[token]/documents", () => {
  it("redirects to the flag-off documents page when the stepped journey is off", async () => {
    state.stepped = false;
    await expect(renderPage("tok")).rejects.toThrow(
      "NEXT_REDIRECT:/upload/tok",
    );
    expect(notFound).not.toHaveBeenCalled();
  });

  it("still refuses an unknown token before the flag-off redirect", async () => {
    state.status = "not_found";
    await expect(renderPage("unknown")).rejects.toThrow("NEXT_NOT_FOUND");
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("renders the consolidated upload card while the stepped journey is on", async () => {
    state.stepped = true;
    const { container } = await renderPage("tok");
    expect(within(container).getByText(/Send us your paperwork/i)).toBeTruthy();
    expect(within(container).getByTestId("document-upload-card")).toBeTruthy();
  });

  it("shows the £99 video only for an Ad1 marked lead", async () => {
    state.stepped = true;
    state.marketingOffer = "when_ready_99";
    const marked = await renderPage("tok");
    fireEvent.click(
      within(marked.container).getByRole("button", {
        name: "£99 offer explainer video",
      }),
    );
    expect(
      within(marked.container)
        .getByLabelText("£99 offer explainer video")
        .getAttribute("src"),
    ).toBe("/videos/quibo-99-explainer-v3.mp4");
    marked.unmount();
    state.marketingOffer = null;
    const unrelated = await renderPage("tok");
    expect(
      within(unrelated.container).queryByLabelText("£99 offer explainer video"),
    ).toBeNull();
  });

  it("points the one card at Questions and reports persisted bank statements", async () => {
    state.stepped = true;
    if (state.artefacts) state.artefacts.statementBatchCount = 1;
    state.bankReceived = true;
    const { container } = await renderPage("tok");
    const card = within(container).getByTestId("document-upload-card");
    expect(card.getAttribute("data-review-href")).toBe("/upload/tok/questions");
    expect(card.getAttribute("data-presentation")).toBe("documents");
  });

  it("does not satisfy the bank gate from a card-only batch", async () => {
    state.stepped = true;
    if (state.artefacts) state.artefacts.statementBatchCount = 1;
    state.bankReceived = false;

    const { container } = await renderPage("tok");
    expect(within(container).getByTestId("document-upload-card")).toBeTruthy();
  });

  /**
   * Task 8 navigation rule. `cis_documents` is the EARLIEST built station, so
   * a request for it can never be "ahead" of a real position — `positionFromArtifacts`
   * never returns anything earlier than `cis_documents` once a lead exists — and
   * every possible position is therefore behind-or-equal, which is served.
   * A plausible wrong implementation (the ahead/behind comparison inverted, or
   * the guard dropped) would instead redirect here even though this is the
   * page the subbie is actually meant to be on.
   */
  it("never redirects away from the CIS step, however far along the case is", async () => {
    state.stepped = true;
    state.artefacts = {
      cisDocumentsReceived: true,
      statementBatchCount: 1,
      proposalCount: 1,
      answerCount: 1,
      declarationCount: 1,
    };
    const { container } = await renderPage("tok");
    expect(redirectMock).not.toHaveBeenCalled();
    expect(within(container).getByTestId("document-upload-card")).toBeTruthy();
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
  state.stepped = true;
  await expect(
    CisStepPage({ params: Promise.resolve({ token: "tok" }) }),
  ).rejects.toThrow("NEXT_REDIRECT:/upload/tok/return");
});
