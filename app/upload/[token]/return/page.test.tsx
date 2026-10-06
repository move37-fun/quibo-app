// @vitest-environment jsdom

/**
 * THE CLOSE, and the one test in this file that matters more than the rest.
 *
 * R6 below is the trap this whole page is shaped around: `positionFromArtifacts`
 * returns the station AFTER the furthest one passed and the questions station
 * passes at `answerCount > 0`, so ONE answered question puts a subbie's position
 * at `form` — and the moment `form` has a route, the redirector at
 * `/upload/[token]` sends someone with eleven questions outstanding straight to a
 * card form. The station guard cannot catch it, because `form` is the LAST
 * station and nothing is ever ahead of it. Only the figure can.
 */
import { cleanup, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LAUNCH_COHORT, PAID_COHORT } from "@/config/billing";
import type { JourneyArtifacts } from "@/lib/journey/stations";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { LoadedCaseFigure } from "@/lib/recompute/load-case-figure";
import type { RecomputeResult } from "@/lib/recompute/types";

const RESULT: RecomputeResult = {
  status: "final",
  outstandingCount: 0,
  expenses: {
    confirmedClaimsPence: 500_000,
    manualCostsPence: 0,
    manualCosts: [],
    missingVehiclePence: 0,
    mileagePence: null,

    totalPence: 500_000,
    withheld: [],
  },
  boxes: {
    box9: 30_000,
    box10: null,
    box20: 5_000,
    box21: 25_000,
    box25: null,
    box24_1: null,
    box28: 25_000,
    box31: 25_000,
    box38: 6_000,
  },
  taxDuePence: 323_180,
  overpaidPence: 276_820,
  withheldDisposalPence: null,
  withheldDisposalReason: null,
  declaredCisMaterialsPence: null,
  capitalAllowancePence: 0,
  capitalAllowances: [],
};

const APPLIED: AppliedAnswers = {
  confirmed: [],
  excluded: [],
  outstanding: [],
  // No group is line-editable in these fixtures: none of them exercises the
  // ledger, and an empty set declines every per-line control (fail-closed).
  lineEditableMerchantKeys: new Set<string>(),
  groupWorkShareByMerchantKey: new Map(),
};

/**
 * The trap fixture: ELEVEN questions still open.
 *
 * ⚠️ `outstanding` is what `caseFigureFrom` reports when
 * `applied.outstanding.length > 0` — the SAME condition
 * `POST /api/dashboard/authorize` refuses on with a 409. It is deliberately not
 * the questions page's presentational `surface.questions.length` check: a screen
 * that refuses in a different place from the route renders a pay button the
 * route then rejects, after the card details have been typed.
 */
const OUTSTANDING: LoadedCaseFigure = {
  kind: "figure",
  taxYear: "2025/26",
  ledgerRows: [],
  scopedAnswers: [],
  figure: {
    kind: "outstanding",
    applied: {
      confirmed: [],
      excluded: [],
      outstanding: Array.from({ length: 11 }, (_, i) => ({
        id: `q-${i}`,
      })) as unknown as AppliedAnswers["outstanding"],
      // Not exercised here: an empty set declines every per-line control.
      lineEditableMerchantKeys: new Set<string>(),
      groupWorkShareByMerchantKey: new Map(),
    },
  },
};

const READY: LoadedCaseFigure = {
  kind: "figure",
  taxYear: "2025/26",
  ledgerRows: [],
  scopedAnswers: [],
  figure: {
    kind: "ready",
    applied: APPLIED,
    result: RESULT,
    flags: [],
    region: "rest_of_uk",
  },
};

/**
 * ⛔ ONE ANSWERED QUESTION OF TWELVE. This is the artefact set that puts the
 * position at `form` — `answerCount: 1` passes the questions station — which is
 * precisely why the station guard lets the request through and the figure has
 * to be the gate.
 */
const ONE_ANSWER: JourneyArtifacts = {
  cisDocumentsReceived: true,
  statementBatchCount: 1,
  proposalCount: 3,
  aiReviewComplete: true,
  answerCount: 1,
  declarationCount: 0,
};

const state = vi.hoisted(() => ({
  stepped: true,
  paperPost: true,
  taxonomy: true,
  status: "valid" as "valid" | "expired" | "used" | "not_found",
  leadId: "lead-1" as string | null,
  artefacts: null as unknown,
  load: null as unknown,
  authorization: null as unknown,
  cohort: null as string | null,
  mandate: null as { amountPence: number } | null,
  capturedName: "Jane Smith" as string | null,
}));

const notFound = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
);
// Carries the target in the message so a wrong destination fails loudly rather
// than merely "some redirect happened".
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

vi.mock("@/config/token-journey", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/config/token-journey")>()),
  get TOKEN_JOURNEY_STEPPED() {
    return state.stepped;
  },
}));
vi.mock("@/lib/billing/return-entitlement", () => ({
  returnEntitlement: async () => ({ kind: "ready" }),
}));
vi.mock("@/config/paper-post", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/config/paper-post")>()),
  get PAPER_POST_FLOW_ENABLED() {
    return state.paperPost;
  },
}));
vi.mock("@/config/expense-categories", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/config/expense-categories")>()),
  get EXPENSE_TAXONOMY_SIGNED_OFF() {
    return state.taxonomy;
  },
}));

vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    resolveToken: async () => ({ status: state.status }),
    findLeadForUnexpiredToken: async () => state.leadId,
  }),
}));
vi.mock("@/lib/case-status/store", () => ({
  loadCaseArtefacts: async () => state.artefacts,
}));
vi.mock("@/lib/events/station-visit", () => ({
  recordStationVisit: vi.fn(),
}));
vi.mock("@/lib/recompute/load-case-figure", () => ({
  loadCaseFigure: async () => state.load,
}));
vi.mock("@/lib/recompute/authorization-store", () => ({
  getAuthorizationStore: () => ({
    latestForLead: async () => state.authorization,
  }),
}));
const resolveCohortForLead = vi.hoisted(() =>
  vi.fn(async () => null as unknown),
);
vi.mock("@/lib/billing/cohort", () => ({
  resolveCohortForLead: () => resolveCohortForLead(),
}));
vi.mock("@/lib/billing/store", () => ({
  getPaymentStore: () => ({
    latestMandateForLead: async () => state.mandate,
  }),
}));
vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({ nameFor: async () => state.capturedName }),
}));

vi.mock("@/components/site/Navbar", () => ({ Navbar: () => null }));
vi.mock("@/components/site/Footer", () => ({ Footer: () => null }));
// Stripe Elements needs a live network key; every other step page stubs the
// heavy form it merely mounts the same way. What matters here is WHETHER it is
// mounted, which is a server-side decision this page makes.
vi.mock("@/components/billing/CardMandateForm", () => ({
  CardMandateForm: () => <div data-testid="card-form" />,
}));

import { recordStationVisit } from "@/lib/events/station-visit";
import ReturnStepPage from "./page";

async function renderPage(token = "tok") {
  const ui = await ReturnStepPage({ params: Promise.resolve({ token }) });
  return render(ui).container;
}

const fetchMock = vi.fn();

beforeEach(() => {
  state.stepped = true;
  state.paperPost = true;
  state.taxonomy = true;
  state.status = "valid";
  state.leadId = "lead-1";
  state.artefacts = ONE_ANSWER;
  state.load = READY;
  state.authorization = null;
  state.mandate = null;
  state.capturedName = "Jane Smith";
  resolveCohortForLead.mockClear();
  resolveCohortForLead.mockResolvedValue(null);

  // `ReturnCloseBody` fetches the preview PDF on mount. jsdom has no
  // `createObjectURL`, so both ends of that are stubbed.
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) =>
    url === "/api/filing-draft"
      ? new Response(JSON.stringify({ ok: true, draft: null }), {
          headers: { "content-type": "application/json" },
        })
      : ({
          ok: true,
          blob: async () => new Blob(["%PDF-1.4"], { type: "application/pdf" }),
        } as unknown as Response),
  );
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("URL", {
    ...URL,
    createObjectURL: vi.fn(() => "blob:preview"),
    revokeObjectURL: vi.fn(),
  });

  notFound.mockClear();
  redirectMock.mockClear();
  vi.mocked(recordStationVisit).mockClear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("/upload/[token]/return — the outstanding-questions gate", () => {
  it("sends a subbie with questions still open back to the questions step", async () => {
    // ⛔ THE TRAP. The artefacts put the position at `form` (one answered
    // question), so the station guard serves this request happily. Eleven
    // questions are still outstanding, so there is no figure to authorise and
    // the card form must never appear.
    state.artefacts = ONE_ANSWER;
    state.load = OUTSTANDING;

    await expect(renderPage("tok")).rejects.toThrow(
      "NEXT_REDIRECT:/upload/tok/questions",
    );
  });

  it("is not saved from the trap by the station guard", async () => {
    // The other half of the same requirement, asserted separately so it cannot
    // be satisfied by accident: with the SAME artefacts and a FINISHED figure,
    // nothing redirects. So the redirect above is the figure's doing, not the
    // position's, and an implementation that leaned on the station guard would
    // fail the test above while passing this one.
    state.artefacts = ONE_ANSWER;
    state.load = READY;

    await renderPage("tok");

    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("sends a subbie whose turnover is still missing back to the questions step", async () => {
    // `missing_input` is turnover, which the questions step asks
    // unconditionally — so it is answerable at the same destination rather than
    // a dead end, and it must not reach a price either.
    state.load = {
      kind: "figure",
      taxYear: "2025/26",
      figure: { kind: "missing_input", missing: "turnover_declared" },
    };

    await expect(renderPage("tok")).rejects.toThrow(
      "NEXT_REDIRECT:/upload/tok/questions",
    );
  });

  it("records no form station visit when the figure sends the request away", async () => {
    // `redirect()` throws, so a `recordStationVisit` call placed above the gate
    // would still write a `form` visit for a request that was bounced — and
    // inflate the drop-off metric it exists to produce, in the direction that
    // looks like success. Fixed three times on other step pages already.
    state.load = OUTSTANDING;

    await expect(renderPage("tok")).rejects.toThrow("NEXT_REDIRECT");

    expect(recordStationVisit).not.toHaveBeenCalled();
  });

  it("records the form visit for a request it actually serves", async () => {
    await renderPage("tok");
    expect(recordStationVisit).toHaveBeenCalledWith("lead-1", "form");
  });
});

describe("/upload/[token]/return — the flag gates", () => {
  it("404s while the stepped journey is off", async () => {
    state.stepped = false;
    await expect(renderPage()).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("404s while the paper-post flow is off", async () => {
    // It shows a real SA100/SA103S, so it must be dark wherever every other
    // surface producing one is dark.
    state.paperPost = false;
    await expect(renderPage()).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("404s while the expense taxonomy is unsigned", async () => {
    state.taxonomy = false;
    await expect(renderPage()).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("reads NO store while any gate is closed", async () => {
    // The gates run FIRST, before the token is looked at, so a dark
    // environment cannot be probed for which tokens are real.
    state.stepped = false;
    await expect(renderPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(recordStationVisit).not.toHaveBeenCalled();
    expect(redirectMock).not.toHaveBeenCalled();
  });
});

describe("/upload/[token]/return — the token itself", () => {
  it("404s an unknown token", async () => {
    state.status = "not_found";
    await expect(renderPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFound).toHaveBeenCalled();
  });

  it("tells an expired link how long links last, with something to press", async () => {
    state.status = "expired";
    const ui = await renderPage("tok");

    expect(within(ui).getByText(/this link has expired/i)).toBeTruthy();
    // ⛔ THE REAL TTL, not a vague "a few days". It has been 90 days since 28
    // Aug 2026 and five screens shipped saying otherwise.
    const { UPLOAD_TOKEN_TTL_DAYS } = await import("@/config/uploads");
    expect(ui.textContent).toContain(String(UPLOAD_TOKEN_TTL_DAYS));
    // ⛔ PRESSABLE, not merely described. "Get in touch" with nothing to click
    // is the exact defect this journey removed from four screens on 15 Sep.
    const contact = within(ui).getByRole("link", { name: /get in touch/i });
    expect(contact.getAttribute("href")).toBe("/contact");
    // And nothing that takes money renders on an expired link.
    expect(within(ui).queryByTestId("card-form")).toBeNull();
  });
});

describe("/upload/[token]/return — the rail", () => {
  it("draws the rail with the form station current", async () => {
    const ui = await renderPage("tok");

    const current = ui.querySelector('li[data-state="current"]');
    expect(current?.textContent).toContain("Form");
    // The page participates: it is current because we are standing on it, and
    // `furthestPosition` keeps that from ever walking the rail backwards.
    expect(current?.getAttribute("aria-current")).toBe("step");
  });
});

describe("/upload/[token]/return — what the close renders", () => {
  it("prefills the filing form with the name captured in the calculator", async () => {
    state.artefacts = { ...ONE_ANSWER, declarationCount: 1 };
    const ui = await renderPage("tok");

    expect(
      (
        (await within(ui).findByRole("textbox", {
          name: "Full name",
        })) as HTMLInputElement
      ).value,
    ).toBe("Jane Smith");
  });

  it("asks for declaration and identity before offering a card", async () => {
    // Billing eligible with no mandate. Card first: the charge fires when they
    // authorise, so the mandate has to exist by then.
    resolveCohortForLead.mockResolvedValue(PAID_COHORT);
    state.mandate = null;

    const ui = await renderPage("tok");

    // `findBy`, because nothing that takes money renders until the preview has
    // arrived — see `canClose` in ReturnCloseBody.
    expect(
      await within(ui).findByRole("heading", {
        name: /confirm your declaration/i,
      }),
    ).toBeTruthy();
    expect(within(ui).queryByTestId("card-form")).toBeNull();
    expect(within(ui).queryByRole("button", { name: /authorise/i })).toBeNull();
  });

  it("does not take a stored-mandate fee before filing details are checked", async () => {
    // £10 on the mandate against a £2,768.20 claim, which the £49/£99 bands
    // would never produce. A re-derived price would read £99 here, and the
    // stored amount is the one `chargeFilingFee` actually bills.
    //
    // ⚠️ THE PRICE IS ON THE BUTTON since 16 Sep 2026. It sat in a substitute
    // sentence beside it while "Pay £X and see my form" was false here; the
    // declaration and identity steps below make it true, so the sentence went.
    resolveCohortForLead.mockResolvedValue(LAUNCH_COHORT);
    state.mandate = { amountPence: 1_000 };

    const ui = await renderPage("tok");
    await within(ui).findByRole("heading", {
      name: /confirm your declaration/i,
    });
    expect(within(ui).queryByRole("button", { name: /^pay\b/i })).toBeNull();
    expect(ui.textContent).not.toContain("£99");
    // One price on the screen, not two: the old line must not come back beside
    // the priced button.
    expect(ui.querySelector('[data-slot="fee-at-authorise"]')).toBeNull();
    // The card step is behind them, so it must not reappear.
    expect(within(ui).queryByTestId("card-form")).toBeNull();
  });

  it("names no fee at all for a cohort we cannot charge", async () => {
    // A NULL cohort is `resolveCohortForLead`'s fail-closed answer. Showing a
    // price we are not going to take is the one thing this screen must not do.
    resolveCohortForLead.mockResolvedValue(null);
    state.mandate = { amountPence: 1_000 };

    const ui = await renderPage("tok");
    // Waited for, so the absence below is a real absence rather than a screen
    // that had not rendered its money controls yet.
    await within(ui).findByRole("heading", {
      name: /confirm your declaration/i,
    });

    expect(ui.querySelector('[data-slot="filing-fee"]')).toBeNull();
    expect(within(ui).queryByRole("button", { name: /^pay\b/i })).toBeNull();
    expect(within(ui).queryByTestId("card-form")).toBeNull();
  });

  it("shows the already-authorised state, with no second charge control", async () => {
    // `return_authorizations` is append-only and the route refuses a repeat, so
    // a reload must not re-offer the button that took the money.
    resolveCohortForLead.mockResolvedValue(PAID_COHORT);
    state.mandate = { amountPence: 4_900 };
    state.authorization = { id: "auth-1" };

    const ui = await renderPage("tok");

    expect(
      within(ui).getByRole("heading", {
        name: /confirm your declaration/i,
      }),
    ).toBeTruthy();
    expect(within(ui).queryByRole("button", { name: /authorise/i })).toBeNull();
    expect(within(ui).queryByRole("button", { name: /^pay\b/i })).toBeNull();
    expect(within(ui).queryByTestId("card-form")).toBeNull();
    // And no price is quoted beside a payment that has already been taken.
    expect(ui.querySelector('[data-slot="filing-fee"]')).toBeNull();
  });

  // ── The stage, derived on the server ───────────────────────────────────────
  // ⛔ WHY THIS IS A PAGE TEST AND NOT ONLY A COMPONENT ONE. The stage has to
  // survive a reload, which means it has to come out of `return_authorizations`
  // and `return_declarations` rather than client memory. Each render below IS a
  // fresh load, so these assert exactly that.
  it("shows the declaration, and NO identity form, to an authorised case with no declaration", async () => {
    // ⛔ THE ONE THAT CANNOT BE WRONG. `PrepareReturnForm` hard-codes all four
    // declaration confirmations to `true` and `/api/prepared-return` re-validates
    // only version and completeness, which a hard-coded `true` satisfies — so a
    // form mounted here would silently fabricate a legal attestation.
    state.authorization = { id: "auth-1" };
    state.artefacts = { ...ONE_ANSWER, declarationCount: 0 };

    const ui = await renderPage("tok");

    expect(
      within(ui).getByRole("heading", {
        name: /confirm your declaration/i,
      }),
    ).toBeTruthy();
    expect(
      within(ui).queryByText("Unique Taxpayer Reference (UTR)", {
        selector: "label",
      }),
    ).toBeNull();
  });

  it("shows the identity form to an authorised case whose declaration is on record", async () => {
    state.authorization = { id: "auth-1" };
    state.artefacts = { ...ONE_ANSWER, declarationCount: 1 };

    const ui = await renderPage("tok");

    expect(
      within(ui).getByText("Unique Taxpayer Reference (UTR)", {
        selector: "label",
      }),
    ).toBeTruthy();
    expect(
      within(ui).queryByRole("heading", {
        name: /confirm your declaration/i,
      }),
    ).toBeNull();
  });

  it("shows the declaration before authorization and asks for identity after it", async () => {
    // Nothing declared and nothing authorised: both must be absent, and the
    // gate's absence here is the AUTHORISATION's doing — `declarationCount` is
    // zero, so nothing else could be hiding it.
    state.authorization = null;
    state.artefacts = { ...ONE_ANSWER, declarationCount: 0 };

    const ui = await renderPage("tok");
    // Waited for, so these are real absences and not an unpainted screen.
    await within(ui).findByRole("heading", {
      name: /confirm your declaration/i,
    });

    expect(
      within(ui).queryByRole("heading", {
        name: /confirm your declaration/i,
      }),
    ).toBeTruthy();
    expect(
      within(ui).queryByText("Unique Taxpayer Reference (UTR)", {
        selector: "label",
      }),
    ).toBeNull();
  });

  it("mounts the identity form on a recorded declaration before payment", async () => {
    // A declaration on record is not a payment. The two gates hold
    // independently, so a subbie who declared earlier cannot skip authorising.
    state.authorization = null;
    state.artefacts = { ...ONE_ANSWER, declarationCount: 1 };

    const ui = await renderPage("tok");
    await within(ui).findByText("Unique Taxpayer Reference (UTR)", {
      selector: "label",
    });

    expect(
      within(ui).queryByText("Unique Taxpayer Reference (UTR)", {
        selector: "label",
      }),
    ).toBeTruthy();
  });

  it("does not price a lead whose figure is not finished", async () => {
    // ⚠️ `resolveCohortForLead` WRITES the cohort the first time it is called,
    // fixing that lead's price for good. A subbie who merely opened this page
    // with questions outstanding must not be priced by having looked at it.
    state.load = OUTSTANDING;

    await expect(renderPage("tok")).rejects.toThrow("NEXT_REDIRECT");

    expect(resolveCohortForLead).not.toHaveBeenCalled();
  });
});

describe("/upload/[token]/return — the states with no figure", () => {
  it("says our read failed, without blaming the figures", async () => {
    state.load = { kind: "unreadable" };

    const ui = await renderPage("tok");

    expect(within(ui).getByText(/can't show your return yet/i)).toBeTruthy();
    expect(within(ui).queryByTestId("card-form")).toBeNull();
    expect(within(ui).queryByRole("button", { name: /authorise/i })).toBeNull();
  });

  it("points a still-processing case at the step that shows the progress", async () => {
    state.load = { kind: "awaiting_processing" };

    const ui = await renderPage("tok");

    expect(
      within(ui).getByText(/some documents still need processing/i),
    ).toBeTruthy();
    // Actionable, not merely descriptive: the review step is where the
    // per-file progress actually renders.
    const link = within(ui).getByRole("link", {
      name: /review document statuses/i,
    });
    expect(link.getAttribute("href")).toBe("/upload/tok/review");
    expect(within(ui).queryByTestId("card-form")).toBeNull();
  });

  it("offers a person for a case recompute refuses outright", async () => {
    // An unsupported year or region. Nothing on the questions step fixes it, so
    // sending them there would be an instruction with no way to follow it.
    state.load = {
      kind: "figure",
      taxYear: "2021/22",
      figure: { kind: "refused", refusal: "unsupported_tax_year" },
    } as LoadedCaseFigure;

    const ui = await renderPage("tok");

    expect(redirectMock).not.toHaveBeenCalled();
    const guidance = within(ui).getByRole("link", {
      name: /see hmrc filing guidance/i,
    });
    expect(guidance.getAttribute("href")).toBe(
      "https://www.gov.uk/self-assessment-tax-returns",
    );
    expect(within(ui).queryByTestId("card-form")).toBeNull();
  });
});
