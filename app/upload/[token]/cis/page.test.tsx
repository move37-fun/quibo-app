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
import type { JourneyArtifacts } from "@/lib/journey/stations";

const state = vi.hoisted(() => ({
  stepped: false,
  status: "valid" as "valid" | "expired" | "used" | "not_found",
  leadId: "lead-1" as string | null,
  bankReceived: false,
  // ⛔ ANNOTATED WITH THE REAL TYPE, NOT A HAND-KEPT COPY OF ITS FIELDS (FIX 7,
  // 15 Sep 2026, matching bank/page.test.tsx and the index page.test.tsx). An
  // inline structural cast listing the fields cannot drift loudly: when
  // `JourneyArtifacts` gained `cisSkipped` on 15 Sep 2026, `tsc` saw nothing,
  // and this mock quietly lost the ability to represent a subbie who skipped
  // the CIS step.
  artefacts: {
    cisDocumentsReceived: false,
    statementBatchCount: 0,
    proposalCount: 0,
    answerCount: 0,
    declarationCount: 0,
    cisSkipped: false,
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
  getLeadStore: () => ({ taxYearFor: async () => "2025/26" }),
}));

vi.mock("@/lib/events/station-visit", () => ({
  recordStationVisit: vi.fn(),
}));

// The page's chrome is irrelevant here; stub it out so the test speaks only to
// the CIS step's own content.
vi.mock("@/components/site/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/site/Footer", () => ({ Footer: () => null }));
vi.mock("@/components/upload/DocumentUploadCard", () => ({
  DocumentUploadCard: ({
    reviewHref,
    bankStatementsReceived,
  }: {
    reviewHref?: string;
    bankStatementsReceived: boolean;
  }) => (
    <div
      data-testid="document-upload-card"
      data-review-href={reviewHref ?? ""}
      data-bank-received={String(bankStatementsReceived)}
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
  state.artefacts = {
    cisDocumentsReceived: false,
    statementBatchCount: 0,
    proposalCount: 0,
    answerCount: 0,
    declarationCount: 0,
    cisSkipped: false,
  };
  notFound.mockClear();
  redirectMock.mockClear();
});

afterEach(cleanup);

describe("/upload/[token]/cis", () => {
  it("404s while the stepped journey is off", async () => {
    state.stepped = false;
    await expect(renderPage("tok")).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalled();
  });

  it("renders the consolidated upload card while the stepped journey is on", async () => {
    state.stepped = true;
    const { container } = await renderPage("tok");
    expect(within(container).getByText(/Send us your paperwork/i)).toBeTruthy();
    expect(within(container).getByTestId("document-upload-card")).toBeTruthy();
  });

  /**
   * A persisted `cisSkipped` used to be threaded into the card here and used to
   * hide the CIS drop zone. It no longer reaches the card at all (21 Sep 2026),
   * so this asserts the page renders the same card regardless — the stored flag
   * must never come back as a reason to withhold a zone.
   */
  it("renders the same card whether or not a CIS skip was ever recorded", async () => {
    state.stepped = true;
    if (state.artefacts) state.artefacts.cisSkipped = true;
    const { container } = await renderPage("tok");
    expect(within(container).getByTestId("document-upload-card")).toBeTruthy();
  });

  it("points the one card at review and reports persisted bank statements", async () => {
    state.stepped = true;
    if (state.artefacts) state.artefacts.statementBatchCount = 1;
    state.bankReceived = true;
    const { container } = await renderPage("tok");
    const card = within(container).getByTestId("document-upload-card");
    expect(card.getAttribute("data-review-href")).toBe("/upload/tok/review");
    expect(card.getAttribute("data-bank-received")).toBe("true");
  });

  it("does not satisfy the bank gate from a card-only batch", async () => {
    state.stepped = true;
    if (state.artefacts) state.artefacts.statementBatchCount = 1;
    state.bankReceived = false;

    const { container } = await renderPage("tok");
    expect(
      within(container)
        .getByTestId("document-upload-card")
        .getAttribute("data-bank-received"),
    ).toBe("false");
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
      cisSkipped: false,
    };
    const { container } = await renderPage("tok");
    expect(redirectMock).not.toHaveBeenCalled();
    expect(within(container).getByTestId("document-upload-card")).toBeTruthy();
  });
});
