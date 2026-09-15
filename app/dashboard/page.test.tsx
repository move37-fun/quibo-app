// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Profile } from "@/lib/admin/session";
import type { AdoptableCase } from "@/lib/live-questions/adopt";
import type { MethodLock, Vehicle } from "@/lib/live-questions/method-lock";
import type { Answer } from "@/lib/live-questions/types";

/**
 * Critical 1 fix: before this, the overview always rendered
 * `proposalCount={0}` / `outstanding={[]}`, hard-coded, so a real customer
 * with a categorised batch had no route into `/dashboard/questions` at all —
 * `CaseOverview`'s own comment calls its CTA "THE ONLY route into the
 * question runner", and that CTA only renders when `proposalCount > 0`.
 *
 * These tests use the REAL `CaseOverview` and `MissingMerchantsNotice`
 * (unlike app/dashboard/questions/page.test.tsx's mocked `LiveQuestionsFlow`)
 * because the property under test IS their rendered output — whether the
 * overview's question count and link agree with what the runner would
 * actually show, not just whether some props were passed.
 */
const flags = vi.hoisted(() => ({
  customerDashboardEnabled: true,
  taxonomySignedOff: true,
}));
vi.mock("@/config/customer-dashboard", () => ({
  get CUSTOMER_DASHBOARD_ENABLED() {
    return flags.customerDashboardEnabled;
  },
}));
// N2: this page now mirrors the questions page's own EXPENSE_TAXONOMY_SIGNED_OFF
// gate, so if the CTA it renders is ever offered while that flag is re-closed
// for a re-sign-off, this page must refuse too rather than link into a 404.
vi.mock("@/config/expense-categories", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/config/expense-categories")>();
  return {
    ...actual,
    get EXPENSE_TAXONOMY_SIGNED_OFF() {
      return flags.taxonomySignedOff;
    },
  };
});

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));

const getCurrentProfile = vi.fn(
  async (): Promise<Profile | null> => ({
    id: "profile-1",
    email: "subbie@example.com",
    role: "user",
    display_name: null,
    avatar_url: null,
  }),
);
/**
 * The page now gates through requireCustomerSession, which resolves the profile
 * AND the MFA assurance level. This stub keeps `getCurrentProfile` as the knob
 * every test below already drives, and reproduces only the signed-out redirect
 * — the MFA decisions are asserted where they live, in
 * lib/auth/customer-session.test.ts.
 */
vi.mock("@/lib/auth/customer-session", () => ({
  requireCustomerSession: async () => {
    const profile = await getCurrentProfile();
    if (!profile) {
      const { redirect } = await import("next/navigation");
      redirect("/login");
    }
    return profile;
  },
}));

const findAdoptableCases = vi.fn(
  async (_email: string): Promise<AdoptableCase[]> => [],
);
vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: (email: string) => findAdoptableCases(email),
}));

const listAnswers = vi.fn(async (_leadId: string): Promise<Answer[]> => []);
const listMethodLocks = vi.fn(
  async (_profileId: string): Promise<MethodLock[]> => [],
);
const listVehicles = vi.fn(
  async (_profileId: string): Promise<Vehicle[]> => [],
);
/**
 * The overview counts questions over SCOPE-FILTERED answers, exactly as the
 * questions page does, so it reads this too. Empty by default (no answer here
 * is group-scoped); `null` would mean a failed read, which the page refuses.
 */
const listAnswerScopes = vi.fn(
  async (_leadId: string): Promise<ReadonlyMap<string, string | null> | null> =>
    new Map(),
);
vi.mock("@/lib/live-questions/store", () => ({
  getLiveQuestionStore: () => ({
    listAnswers: (leadId: string) => listAnswers(leadId),
    listAnswerScopes: (leadId: string) => listAnswerScopes(leadId),
    listMethodLocks: (profileId: string) => listMethodLocks(profileId),
    listVehicles: (profileId: string) => listVehicles(profileId),
  }),
}));

const loadCaseProposals = vi.fn();
vi.mock("@/lib/live-questions/case-proposals", () => ({
  loadCaseProposals: (leadId: string) => loadCaseProposals(leadId),
}));

// The artefact that says the customer has already approved their figure. Null
// by default — the state every other test in this file is in.
const latestForLead = vi.fn().mockResolvedValue(null);
vi.mock("@/lib/recompute/authorization-store", () => ({
  getAuthorizationStore: () => ({
    latestForLead: (leadId: string) => latestForLead(leadId),
  }),
}));

import { asProposal } from "@/lib/expense-categorize/types";
import { scopeDigest } from "@/lib/expense-form/scope";
import DashboardPage from "./page";

const proposal = asProposal({
  group: {
    merchantKey: "screwfix",
    exampleDescription: "SCREWFIX 123",
    lines: [
      { date: "2026-01-01", description: "SCREWFIX 123", moneyOutPence: 5000 },
    ],
    totalPence: 5000,
  },
  outcome: {
    kind: "proposed",
    category: "tools_and_equipment",
    confidence: "high",
    reason: "Builders' merchant.",
  },
});

beforeEach(() => {
  flags.customerDashboardEnabled = true;
  flags.taxonomySignedOff = true;
  getCurrentProfile.mockClear();
  findAdoptableCases.mockReset().mockResolvedValue([
    {
      leadId: "lead-1",
      taxYear: "2025/26",
      taxRegion: null,
      maskedName: "J*** S****",
      capturedAt: "2026-01-01T00:00:00.000Z",
    },
  ]);
  listAnswers.mockReset().mockResolvedValue([]);
  listAnswerScopes.mockReset().mockResolvedValue(new Map());
  listMethodLocks.mockReset().mockResolvedValue([]);
  listVehicles.mockReset().mockResolvedValue([]);
  loadCaseProposals.mockReset();
});

afterEach(cleanup);

describe("/dashboard", () => {
  it("404s while the customer dashboard is dark", async () => {
    flags.customerDashboardEnabled = false;
    await expect(
      DashboardPage({ searchParams: Promise.resolve({}) }),
    ).rejects.toThrow("NEXT_NOT_FOUND");
    expect(getCurrentProfile).not.toHaveBeenCalled();
  });

  it("404s when the expense taxonomy is not signed off", async () => {
    // N2: must agree with app/dashboard/questions/page.tsx's own gate — this
    // page's CTA now links straight into that one.
    flags.taxonomySignedOff = false;
    await expect(
      DashboardPage({ searchParams: Promise.resolve({}) }),
    ).rejects.toThrow("NEXT_NOT_FOUND");
    expect(getCurrentProfile).not.toHaveBeenCalled();
  });

  it("redirects to /login when there is no session", async () => {
    getCurrentProfile.mockResolvedValueOnce(null);
    await expect(
      DashboardPage({ searchParams: Promise.resolve({}) }),
    ).rejects.toThrow("NEXT_REDIRECT:/login");
  });

  it("renders a retry card, never a false 'still reading' state, when proposals are unavailable", async () => {
    loadCaseProposals.mockResolvedValue({ kind: "unavailable" });
    const element = await DashboardPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    render(element);
    expect(screen.getByText(/can.t load your case right now/i)).toBeTruthy();
    expect(screen.queryByText(/still reading your statements/i)).toBeNull();
    expect(loadCaseProposals).toHaveBeenCalledWith("lead-1");
  });

  it("N1 FIX: shows the CTA for the unconditional question even when nothing is categorised yet", async () => {
    // buildQuestions asks turnover_declared (among others) unconditionally,
    // with ZERO proposals (lib/live-questions/questions.ts) — before the fix,
    // CaseOverview hid the CTA whenever proposalCount === 0, so a real
    // customer with an uncategorised (or clean) statement — every customer,
    // while EXPENSE_CATEGORIZE_ENABLED defaults off — was told there was
    // nothing to answer while these questions sat unreachable.
    loadCaseProposals.mockResolvedValue({ kind: "none" });
    const element = await DashboardPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    render(element);
    // FOUR unconditional questions with zero proposals: turnover_declared,
    // cis_materials_declared, disposal_proceeds and — since 2026-08-25 —
    // vehicle_roster. (use_of_home_hours left this unconditional set on 8 Sep
    // 2026 — see questions.ts — and is now reached through "Anything else?".)
    // None of the four can be answered by a bank line: a sale is money IN, so
    // the categoriser never sees it; the CIS materials figure is on paper we
    // never read; and a vehicle bought or run in cash leaves no merchant group
    // at all, which is exactly why the roster stopped being gated on
    // categorised motor spend.
    expect(screen.getByText(/4 questions waiting for you/i)).toBeTruthy();
    expect(screen.queryByText(/still reading your statements/i)).toBeNull();
    const link = screen.getByRole("link", { name: /answer them now/i });
    expect(link.getAttribute("href")).toBe("/dashboard/questions?case=lead-1");
  });

  it("shows 'still reading' with no CTA only once the unconditional question is itself answered", async () => {
    // The genuine "nothing categorised AND nothing outstanding" state: BOTH
    // unconditional questions answered, so buildQuestions([], answers, null)
    // returns [], proposalCount === 0 && outstanding.length === 0, and the page
    // correctly has nothing to offer. `hoursPerMonth: 10` is below the 25-hour
    // floor, so use_of_home_months is not asked either.
    listAnswers.mockResolvedValue([
      {
        questionId: "use_of_home_hours",
        kind: "use_of_home_hours",
        hoursPerMonth: 10,
      },
      {
        questionId: "turnover_declared",
        kind: "turnover_declared",
        turnoverPence: 3_000_000,
        cisDeductedPence: 600_000,
      },
      // Unconditional too — zero is the "sold nothing" answer.
      {
        questionId: "disposal_proceeds",
        kind: "disposal_proceeds",
        proceedsPence: 0,
      },
      // Unconditional too: asked of everyone precisely so we can tell them we
      // do NOT treat the CIS materials figure as a cost. Zero is "none on my
      // statements", and without it the case never reaches a final figure.
      {
        questionId: "cis_materials_declared",
        kind: "cis_materials_declared",
        materialsPence: 0,
      },
      // Unconditional since 2026-08-25: an EMPTY roster is the "no vehicle"
      // answer. Nothing in a bank statement reveals a vehicle bought or run
      // in cash, so it is asked of everyone rather than only of a case with
      // categorised motor spend.
      {
        questionId: "vehicle_roster",
        kind: "vehicle_roster",
        vehicles: [],
      },
    ]);
    loadCaseProposals.mockResolvedValue({ kind: "none" });
    const element = await DashboardPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    render(element);
    expect(screen.getByText(/still reading your statements/i)).toBeTruthy();
    expect(screen.queryByText(/answer them now/i)).toBeNull();
  });

  it("offers the unconditional questions while statements are still being processed — and the runner honours it", async () => {
    // The state EVERY new Facebook lead occupies: a batch is uploaded but not
    // yet parsed/categorised, so loadCaseProposals says `awaiting_processing`.
    //
    // This page deliberately does NOT special-case that — `proposals` falls
    // through to [] and buildQuestions asks the four unconditional questions,
    // none of which derives from a proposal. The invariant documented on this
    // page (the count and the runner it links to must never disagree) is held
    // on the OTHER side: app/dashboard/questions/page.tsx renders the runner in
    // this state too, withholding only the authorisation control. Its own test
    // ("STILL ASKS the unconditional questions…") is the matching half of this
    // one; changing either without the other reopens the dead-end link.
    loadCaseProposals.mockResolvedValue({ kind: "awaiting_processing" });
    const element = await DashboardPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    render(element);
    expect(screen.getByText(/4 questions waiting for you/i)).toBeTruthy();
    const link = screen.getByRole("link", { name: /answer them now/i });
    expect(link.getAttribute("href")).toBe("/dashboard/questions?case=lead-1");
  });

  it("THE FIX: links to the question runner, with a matching count, when real proposals exist", async () => {
    // The exact bug: before this fix the overview never reached this branch
    // regardless of what loadCaseProposals returned, so a customer had no
    // way to discover /dashboard/questions existed.
    loadCaseProposals.mockResolvedValue({
      kind: "ready",
      proposals: [proposal],
      missingMerchantKeys: [],
    });
    const element = await DashboardPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    render(element);
    // buildQuestions([proposal], [], null) => confirm_batch +
    // turnover_declared + cis_materials_declared + disposal_proceeds +
    // vehicle_roster = 5. The roster joined the unconditional set on
    // 2026-08-25; this proposal is a builders' merchant, so there is no motor
    // spend and the roster is offered with a way out. (use_of_home_hours left
    // the unconditional set on 8 Sep 2026 — see questions.ts.)
    expect(screen.getByText(/5 questions waiting for you/i)).toBeTruthy();
    const link = screen.getByRole("link", { name: /answer them now/i });
    expect(link.getAttribute("href")).toBe("/dashboard/questions?case=lead-1");
  });

  it("sends an all-answered case on to check its figure, never to a dead end", async () => {
    listAnswers.mockResolvedValue([
      {
        questionId: "confirm_batch:screwfix",
        kind: "confirm_batch",
        accepted: true,
        category: null,
      },
      {
        questionId: "use_of_home_hours",
        kind: "use_of_home_hours",
        hoursPerMonth: 10,
      },
      {
        questionId: "turnover_declared",
        kind: "turnover_declared",
        turnoverPence: 3_000_000,
        cisDeductedPence: 600_000,
      },
      // Unconditional too — zero is the "sold nothing" answer.
      {
        questionId: "disposal_proceeds",
        kind: "disposal_proceeds",
        proceedsPence: 0,
      },
      // Unconditional too: asked of everyone precisely so we can tell them we
      // do NOT treat the CIS materials figure as a cost. Zero is "none on my
      // statements", and without it the case never reaches a final figure.
      {
        questionId: "cis_materials_declared",
        kind: "cis_materials_declared",
        materialsPence: 0,
      },
      // Unconditional since 2026-08-25: an EMPTY roster is the "no vehicle"
      // answer. Nothing in a bank statement reveals a vehicle bought or run
      // in cash, so it is asked of everyone rather than only of a case with
      // categorised motor spend.
      {
        questionId: "vehicle_roster",
        kind: "vehicle_roster",
        vehicles: [],
      },
    ]);
    loadCaseProposals.mockResolvedValue({
      kind: "ready",
      proposals: [proposal],
      missingMerchantKeys: [],
    });
    const element = await DashboardPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    render(element);
    // WAS "all done" with no link — and the estimate, the card form and the
    // authorise button all live behind /dashboard/questions, so that state
    // stranded a customer one click from their own figure.
    expect(screen.getByText(/ready to check/i)).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: /check my figure/i })
        .getAttribute("href"),
    ).toBe("/dashboard/questions?case=lead-1");
  });

  it("still counts a group whose answer a later upload has outgrown", async () => {
    // ⚠️ THE TWO SCREENS MUST NOT DISAGREE, and this card is the ONLY route
    // into /dashboard/questions. That page drops any answer a later upload has
    // outgrown before counting, so counting here over the raw list would say
    // "ready to check" (nothing outstanding) while the questions page re-asked
    // the widened group — with no link to reach it.
    listAnswers.mockResolvedValue([
      {
        questionId: "confirm_batch:screwfix",
        kind: "confirm_batch",
        accepted: true,
        category: null,
      },
      {
        questionId: "turnover_declared",
        kind: "turnover_declared",
        turnoverPence: 3_000_000,
        cisDeductedPence: 600_000,
      },
      {
        questionId: "disposal_proceeds",
        kind: "disposal_proceeds",
        proceedsPence: 0,
      },
      {
        questionId: "cis_materials_declared",
        kind: "cis_materials_declared",
        materialsPence: 0,
      },
      { questionId: "vehicle_roster", kind: "vehicle_roster", vehicles: [] },
    ]);
    // Recorded about a line that is NOT in `proposal`'s current group.
    listAnswerScopes.mockResolvedValue(
      new Map([["confirm_batch:screwfix", scopeDigest(["an-older-line"])]]),
    );
    loadCaseProposals.mockResolvedValue({
      kind: "ready",
      proposals: [proposal],
      missingMerchantKeys: [],
    });

    const element = await DashboardPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    render(element);

    // One question waiting — the re-asked group — rather than "ready to check".
    expect(screen.getByText(/1 question waiting for you/i)).toBeTruthy();
    expect(screen.queryByText(/ready to check/i)).toBeNull();
  });

  it("refuses with a retry card when the answer scopes cannot be read", async () => {
    // `null` is a failed read, not "no answer has a scope": counting every
    // answer as current is what would offer a figure covering spend the
    // customer has never seen.
    listAnswerScopes.mockResolvedValue(null);
    loadCaseProposals.mockResolvedValue({
      kind: "ready",
      proposals: [proposal],
      missingMerchantKeys: [],
    });

    const element = await DashboardPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    render(element);

    expect(screen.getByText(/can.t load your case right now/i)).toBeTruthy();
  });

  it("surfaces missingMerchantKeys above the overview rather than dropping them", async () => {
    // Same silent-loss shape as the questions page: a merchant that
    // categorise attempted but couldn't turn into a usable Proposal must not
    // be the only thing this page says.
    listAnswers.mockResolvedValue([
      {
        questionId: "confirm_batch:screwfix",
        kind: "confirm_batch",
        accepted: true,
        category: null,
      },
      {
        questionId: "use_of_home_hours",
        kind: "use_of_home_hours",
        hoursPerMonth: 10,
      },
      {
        questionId: "turnover_declared",
        kind: "turnover_declared",
        turnoverPence: 3_000_000,
        cisDeductedPence: 600_000,
      },
      // Unconditional too — zero is the "sold nothing" answer.
      {
        questionId: "disposal_proceeds",
        kind: "disposal_proceeds",
        proceedsPence: 0,
      },
      // Unconditional too: asked of everyone precisely so we can tell them we
      // do NOT treat the CIS materials figure as a cost. Zero is "none on my
      // statements", and without it the case never reaches a final figure.
      {
        questionId: "cis_materials_declared",
        kind: "cis_materials_declared",
        materialsPence: 0,
      },
      // Unconditional since 2026-08-25: an EMPTY roster is the "no vehicle"
      // answer. Nothing in a bank statement reveals a vehicle bought or run
      // in cash, so it is asked of everyone rather than only of a case with
      // categorised motor spend.
      {
        questionId: "vehicle_roster",
        kind: "vehicle_roster",
        vehicles: [],
      },
    ]);
    loadCaseProposals.mockResolvedValue({
      kind: "ready",
      proposals: [proposal],
      missingMerchantKeys: ["cash-withdrawal-x"],
    });
    const element = await DashboardPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    render(element);
    expect(screen.getByText(/ready to check/i)).toBeTruthy();
    expect(screen.getByText(/couldn.t place 1 business\b/i)).toBeTruthy();
  });

  // THE BREAK THIS CLOSES: no /dashboard page mounted the upload form in any
  // form, so a signed-in customer had nowhere to send statements — the journey
  // stopped at its second step. The other two doors cannot serve them: the
  // session door needs the anonymous calculator session a returning visitor no
  // longer has, and the token door needs a staff-minted link.
  it("gives a signed-in customer somewhere to send their statements", async () => {
    // Rendered regardless of case state — batches are many-per-lead, so there is
    // no "already uploaded" state to hide it behind. `none` is the state a brand
    // new customer is in, and precisely when they most need this.
    loadCaseProposals.mockResolvedValue({ kind: "none" });
    const element = await DashboardPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    const { container } = render(element);
    // The control itself, not the heading: the claim is that a real upload
    // surface is mounted, and the heading text appears in both the card and the
    // form beneath it.
    expect(container.querySelector('input[type="file"]')).toBeTruthy();
  });

  it("gives an unmatched email BOTH routes it names, not just one", async () => {
    // This card carries two different instructions, for two different people.
    // "Check what you're owed" was built for the second (nobody has started a
    // claim). The first, for a subbie whose details we already hold under
    // another address, said "get in touch" and had nothing to press, which is
    // the same dead end this card's own comment says it exists to fix ("no
    // link, no form and no mailto"). Only half of it was ever built.
    findAdoptableCases.mockResolvedValue([]);
    const element = await DashboardPage({
      searchParams: Promise.resolve({}),
    });
    const { container } = render(element);

    expect(container.querySelector('a[href="/contact"]')).toBeTruthy();
    expect(container.querySelector('a[href="/#trades"]')).toBeTruthy();
  });

  it("points an AUTHORISED case at its prepared return, from the artefact", async () => {
    // The break this closes: /dashboard/return's only link lived in
    // AuthorizationFlow's in-memory `state === "done"`, so a customer who
    // authorised and closed the tab could never reach their return again.
    // Reading `return_authorizations` instead makes it survive a reload.
    latestForLead.mockResolvedValue({
      taxYear: "2025/26",
      taxRegion: "rest_of_uk",
      box9: 30_000,
      box20: 5_000,
      box38: 6_000,
    });
    listAnswers.mockResolvedValue([
      {
        questionId: "confirm_batch:screwfix",
        kind: "confirm_batch",
        accepted: true,
        category: null,
      },
      {
        questionId: "use_of_home_hours",
        kind: "use_of_home_hours",
        hoursPerMonth: 10,
      },
      {
        questionId: "turnover_declared",
        kind: "turnover_declared",
        turnoverPence: 3_000_000,
        cisDeductedPence: 600_000,
      },
      {
        questionId: "disposal_proceeds",
        kind: "disposal_proceeds",
        proceedsPence: 0,
      },
      {
        questionId: "cis_materials_declared",
        kind: "cis_materials_declared",
        materialsPence: 0,
      },
      // Unconditional since 2026-08-25: an EMPTY roster is the "no vehicle"
      // answer. Nothing in a bank statement reveals a vehicle bought or run
      // in cash, so it is asked of everyone rather than only of a case with
      // categorised motor spend.
      {
        questionId: "vehicle_roster",
        kind: "vehicle_roster",
        vehicles: [],
      },
    ]);
    loadCaseProposals.mockResolvedValue({
      kind: "ready",
      proposals: [proposal],
      missingMerchantKeys: [],
    });
    const element = await DashboardPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    render(element);
    expect(screen.getByText(/approved your figure/i)).toBeTruthy();
  });
});
