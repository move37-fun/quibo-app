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
import type { JourneyArtifacts } from "@/lib/journey/stations";

const state = vi.hoisted(() => ({
  stepped: false,
  status: "valid" as "valid" | "expired" | "used" | "not_found",
  leadId: "lead-1" as string | null,
  // ⛔ ANNOTATED WITH THE REAL TYPE, NOT A HAND-KEPT COPY OF ITS FIELDS. An
  // inline structural cast listing the fields cannot drift loudly: when
  // `JourneyArtifacts` gained `cisSkipped` on 15 Sep 2026, `tsc` saw nothing,
  // and this mock quietly lost the ability to represent a subbie who skipped
  // the CIS step. Naming the type makes the next field a compile error here.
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
// `nextHref` is surfaced as an attribute because it is where the onward control
// lives on the stepped journey: the real sent panel renders it as an anchor, and
// a mock that swallowed the prop would let the page hand over a wrong path (or
// none) with nothing failing.
vi.mock("@/components/bank-statements/StatementUploadForm", () => ({
  StatementUploadForm: ({
    ownership,
    nextHref,
  }: {
    ownership: { kind: string };
    nextHref?: string;
  }) => (
    <div
      data-testid="bank-form"
      data-kind={ownership.kind}
      data-next={nextHref ?? ""}
    />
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
    cisSkipped: false,
  };
  state.status = "valid";
  notFound.mockClear();
  redirectMock.mockClear();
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
    state.stepped = true;
    const { container } = await renderPage();
    const rail = container.querySelector('[data-slot="journey-rail"]');
    expect(rail).toBeTruthy();
    expect(rail?.querySelector('[aria-current="step"]')?.textContent).toContain(
      "Bank documents",
    );
  });

  /**
   * ⛔ THE UN-STEPPED WORLD IS PRODUCTION, AND THIS PAGE RENDERS THERE.
   *
   * Unlike /cis, /review and /return, this route has no `TOKEN_JOURNEY_STEPPED`
   * gate, so `here` is passed only while the flag is on. With it off there is no
   * one-page-per-station journey for "the page you are on" to be true about, and
   * a returning subbie who has already sent everything must see where their case
   * actually is rather than be told they are back at the bank step.
   */
  it("follows the artefacts, not this page, while the stepped journey is off", async () => {
    state.stepped = false;
    state.artefacts = {
      cisDocumentsReceived: true,
      statementBatchCount: 1,
      proposalCount: 0,
      answerCount: 0,
      declarationCount: 0,
      cisSkipped: false,
    };
    const { container } = await renderPage();
    const rail = container.querySelector('[data-slot="journey-rail"]');
    expect(rail?.querySelector('[aria-current="step"]')?.textContent).toContain(
      "AI review",
    );
    // And the caption a production subbie reads is the reassurance, never an
    // instruction to send documents we are already holding.
    expect(
      screen.getByText(/as soon as your statements are with us/i),
    ).toBeTruthy();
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
  /**
   * Task 8 navigation rule, on this page's own station (`bank_documents`).
   * Off by default in `beforeEach` (`state.stepped = false`), which is what
   * every test above this block already exercises without setting it — proof
   * that the guard does nothing in the unstepped world, since the default
   * artefacts fixture (nothing sent yet, position `cis_documents`) is AHEAD of
   * `bank_documents` and would redirect if the flag check were dropped.
   */
  describe("the step-ahead/step-behind navigation guard", () => {
    /**
     * FIX 1, 15 Sep 2026. This used to redirect back to the CIS step here —
     * the exact trap that trapped a subbie on the CIS station with no working
     * control forward, because every one of their escape routes (this page's
     * own rail link, the CIS step's Next button, its skip button) pointed
     * here and bounced. `bank_documents` is now ALWAYS servable, whatever the
     * position: its input is the subbie's own files, exactly like
     * `cis_documents`'s.
     */
    it("serves the bank step even when the position has not reached it yet", async () => {
      state.stepped = true;
      // Default fixture: nothing sent, so `positionFromArtifacts` resolves to
      // `cis_documents` — one station behind this page's own `bank_documents`.
      await renderPage();
      expect(redirectMock).not.toHaveBeenCalled();
      expect(screen.getByTestId("bank-form")).toBeTruthy();
    });

    it("serves the bank step when the position has already moved past it", async () => {
      state.stepped = true;
      // `answerCount > 0` puts the position at `questions`, well past
      // `bank_documents` — going back to resend a statement is legitimate.
      state.artefacts = {
        cisDocumentsReceived: true,
        statementBatchCount: 1,
        proposalCount: 1,
        answerCount: 1,
        declarationCount: 0,
        cisSkipped: false,
      };
      await renderPage();
      expect(redirectMock).not.toHaveBeenCalled();
      expect(screen.getByTestId("bank-form")).toBeTruthy();
    });

    it("does nothing while the stepped journey is off, even when the position is ahead", async () => {
      state.stepped = false;
      // Default fixture already places the position behind `bank_documents`;
      // the flag being off is what must suppress the redirect here.
      await renderPage();
      expect(redirectMock).not.toHaveBeenCalled();
    });
  });

  /**
   * ⛔ ONE ONWARD CONTROL, NEVER TWO THAT DISAGREE (ParseProgressList's own
   * rule, by name) — and WHICH component draws it differs by world, which is
   * the whole of this block.
   *
   * `ParseProgressList` appears as soon as the poll returns the new batch's
   * files as `waiting`, which is the same moment the form's sent panel appears.
   * So on the stepped journey, where the sent panel carries "Next: see what we
   * found", the list must draw nothing at all; while the flag is off the sent
   * panel has no href (/review 404s there) and the list keeps its gated Next.
   */
  describe("the Next control's destination", () => {
    it("points at /questions, from the progress list, while the stepped journey is off", async () => {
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
      // And the form has nothing to offer, so there is still only one.
      expect(screen.getByTestId("bank-form").getAttribute("data-next")).toBe(
        "",
      );
    });

    it("points at /review, from the form, once the stepped journey is on", async () => {
      state.stepped = true;
      // Task 8's navigation guard now redirects a request for `bank_documents`
      // away when the position has not reached it yet (the default fixture's
      // position is `cis_documents`), so this must reflect the CIS station
      // already passed for the page to render at all.
      state.artefacts = {
        cisDocumentsReceived: true,
        statementBatchCount: 1,
        proposalCount: 0,
        answerCount: 0,
        declarationCount: 0,
        cisSkipped: false,
      };
      fetchMock.mockResolvedValue({
        ok: true,
        json: async () => parsedAndCategorized,
      } as Response);

      const { container } = await renderPage();

      await waitFor(() =>
        expect(screen.getByText(/sorted into categories/i)).toBeTruthy(),
      );
      expect(screen.getByTestId("bank-form").getAttribute("data-next")).toBe(
        "/upload/tok-1/review",
      );
      // ⛔ AND THE LIST DRAWS NEITHER OF ITS OWN CONTROLS. `null` rather than an
      // omitted prop, so the legacy "Check what we found" anchor is suppressed
      // too: it points at /questions and would jump straight past the review
      // step this page is meant to lead to.
      expect(
        within(container).queryByRole("link", { name: /next/i }),
      ).toBeNull();
      expect(screen.queryByText(/check what we found/i)).toBeNull();
    });
  });
});
