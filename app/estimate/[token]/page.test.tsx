// @vitest-environment jsdom

/**
 * The subbie's own estimate page, reached from the link we text or WhatsApp them.
 *
 * This file did not exist until 15 Sep 2026, which is why the defects it now pins
 * survived: the page that a returning subbie lands on, when they ask us to send
 * their link again, had no test at all.
 *
 * The two properties here are the ones a refusal screen gets wrong quietly. An
 * unknown token must be indistinguishable from a page that does not exist, so a
 * guessed one discloses nothing. And a LAPSED token, which was real, gets an
 * explanation instead of a 404, which means the explanation has to be true and has
 * to leave the subbie somewhere to go.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UPLOAD_TOKEN_TTL_DAYS } from "@/config/uploads";

const state = vi.hoisted(() => ({
  status: "valid" as "valid" | "expired" | "used" | "not_found",
  leadId: "lead-1" as string | null,
  savedInputs: null as { expenses: number } | null,
  renderedInputs: null as { expenses: number } | null,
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
    findLeadForUnexpiredToken: async () => state.leadId,
  }),
}));

// A null figure is not an error: it means the lead form never asked. The panel is
// stubbed below anyway, so this only has to resolve.
vi.mock("@/lib/estimate/store", () => ({
  loadDeclaredMonthlyPay: async () => 3000,
  loadWaitlistEstimateInputs: async () => state.savedInputs,
}));

vi.mock("@/lib/case-status/store", () => ({
  loadCaseArtefacts: async () => null,
}));

vi.mock("@/lib/events/station-visit", () => ({
  recordStationVisit: vi.fn(),
}));

// Chrome and the figure panel are irrelevant here and drag in fonts and links; the
// subject is which refusal surface is offered, not what the estimate says.
vi.mock("@/components/site/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/site/Footer", () => ({ Footer: () => null }));
vi.mock("@/components/estimate/EstimatePanel", () => ({
  EstimatePanel: ({
    initialInputs,
  }: {
    initialInputs: { expenses: number } | null;
  }) => {
    state.renderedInputs = initialInputs;
    return <div data-testid="estimate-panel" />;
  },
}));

import EstimatePage from "./page";

async function renderPage() {
  const ui = await EstimatePage({
    params: Promise.resolve({ token: "tok-1" }),
  });
  return render(ui);
}

beforeEach(() => {
  state.status = "valid";
  state.leadId = "lead-1";
  state.savedInputs = null;
  state.renderedInputs = null;
  notFound.mockClear();
});

afterEach(cleanup);

describe("EstimatePage", () => {
  it("passes the saved waitlist refinements into the first estimate render", async () => {
    state.savedInputs = { expenses: 8_000 };
    await renderPage();
    expect(state.renderedInputs).toEqual({ expenses: 8_000 });
  });
  it("404s an unknown token rather than revealing anything", async () => {
    // Non-enumeration: a guessed token must look exactly like a page that is not
    // there, so it cannot be used to discover which tokens exist.
    state.status = "not_found";
    await expect(renderPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalled();
  });

  it("still shows the estimate on a used token", async () => {
    // `used` belongs to the CIS submission, never to the link. A subbie who has
    // already sent their documents is still entitled to look at their own figure.
    state.status = "used";
    await renderPage();
    expect(screen.getByTestId("estimate-panel")).toBeTruthy();
  });

  it("explains a lapsed link rather than 404ing it", async () => {
    state.status = "expired";
    await renderPage();
    expect(screen.getByText(/has expired/i)).toBeTruthy();
    expect(screen.queryByTestId("estimate-panel")).toBeNull();
  });

  it("states the real link lifetime, not a stale one", async () => {
    // The copy said "only last a few weeks". The TTL has been 2160h (90 days)
    // since 28 Aug 2026, and was 72h when that sentence was written: it survived
    // both widenings untouched. It now reads the number from config/uploads.ts.
    state.status = "expired";
    await renderPage();
    expect(
      screen.getByText(
        new RegExp(`links last ${UPLOAD_TOKEN_TTL_DAYS} days`, "i"),
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/a few weeks/i)).toBeNull();
  });

  it("gives the subbie somewhere to go", async () => {
    // ⛔ THE POINT OF EXPLAINING RATHER THAN 404ING. The panel told them to "ask
    // Quibo for a fresh one" and rendered nothing to press, on the screen reached
    // by someone following the link we sent so they could get back to their claim.
    state.status = "expired";
    const { container } = await renderPage();
    expect(container.querySelector('a[href="/contact"]')).toBeTruthy();
  });
});
