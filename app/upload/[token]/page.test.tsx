// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  status: "valid" as "valid" | "expired" | "used" | "not_found",
  leadId: "lead-1" as string | null,
  artefacts: {
    cisDocumentsReceived: false,
    statementBatchCount: 0,
    parsedStatementCount: 0,
  } as {
    cisDocumentsReceived: boolean;
    statementBatchCount: number;
    parsedStatementCount: number;
  } | null,
}));

const notFound = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
);

vi.mock("next/navigation", () => ({ notFound }));

vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    resolveToken: async () => ({ status: state.status }),
    // The progress panel resolves the lead through THIS method rather than
    // resolveToken, because it must work for a `used` token too — the subbie
    // most in need of "where is my case?" is the one who has already submitted.
    findLeadForUnexpiredToken: async () => state.leadId,
  }),
}));

// Counts only. `null` is the "couldn't read them" case, which must render NO
// panel rather than a default one that would read as "we lost your documents".
vi.mock("@/lib/case-status/store", () => ({
  loadCaseArtefacts: async () => state.artefacts,
}));

// The page's chrome is irrelevant here and drags in fonts/links; stub it out so the
// test speaks only to which upload surfaces are offered.
vi.mock("@/components/site/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/site/Footer", () => ({ Footer: () => null }));
// ⚠️ THE FILES-ONLY FORM, NOT THE IDENTITY-BEARING ONE. This page led with
// `CisUploadForm` (UTR, NI, date of birth) until 10 Sep 2026; identity moved to
// prepare-return, after payment, so the page now takes CIS FILES with no identity and
// without spending the token. `CisUploadForm` still exists for the lead-form journey.
vi.mock("@/components/cis-documents/CisStatementUploadForm", () => ({
  CisStatementUploadForm: ({ ownership }: { ownership: { kind: string } }) => (
    <div data-testid="cis-form" data-kind={ownership.kind} />
  ),
}));
vi.mock("@/components/bank-statements/StatementUploadForm", () => ({
  StatementUploadForm: ({ ownership }: { ownership: { kind: string } }) => (
    <div data-testid="bank-form" data-kind={ownership.kind} />
  ),
}));

import UploadPage from "./page";

async function renderPage() {
  const ui = await UploadPage({ params: Promise.resolve({ token: "tok-1" }) });
  // Returns the render result so a test can query by `data-slot` — the progress
  // panel's ABSENCE is as meaningful as its presence, and absence is only
  // assertable against a container.
  return render(ui);
}

beforeEach(() => {
  state.leadId = "lead-1";
  state.artefacts = {
    cisDocumentsReceived: false,
    statementBatchCount: 0,
    parsedStatementCount: 0,
  };
  state.status = "valid";
  notFound.mockClear();
});

// Each case renders the page fresh; without this the previous render's DOM is still
// mounted and a `queryBy…` assertion for an ABSENT form would find the last one.
afterEach(cleanup);

describe("/upload/[token] — both halves of one link", () => {
  it("offers CIS documents and bank statements on a valid token", async () => {
    await renderPage();
    expect(screen.getByTestId("cis-form")).toBeTruthy();
    expect(screen.getByTestId("bank-form")).toBeTruthy();
  });

  it("passes the TOKEN ownership proof, never a session one", async () => {
    await renderPage();
    // A lead id must never reach these client components — the token resolves
    // server-side, so the page has no lead id to leak in the first place.
    expect(screen.getByTestId("bank-form").getAttribute("data-kind")).toBe(
      "token",
    );
    expect(screen.getByTestId("cis-form").getAttribute("data-kind")).toBe(
      "token",
    );
  });

  it("asks for no identity — that moved to prepare-return, after payment", async () => {
    // ⛔ The page used to LEAD with UTR / NI / date of birth, immediately after a
    // subbie had given only their name and phone. Gabriel, 10 Sep 2026: "Save the UTR
    // and National Insurance form for last to help convert users." Every captured
    // subbie now lands here, so that form was the highest-friction question in the
    // product at the highest-intent moment of the journey.
    const { container } = await renderPage();

    expect(container.querySelector('[data-testid="identity-form"]')).toBeNull();
  });

  it("STILL offers bank statements once the CIS half has been used", async () => {
    // The behaviour the whole change turns on: single-use belongs to the CIS
    // submission, not the link. A subbie who sent their CIS documents last week must
    // still be able to send statements through the link they already have.
    state.status = "used";
    await renderPage();
    expect(screen.queryByTestId("cis-form")).toBeNull();
    expect(screen.getByTestId("bank-form")).toBeTruthy();
    expect(screen.getByText(/already got your documents/i)).toBeTruthy();
  });

  it("offers NEITHER once the link has expired", async () => {
    // Expiry is what bounds the repeatable half, so it must close both.
    state.status = "expired";
    await renderPage();
    expect(screen.queryByTestId("cis-form")).toBeNull();
    expect(screen.queryByTestId("bank-form")).toBeNull();
    expect(screen.getByText(/has expired/i)).toBeTruthy();
  });

  it("404s an unknown token rather than revealing anything", async () => {
    state.status = "not_found";
    await expect(renderPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalled();
  });
});

/**
 * "Where is my case?" — the post-upload gap Aaron raised on 3 Jul 2026.
 *
 * The panel's job is to be truthful about what we hold, so the cases that matter
 * are the ones where it would otherwise say something false.
 */
describe("/upload/[token] — the case progress panel", () => {
  it("shows where the case stands on a valid token", async () => {
    const { container } = await renderPage();
    expect(container.querySelector('[data-slot="case-progress"]')).toBeTruthy();
    expect(screen.getByText(/waiting for your documents/i)).toBeTruthy();
  });

  // THE ONE THAT MATTERS MOST. A subbie who has already submitted sees a `used`
  // token — and they are precisely the person returning to ask whether we have
  // forgotten them. Resolving the lead through resolveToken would have shown
  // them nothing at all.
  it("still shows progress after the CIS half has been used", async () => {
    state.status = "used";
    state.artefacts = {
      cisDocumentsReceived: true,
      statementBatchCount: 1,
      parsedStatementCount: 0,
    };
    const { container } = await renderPage();
    expect(container.querySelector('[data-slot="case-progress"]')).toBeTruthy();
    expect(screen.getByText(/we've got your documents/i)).toBeTruthy();
  });

  it("reports that work has started once a statement is parsed", async () => {
    state.artefacts = {
      cisDocumentsReceived: true,
      statementBatchCount: 1,
      parsedStatementCount: 3,
    };
    await renderPage();
    expect(screen.getByText(/going through your statements/i)).toBeTruthy();
  });

  // A failed read must render NOTHING. The default stage is "we're waiting for
  // your documents", which to someone who uploaded last week reads as though we
  // lost them — strictly worse than an absent panel.
  it("renders NO panel when the counts cannot be read", async () => {
    state.artefacts = null;
    const { container } = await renderPage();
    expect(container.querySelector('[data-slot="case-progress"]')).toBeNull();
  });

  it("renders no panel on an expired link", async () => {
    state.status = "expired";
    const { container } = await renderPage();
    expect(container.querySelector('[data-slot="case-progress"]')).toBeNull();
  });

  // No timeframe is configured, so none may appear. Promising a turnaround we
  // have not agreed is the failure mode config/case-status.ts exists to prevent.
  it("promises no turnaround while none has been agreed", async () => {
    const { container } = await renderPage();
    const panel = container.querySelector('[data-slot="case-progress"]');
    expect(panel?.textContent).not.toMatch(/\b\d+\s*(working )?days?\b/i);
    // And never a figure — this surface has no account behind it.
    expect(panel?.textContent).not.toContain("£");
  });
});
