// @vitest-environment jsdom

/**
 * The AI review station of the STEPPED tokenised journey.
 *
 * This is the new route Task 6 adds, so the cases that matter are the ones
 * that distinguish it from a plain 404 or from a page that merely LOOKS like
 * it offers a way on: it must stay dark while `TOKEN_JOURNEY_STEPPED` is off,
 * and once on, it must actually wire the Next control to `/questions` (not
 * just render text that happens to share a word with "Next"), offer the
 * re-upload form as the answer to a failed parse, and tell the subbie their
 * link is safe to leave and come back to.
 */
import { cleanup, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JourneyArtifacts } from "@/lib/journey/stations";

const state = vi.hoisted(() => ({
  stepped: false,
  status: "valid" as "valid" | "expired" | "used" | "not_found",
  leadId: "lead-1" as string | null,
  mobile: null as string | null,
  mobileThrows: false,
  // ⛔ ANNOTATED WITH THE REAL TYPE, NOT A HAND-KEPT COPY OF ITS FIELDS (FIX 7,
  // 15 Sep 2026, matching bank/page.test.tsx and the index page.test.tsx). An
  // inline structural cast listing the fields cannot drift loudly: a field
  // added to `JourneyArtifacts` is invisible to `tsc` here, so the mock
  // quietly stops being able to represent whatever that field describes.
  artefacts: {
    cisDocumentsReceived: true,
    statementBatchCount: 1,
    proposalCount: 0,
    answerCount: 0,
    declarationCount: 0,
  } as JourneyArtifacts | null,
}));

/** Sets the flag the way every sibling step-page test does. */
function setFlag(on: boolean) {
  state.stepped = on;
}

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
vi.mock("next/navigation", () => ({
  notFound,
  redirect: redirectMock,
  useRouter: () => ({ refresh: vi.fn() }),
}));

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

vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({
    mobileFor: async () => {
      if (state.mobileThrows) throw new Error("mobile lookup unavailable");
      return state.mobile;
    },
    // Read by the journey header (lib/journey/header.ts), which this page renders
    // above the rail. A name is all it takes from the store.
    nameFor: async () => "Dave Smith",
    taxYearFor: async () => "2025/26",
  }),
}));

vi.mock("@/lib/events/station-visit", () => ({
  recordStationVisit: vi.fn(),
}));

vi.mock("@/lib/live-questions/store", () => ({
  getLiveQuestionStore: () => ({
    listAnswers: async () => [
      {
        questionId: "vehicle_roster",
        kind: "vehicle_roster",
        vehicles: [{ id: "van-1", label: "Work van", kind: "van" }],
      },
      {
        questionId: "vehicle_private_use:van-1",
        kind: "vehicle_private_use",
        vehicleId: "van-1",
        privateUsePercent: 20,
      },
      {
        questionId: "van_details:van-1",
        kind: "van_details",
        vehicleId: "van-1",
        onFinance: true,
        financeProvider: "Close Brothers",
        boughtMonth: null,
        purchasePence: null,
      },
    ],
    listVehicles: async () => [{ id: "van-1", label: "Work van", kind: "van" }],
  }),
}));

// The page's chrome is irrelevant here; stub it out so the test speaks only to
// the review step's own content.
vi.mock("@/components/site/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/site/Footer", () => ({ Footer: () => null }));

// The re-upload control is NO LONGER STUBBED, because it is no longer a
// separate heavy form this page merely mounts: it is now `AddMoreStatements`
// inside `ParseProgressList`, which this file renders for real (see below).
// Stubbing it would hide the one thing the re-upload test checks, which is
// that the instruction in the failed file's row has something under it to
// press.

import { recordStationVisit } from "@/lib/events/station-visit";
import ReviewStepPage from "./page";

async function renderPage(token: string) {
  const ui = await ReviewStepPage({ params: Promise.resolve({ token }) });
  return render(ui).container;
}

/**
 * `ParseProgressList` is rendered for real, not mocked: it is this page's
 * whole reason for existing, and the four tests below speak to what IT says,
 * not to a stand-in. It polls `/api/upload/parse-status` on mount, so every
 * test needs a stubbed `fetch`.
 *
 * ONE FILE, MARKED `unreadable`, AND `categorised: "done"` TOGETHER — not
 * because that combination is the realistic common case, but because it is
 * the one payload that makes all four tests true at once without needing four
 * separate fixtures: the file's own row is what renders "Send it again below"
 * (the re-upload disclosure), and `categorised: "done"` is what opens the new
 * disabled Questions gate must stay closed until all review work completes.
 */
const readingWithAFailedFile = {
  progress: {
    files: [
      { name: "march.pdf", state: "unreadable", reason: "figures_missing" },
    ],
    read: 0,
    total: 1,
    spendLines: 0,
    merchants: 0,
    categorised: "done",
    restarted: false,
  },
};

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => readingWithAFailedFile,
  } as Response);
  vi.stubGlobal("fetch", fetchMock);

  state.stepped = false;
  state.status = "valid";
  state.leadId = "lead-1";
  state.mobile = null;
  state.mobileThrows = false;
  state.artefacts = {
    cisDocumentsReceived: true,
    statementBatchCount: 1,
    proposalCount: 0,
    answerCount: 0,
    declarationCount: 0,
  };
  notFound.mockClear();
  redirectMock.mockClear();
  vi.mocked(recordStationVisit).mockClear();
});

afterEach(cleanup);

describe("/upload/[token]/review", () => {
  it("does not ask customer questions while showing AI progress", async () => {
    setFlag(true);
    const ui = await renderPage("tok");
    expect(
      within(ui).queryByRole("radiogroup", { name: /use a van/i }),
    ).toBeNull();
    expect(
      within(ui).queryByRole("heading", { name: /tell us about your van/i }),
    ).toBeNull();
  });
  it("404s while the stepped journey is off", async () => {
    setFlag(false);
    await expect(renderPage("tok")).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalled();
  });

  it("disables Questions while documents are unresolved", async () => {
    setFlag(true);
    const ui = await renderPage("tok");

    expect(
      await within(ui).findByRole("heading", { name: "Your documents" }),
    ).toBeTruthy();
    // ⛔ THE ASSERTION THIS TEST'S OWN NAME PROMISES AND A BARE HEADING CHECK
    // WOULD NOT PROVE: a plausible wrong implementation renders the heading
    // with no working Next at all (or a Next pointing somewhere else,
    // e.g. back at itself), and would still pass a check on the heading
    // alone.
    const next = await within(ui).findByRole("button", {
      name: /answer available questions/i,
    });
    expect((next as HTMLButtonElement).disabled).toBe(true);
    expect(
      within(ui).queryByRole("link", { name: /start reviewing/i }),
    ).toBeNull();
  });

  it("offers a re-upload, because a failed parse is answered with a new file", async () => {
    setFlag(true);
    const ui = await renderPage("tok");
    expect(await within(ui).findByText(/send it again/i)).toBeTruthy();
    // The control that answers it is mounted too, not merely described. It
    // MOVED on 16 Sep 2026, from a whole `StatementUploadForm` at the bottom
    // of the page into an "Add more" popover under the failed file's own
    // family group, and this assertion moved with it rather than being
    // dropped: the copy says "send it again BELOW", so a page that renders
    // the instruction with nothing under it to press is the exact failure
    // this test exists to catch.
    expect(
      within(ui).getByRole("button", { name: /add another bank account/i }),
    ).toBeTruthy();
  });

  it("tells the subbie they can close the tab and come back on their link", async () => {
    setFlag(true);
    const ui = await renderPage("tok");
    expect(within(ui).getByText(/close this page/i)).toBeTruthy();
  });

  it("promises the ready text only when the stored mobile is dialable", async () => {
    setFlag(true);
    state.mobile = "07728 327 316";

    const ui = await renderPage("tok");

    expect(
      within(ui).getByText(/we’ll text you when it’s ready/i),
    ).toBeTruthy();
  });

  it("still renders when the optional mobile lookup throws", async () => {
    setFlag(true);
    state.mobileThrows = true;

    const ui = await renderPage("tok");

    expect(within(ui).getByText(/close this page/i)).toBeTruthy();
    expect(
      within(ui).queryByText(/we’ll text you when it’s ready/i),
    ).toBeNull();
  });

  /**
   * Task 8 navigation rule, on this page's own station (`ai_review`). The
   * default fixture (CIS received, one bank batch, nothing categorised yet)
   * already resolves to `ai_review`, which is why every test above renders
   * normally with no redirect — proof the guard leaves the ordinary case
   * alone.
   */
  describe("the step-ahead/step-behind navigation guard", () => {
    it("redirects to the bank step when the position has not reached review yet", async () => {
      setFlag(true);
      // No bank statement sent yet, so the position stays at `bank_documents`
      // — one station behind this page's own `ai_review`.
      state.artefacts = {
        cisDocumentsReceived: true,
        statementBatchCount: 0,
        proposalCount: 0,
        answerCount: 0,
        declarationCount: 0,
      };
      await expect(renderPage("tok")).rejects.toThrow(
        "NEXT_REDIRECT:/upload/tok/documents",
      );
    });

    /**
     * FIX 2, 15 Sep 2026. `recordStationVisit` moved BELOW the redirect check
     * in page.tsx: `redirect()` throws, so recording first (as this page used
     * to) still wrote an `ai_review` visit for a request the guard bounced
     * away — inflating the drop-off metric in the direction that looks like
     * success. Mutation-checked: reverting the call to above the redirect in
     * page.tsx makes this test fail.
     */
    it("records no ai_review station visit when the guard redirects the request away", async () => {
      setFlag(true);
      state.artefacts = {
        cisDocumentsReceived: true,
        statementBatchCount: 0,
        proposalCount: 0,
        answerCount: 0,
        declarationCount: 0,
      };
      await expect(renderPage("tok")).rejects.toThrow("NEXT_REDIRECT");
      expect(recordStationVisit).not.toHaveBeenCalled();
    });

    it("serves the review step when the position has already moved past it", async () => {
      setFlag(true);
      // Answered questions puts the position at `form`, well past
      // `ai_review` — going back to check the review step is legitimate.
      state.artefacts = {
        cisDocumentsReceived: true,
        statementBatchCount: 1,
        proposalCount: 1,
        aiReviewComplete: true,
        answerCount: 1,
        declarationCount: 0,
      };
      const ui = await renderPage("tok");
      expect(redirectMock).not.toHaveBeenCalled();
      expect(
        await within(ui).findByRole("heading", { name: "Your documents" }),
      ).toBeTruthy();
    });
  });

  /**
   * Task 7, 15 Sep 2026: *"These should appear again in the AI Review and
   * Questions steps."* (Gabriel, staging, on the CIS statements hidden from
   * the bank page.) This page mounts `ParseProgressList` with no `showCis`
   * override, so it keeps the component's default of `true`.
   *
   * ⚠️ MOVED HERE 15 Sep 2026 (FIX 8) — it used to sit above the
   * navigation-guard `describe` two blocks up, describing this test from 45
   * lines away with nothing between them naming which test it was about.
   */
  it("renders the CIS statements it holds, unlike the bank step", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        progress: {
          ...readingWithAFailedFile.progress,
          cis: {
            files: [{ name: "cis-april.pdf" }],
            receivedAt: "2026-09-10T09:00:00.000Z",
          },
        },
      }),
    } as Response);
    setFlag(true);

    const ui = await renderPage("tok");

    expect(await within(ui).findByText("cis-april.pdf")).toBeTruthy();
  });
});
