// @vitest-environment jsdom
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UPLOAD_TOKEN_TTL_DAYS } from "@/config/uploads";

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
    findLeadForUnexpiredToken: async () => state.leadId,
  }),
}));

vi.mock("@/lib/case-status/store", () => ({
  loadCaseArtefacts: async () => state.artefacts,
}));

// The station-visit door: records that a lead opened this page, independent of
// any artefact it may go on to create.
vi.mock("@/lib/events/station-visit", () => ({
  recordStationVisit: vi.fn(),
}));

vi.mock("@/components/site/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/site/Footer", () => ({ Footer: () => null }));
vi.mock("@/components/bank-statements/StatementUploadForm", () => ({
  StatementUploadForm: ({ ownership }: { ownership: { kind: string } }) => (
    <div data-testid="bank-form" data-kind={ownership.kind} />
  ),
}));
vi.mock("@/components/cis-documents/CisStatementUploadForm", () => ({
  CisStatementUploadForm: () => <div data-testid="cis-form" />,
}));

import { recordStationVisit } from "@/lib/events/station-visit";
import BankUploadPage from "./page";

async function renderPage() {
  const ui = await BankUploadPage({
    params: Promise.resolve({ token: "tok-1" }),
  });
  return render(ui);
}

/**
 * `ParseProgressList` is rendered for real here, NOT mocked, because the defect
 * this file now guards lives in its hand-off effect rather than on this page.
 * It polls /api/upload/parse-status on mount; an unstubbed fetch would reach the
 * network, so every test gets a stub and the parse-completed test below gets a
 * body.
 */
const fetchMock = vi.fn();

/** A batch that is fully read and categorised: the common returning state. */
const parsedAndCategorized = {
  progress: {
    files: [{ name: "march.pdf", state: "read" }],
    read: 1,
    total: 1,
    spendLines: 12,
    merchants: 4,
    categorised: "done",
    restarted: false,
  },
};

beforeEach(() => {
  fetchMock.mockReset();
  // Default: nothing to report, so the list renders nothing and the older tests
  // below see exactly the page they saw before it was mounted here.
  fetchMock.mockRejectedValue(new Error("offline"));
  vi.stubGlobal("fetch", fetchMock);
  state.stepped = false;
  state.leadId = "lead-1";
  state.artefacts = {
    cisDocumentsReceived: false,
    statementBatchCount: 0,
    proposalCount: 0,
    answerCount: 0,
    declarationCount: 0,
  };
  state.status = "valid";
  notFound.mockClear();
  vi.mocked(recordStationVisit).mockClear();
});

afterEach(cleanup);

describe("/upload/[token]/bank", () => {
  it("offers the bank statement form on a valid token", async () => {
    await renderPage();
    expect(screen.getByTestId("bank-form")).toBeTruthy();
    expect(screen.getByTestId("bank-form").getAttribute("data-kind")).toBe(
      "token",
    );
  });

  // The station split is the whole point: this page is the bank stop, and the
  // CIS form belongs to the one before it.
  it("offers no CIS form", async () => {
    await renderPage();
    expect(screen.queryByTestId("cis-form")).toBeNull();
  });

  /**
   * Task 7, 15 Sep 2026: *"On the Bank documents page, please hide the CIS
   * statements that were sent in the previous step."* (Gabriel, staging.)
   * `ParseProgressList` is rendered for real here (see the note above), so
   * this exercises the `showCis={false}` wiring rather than a stand-in.
   */
  it("renders no CIS filename, even though the batch response carries one", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        progress: {
          files: [],
          read: 0,
          total: 0,
          spendLines: 0,
          merchants: 0,
          categorised: "pending",
          restarted: false,
          cis: {
            files: [{ name: "cis-april.pdf" }],
            receivedAt: "2026-09-10T09:00:00.000Z",
          },
        },
      }),
    } as Response);

    await renderPage();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.queryByText("cis-april.pdf")).toBeNull();
    expect(screen.queryByText(/cis statements/i)).toBeNull();
  });

  // ⚠️ THE ONE THAT MATTERS MOST. Single use belongs to the CIS submission, not
  // the link. Most people reaching this page have already spent the CIS half,
  // and gating on `valid` would shut the door on exactly them.
  it("still offers the form once the CIS half has been used", async () => {
    state.status = "used";
    await renderPage();
    expect(screen.getByTestId("bank-form")).toBeTruthy();
  });

  /**
   * ⛔ THE COVERAGE HOLE THAT LET THE BOUNCE THROUGH NINE REVIEWS: no test ever
   * exercised a document page against a COMPLETED parse, which is the common
   * production state for anyone returning on their link.
   *
   * `ParseProgressList` auto-advances to /questions the moment categorisation
   * reads `done`, so with the default this page loaded and immediately sent the
   * subbie away: the rail's "Bank documents" link was a visible no-op and the
   * form below — credit-card drop zone included — could never be reached.
   *
   * jsdom cannot observe `window.location.assign`, so the assertion is on the
   * component's own rendered half of that event ("Taking you to your
   * questions"), which it sets in lockstep with the navigation request. The
   * "Sorted into categories" assertion is what stops this passing vacuously: it
   * proves the done state really reached the component.
   */
  it("keeps the bank form reachable once the parse has finished", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => parsedAndCategorized,
    } as Response);

    await renderPage();

    await waitFor(() =>
      expect(screen.getByText(/sorted into categories/i)).toBeTruthy(),
    );
    // ⚠️ THE SETTLE IS NOT OPTIONAL. The hand-off is a SECOND effect, reacting
    // to the state the first render committed, so asserting its absence the
    // instant "Sorted into categories" appears passes whether or not the page
    // opted out — this test was written that way and passed against the bug.
    // The sibling "performs no navigation when auto-advance is switched off"
    // case in ParseProgressList.test.tsx settles the same way, for the same
    // reason.
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.queryByText(/taking you to your questions/i)).toBeNull();
    expect(screen.getByTestId("bank-form")).toBeTruthy();
  });

  it("offers nothing once the link has expired", async () => {
    state.status = "expired";
    const { container } = await renderPage();
    expect(screen.queryByTestId("bank-form")).toBeNull();
    expect(screen.getByText(/has expired/i)).toBeTruthy();
    expect(container.querySelector('[data-slot="journey-rail"]')).toBeNull();
  });

  it("still offers a way to reach a human, and states the real lifetime", async () => {
    // Withdrawing the form and the rail is right; withdrawing every route out is
    // not. The panel asked the subbie to "ask Quibo for a fresh one" with nothing
    // to press, and dated the link at "a few days" when the TTL has been 90 days
    // since 28 Aug 2026.
    state.status = "expired";
    const { container } = await renderPage();
    expect(container.querySelector('a[href="/contact"]')).toBeTruthy();
    expect(
      screen.getByText(
        new RegExp(`links last ${UPLOAD_TOKEN_TTL_DAYS} days`, "i"),
      ),
    ).toBeTruthy();
  });

  it("404s an unknown token rather than revealing anything", async () => {
    state.status = "not_found";
    await expect(renderPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalled();
  });

  it("shows the rail, and marks this page's own station current", async () => {
    const { container } = await renderPage();
    const rail = container.querySelector('[data-slot="journey-rail"]');
    expect(rail).toBeTruthy();
    expect(rail?.querySelector('[aria-current="step"]')?.textContent).toContain(
      "Bank documents",
    );
  });

  // The station for the page you are on is not a link; the one before it is.
  it("links back to the CIS station and not to itself", async () => {
    const { container } = await renderPage();
    const rail = container.querySelector('[data-slot="journey-rail"]');
    expect(rail?.querySelector('a[href="/upload/tok-1"]')).toBeTruthy();
    expect(rail?.querySelector('a[href="/upload/tok-1/bank"]')).toBeNull();
  });

  it("renders NO rail when the counts cannot be read", async () => {
    state.artefacts = null;
    const { container } = await renderPage();
    expect(container.querySelector('[data-slot="journey-rail"]')).toBeNull();
  });

  // No account behind this surface, so no figure and no promised turnaround.
  it("states no figure and no turnaround", async () => {
    const { container } = await renderPage();
    const rail = container.querySelector('[data-slot="journey-rail"]');
    expect(rail?.textContent).not.toContain("£");
    expect(rail?.textContent).not.toMatch(/\b\d+\s*(working )?days?\b/i);
  });

  it("records a bank_documents station visit for the resolved lead", async () => {
    await renderPage();

    expect(recordStationVisit).toHaveBeenCalledWith("lead-1", "bank_documents");
  });

  it("records nothing when the token resolves no lead", async () => {
    state.leadId = null;

    await renderPage();

    expect(recordStationVisit).not.toHaveBeenCalled();
  });

  /**
   * Task 6, 15 Sep 2026: the Next control's destination now depends on the
   * stepped flag. Both worlds are tested against the SAME fixture
   * (`parsedAndCategorized`) so the only variable is the flag itself — a
   * fixture difference between the two cases would let a hard-coded
   * `/questions` href pass the "off" case and a hard-coded `/review` href
   * pass the "on" case without either actually reading the flag.
   */
  describe("the Next control's destination", () => {
    it("points at /questions while the stepped journey is off", async () => {
      fetchMock.mockResolvedValue({
        ok: true,
        json: async () => parsedAndCategorized,
      } as Response);

      const { container } = await renderPage();

      await waitFor(() =>
        expect(screen.getByText(/sorted into categories/i)).toBeTruthy(),
      );
      const next = within(container).getByRole("link", { name: /next/i });
      expect(next.getAttribute("href")).toBe("/upload/tok-1/questions");
    });

    it("points at /review once the stepped journey is on", async () => {
      state.stepped = true;
      fetchMock.mockResolvedValue({
        ok: true,
        json: async () => parsedAndCategorized,
      } as Response);

      const { container } = await renderPage();

      await waitFor(() =>
        expect(screen.getByText(/sorted into categories/i)).toBeTruthy(),
      );
      const next = within(container).getByRole("link", { name: /next/i });
      expect(next.getAttribute("href")).toBe("/upload/tok-1/review");
    });
  });
});
