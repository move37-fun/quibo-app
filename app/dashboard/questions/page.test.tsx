// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JourneyArtifacts } from "@/lib/journey/stations";
import type { AdoptableCase } from "@/lib/live-questions/adopt";
import type { MethodLock, Vehicle } from "@/lib/live-questions/method-lock";
import type { Answer } from "@/lib/live-questions/types";

/**
 * The two REFUSALS this page owes, and nothing else — plus, since Task 8
 * wires the categorise step in, the four `CaseProposals` states
 * `loadCaseProposals` can hand back (`unavailable` / `none` /
 * `awaiting_processing` / `ready`).
 *
 * The first page test in this repo, added because spec §12's
 * `EXPENSE_TAXONOMY_SIGNED_OFF` gate has no other home: it is a property of the
 * page boundary, not of any pure function. The page's default export is an
 * async server component, so it is called directly and the refusal is observed
 * as `notFound()` throwing — nothing is rendered, which is why the runner is
 * mocked away rather than pulled in for those two tests.
 *
 * The later tests DO render (hence `jsdom`, unlike the rest of this repo's
 * default `node` environment — see components/dashboard/CaseOverview.test.tsx
 * for the same pragma) because the whole point of `unavailable` vs `none` is
 * that a customer sees a DIFFERENT card, not just a different return value.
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
vi.mock("@/config/paper-post", () => ({ PAPER_POST_FLOW_ENABLED: true }));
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

// notFound()/redirect() throw in Next; these stand-ins keep that shape so the
// test can tell which one fired without a router.
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
  // Needed since the all-answered branches render ChangeAnswerPanel, a client
  // component that asks the router to re-derive this page after a corrected
  // answer. These tests render the server component and its client children in
  // one pass, so the hook is reached here even though nothing clicks it.
  useRouter: () => ({ refresh: () => {} }),
}));

const getCurrentProfile = vi.fn(async () => ({
  id: "profile-1",
  email: "subbie@example.com",
  role: "user",
  display_name: null,
  avatar_url: null,
}));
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
// Resolution 1: the page now also reads answer scopes for `buildExpenseForm`.
// Empty by default — every stored answer treated as in-scope, the pre-scope
// behaviour, which is fine for every fixture here since none of them exercise
// the stale-scope path (that's covered directly in ExpenseCardView.test.tsx).
const listAnswerScopes = vi.fn(
  async (
    _leadId: string,
    // `null` is a FAILED READ (see the store's own doc) and the page refuses
    // on it, so the mock's type has to be able to express one.
  ): Promise<ReadonlyMap<string, string | null> | null> => new Map(),
);
vi.mock("@/lib/live-questions/store", () => ({
  getLiveQuestionStore: () => ({
    listAnswers: (leadId: string) => listAnswers(leadId),
    listMethodLocks: (profileId: string) => listMethodLocks(profileId),
    listVehicles: (profileId: string) => listVehicles(profileId),
    listAnswerScopes: (leadId: string) => listAnswerScopes(leadId),
  }),
}));

// The station-visit door: records that this case's lead opened this page,
// independent of any artefact it may go on to create.
vi.mock("@/lib/events/station-visit", () => ({
  recordStationVisit: vi.fn(),
}));

const loadCaseProposals = vi.fn();
vi.mock("@/lib/live-questions/case-proposals", () => ({
  loadCaseProposals: (leadId: string) => loadCaseProposals(leadId),
}));
const getCisReviewDraft = vi.fn(
  async (_leadId: string): Promise<unknown> => ({ status: "not_required" }),
);
vi.mock("@/lib/cis-documents/review", () => ({
  getCisReviewDraft: (leadId: string) => getCisReviewDraft(leadId),
}));

// Defaults to "not authorised yet", which is every case in this file except the
// one that asserts the guard. Mocked rather than left real because the page now
// reads it on EVERY all-answered branch, not just the one that renders a figure.
const latestForLead = vi.fn<(leadId: string) => Promise<unknown>>(
  async () => null,
);
vi.mock("@/lib/recompute/authorization-store", () => ({
  getAuthorizationStore: () => ({
    latestForLead: (leadId: string) => latestForLead(leadId),
    // The OTHER caller on this page, and easy to miss: `resolveCohortForLead`
    // reads the served-client count to decide which cohort a new lead lands in.
    // Zero is "nobody served yet", the state these fixtures describe.
    servedClientCount: async () => 0,
  }),
}));

// `ChangeAnswerPanel` still imports `SingleQuestion`/`PreviousAnswer` from
// here for back-editing (Task 14 did not remove QuestionRunner) — kept as a
// bare stand-in so those imports resolve; no test in this file opens an edit
// panel far enough to render either one, ChangeAnswerPanel.test.tsx covers
// that surface directly. `LiveQuestionsFlow` IS exercised here: the fix that
// followed Task 14's own report renders it below ExpenseFormPage for the
// REMAINDER — every outstanding Question no card field can answer (see
// page.tsx's module doc for the full list; the single biggest one is that
// EVERY brand-new lead has turnover_declared/cis_materials_declared/
// vehicle_roster outstanding with zero proposals, and
// EVERY lead with a vehicle has motor_method outstanding regardless of
// proposals). A distinct testid (`runner-questions`) from ExpenseFormPage's
// `questions` below, so a test can assert on each surface separately.
vi.mock("@/components/dashboard/QuestionRunner", () => ({
  SingleQuestion: () => null,
  PreviousAnswer: () => null,
  LiveQuestionsFlow: ({
    initialQuestions,
  }: {
    initialQuestions: readonly { id: string }[];
  }) => (
    <ul data-testid="runner-questions">
      {initialQuestions.map((q) => (
        <li key={q.id}>{q.id}</li>
      ))}
    </ul>
  ),
}));

// Task 14 replaced the per-question runner with the card-based
// ExpenseFormPage. Rendered here as its card ids, rather than swallowed like
// an earlier `() => null` stand-in — the "ready" tests below need to see
// WHICH cards reached the page, not just that something did.
vi.mock("@/components/dashboard/ExpenseFormPage", () => ({
  ExpenseFormPage: ({
    form,
    manualVanEligible,
    remainingQuestions,
    requiredQuestions,
  }: {
    form: {
      cards: readonly { id: string }[];
      manualCosts: readonly { workPence: number }[];
    };
    manualVanEligible?: boolean;
    remainingQuestions?: readonly { id: string }[];
    requiredQuestions?: readonly { id: string }[];
  }) => (
    <ul
      data-testid="questions"
      data-manual-total={form.manualCosts.reduce(
        (sum, item) => sum + item.workPence,
        0,
      )}
      data-van-eligible={String(manualVanEligible)}
      data-runner-count={remainingQuestions?.length}
      data-required-count={requiredQuestions?.length}
    >
      {form.cards.map((c) => (
        <li key={c.id}>{c.id}</li>
      ))}
    </ul>
  ),
}));

/**
 * Fix round 2 (Task 6): this file never mocked `loadCaseArtefacts`, so the real
 * module ran against `getServiceSupabase()` returning `null` with no Supabase
 * env in the test process — `artifacts` was `null` and `stations` was `null` in
 * every scenario here, meaning `{stations && <JourneyRail .../>}` never
 * evaluated truthy on ANY of this page's six return paths. The rail was
 * untested on this page even though its markup had already shipped. Mirrors the
 * mutable-`state` idiom `app/upload/[token]/page.test.tsx` already uses for the
 * same dependency.
 */
const journeyState = vi.hoisted(() => ({
  // ⛔ ANNOTATED WITH THE REAL TYPE, NOT A HAND-KEPT COPY OF ITS FIELDS. This
  // used to carry an inline `as { ...five fields }` cast plus a comment saying
  // the shape matched `JourneyArtifacts`. The cast is structural, so a field
  // added to the interface was invisible to `tsc` here and the comment went
  // quietly false. Naming the type makes the next field a compile error in
  // this file instead of a silent gap.
  artifacts: {
    cisDocumentsReceived: true,
    statementBatchCount: 1,
    proposalCount: 1,
    aiReviewComplete: true,
    answerCount: 0,
    declarationCount: 0,
  } as JourneyArtifacts | null,
}));
vi.mock("@/lib/case-status/store", () => ({
  loadCaseArtefacts: async () => journeyState.artifacts,
}));
// Stubbed to a `data-testid`, matching how QuestionRunner/ExpenseFormPage are
// stubbed above — the cleanest way to assert the rail's presence without
// pulling in JourneyRail's own rendering logic (covered by its own test).
vi.mock("@/components/journey/JourneyRail", () => ({
  JourneyRail: () => <div data-testid="journey-rail" />,
}));

import { recordStationVisit } from "@/lib/events/station-visit";
import { asProposal } from "@/lib/expense-categorize/types";
import { lineKeys, scopeDigest } from "@/lib/expense-form/scope";
import QuestionsPage from "./page";

// A single-line, single-merchant proposal — enough to exercise the
// per-merchant branch of buildQuestions without pulling in the full
// merchant-grouping pipeline (that's Task 7's territory, already tested).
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
  listMethodLocks.mockReset().mockResolvedValue([]);
  listVehicles.mockReset().mockResolvedValue([]);
  listAnswerScopes.mockReset().mockResolvedValue(new Map());
  loadCaseProposals.mockReset();
  getCisReviewDraft.mockReset().mockResolvedValue({ status: "not_required" });
  // Back to "not authorised" — every case here but the one asserting the guard.
  latestForLead.mockReset().mockResolvedValue(null);
  // A "known" artefact set — which values doesn't matter for these tests,
  // since `positionFromArtifacts` always resolves to some station and the
  // stub only asserts the rail rendered, not which caption it shows (that's
  // covered by lib/journey/stations.test.ts and app/upload/[token]/page.test.tsx).
  journeyState.artifacts = {
    cisDocumentsReceived: true,
    statementBatchCount: 1,
    proposalCount: 1,
    aiReviewComplete: true,
    answerCount: 0,
    declarationCount: 0,
  };
  vi.mocked(recordStationVisit).mockClear();
});

afterEach(cleanup);

describe("/dashboard/questions", () => {
  it("passes saved added costs and this year's van method into the shared review", async () => {
    listVehicles.mockResolvedValue([
      { id: "veh-1", label: "Van", kind: "van" },
    ]);
    listAnswers.mockResolvedValue([
      {
        questionId: "motor_method:veh-1",
        kind: "motor_method",
        vehicleId: "veh-1",
        method: "actuals",
      },
      {
        questionId: "additional_expenses",
        kind: "additional_expenses",
        items: [
          {
            id: "1d597f62-2b73-4a1a-b441-0509a376c21c",
            label: "Insurance",
            group: "professional_fees",
            category: "professional_fees",
            month: "2025-09",
            workPence: 12000,
          },
        ],
      },
    ] as Answer[]);
    loadCaseProposals.mockResolvedValue({ kind: "none" });
    render(
      await QuestionsPage({
        searchParams: Promise.resolve({ case: "lead-1" }),
      }),
    );
    const review = screen.getByTestId("questions");
    expect(review.dataset.manualTotal).toBe("12000");
    expect(review.dataset.vanEligible).toBe("true");
    expect(Number(review.dataset.runnerCount)).toBeGreaterThan(0);
    expect(Number(review.dataset.runnerCount)).toBe(
      screen.queryByTestId("runner-questions")?.children.length ?? 0,
    );
    expect(Number(review.dataset.requiredCount)).toBeGreaterThanOrEqual(
      Number(review.dataset.runnerCount),
    );
    expect(screen.queryByText(/Harwood Construction Ltd/)).toBeNull();
  });

  it("404s while the customer dashboard is dark", async () => {
    flags.customerDashboardEnabled = false;
    await expect(
      QuestionsPage({ searchParams: Promise.resolve({}) }),
    ).rejects.toThrow("NEXT_NOT_FOUND");
    expect(getCurrentProfile).not.toHaveBeenCalled();
  });

  it("404s when the expense taxonomy is not signed off", async () => {
    // Spec §12: the flow refuses outright rather than asking questions phrased
    // in an unsigned taxonomy and minting Confirmed claims against it.
    flags.taxonomySignedOff = false;
    await expect(
      QuestionsPage({ searchParams: Promise.resolve({}) }),
    ).rejects.toThrow("NEXT_NOT_FOUND");
    expect(getCurrentProfile).not.toHaveBeenCalled();
  });

  it("gets past both gates when they are open", async () => {
    // The direction guard: a gate that refused unconditionally would pass both
    // tests above and take the whole flow down. With no case to select, the
    // page redirects to /dashboard — which proves it got as far as case
    // resolution.
    findAdoptableCases.mockResolvedValue([]);
    await expect(
      QuestionsPage({ searchParams: Promise.resolve({}) }),
    ).rejects.toThrow("NEXT_REDIRECT:/dashboard");
    expect(getCurrentProfile).toHaveBeenCalled();
  });

  it("renders a retry card, never the empty state, when proposals are unavailable", async () => {
    // The whole point of keeping `unavailable` distinct from `none`: a read
    // failure must never read to a customer as "nothing outstanding" — that
    // is a false statement about their own return.
    loadCaseProposals.mockResolvedValue({ kind: "unavailable" });
    const element = await QuestionsPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    render(element);
    expect(
      screen.getByText(/can.t load your questions right now/i),
    ).toBeTruthy();
    expect(screen.queryByText(/nothing outstanding/i)).toBeNull();
    expect(screen.queryByTestId("questions")).toBeNull();
    // Fix round 2 (Task 6): the rail reads a DIFFERENT data source
    // (loadCaseArtefacts) from the proposals read that failed here, so the
    // failure card must not also withhold where the subbie stands.
    expect(screen.getByTestId("journey-rail")).toBeTruthy();
    // Pins the leadId the module boundary is called with — passing
    // `profile.id` ("profile-1" in this fixture) instead would fail this
    // specific assertion, though not the others in this file. It does NOT
    // distinguish the verified `selectedCase.leadId` from the raw
    // `searchParams` `case` value: this fixture's `case` param and the
    // matched case's `leadId` are the same string by construction
    // (`cases.find(c => c.leadId === selectedId)`), so both are "lead-1"
    // here regardless of which one the page actually passes through.
    expect(loadCaseProposals).toHaveBeenCalledWith("lead-1");
  });

  it("STILL ASKS the unconditional questions while uploaded statements are unprocessed, with the 'checking' copy alongside", async () => {
    // A figure computed here would omit every bank-derived expense — a lower
    // refund than the subbie is owed, invisibly — so the authorise control must
    // not appear (the server-side refusal in POST /api/dashboard/authorize is
    // the backstop, not the only guard).
    //
    // But the QUESTIONS are a different matter, and this is the state every new
    // Facebook lead is in. turnover_declared, cis_materials_declared,
    // vehicle_roster are asked unconditionally and
    // answerable now — none derives from a proposal — so suppressing the
    // runner stranded the subbie AND made /dashboard's "3 questions waiting /
    // Answer them now" a link to a dead end. (use_of_home_hours left this set
    // on 8 Sep 2026 — see questions.ts — and is reached through "Anything
    // else?" instead.)
    loadCaseProposals.mockResolvedValue({ kind: "awaiting_processing" });
    const element = await QuestionsPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    render(element);
    // The card-based page renders. With zero proposals the only card
    // `buildExpenseForm` ever produces unconditionally is "Anything else?".
    const asked = screen.getByTestId("questions");
    expect(asked.textContent).toContain("additional_expenses");
    // turnover_declared/cis_materials_declared/vehicle_roster
    // are old-style Questions with no CardField equivalent — this is the
    // regression a fix caught before it shipped: without the runner rendered
    // below the cards for this REMAINDER, every brand-new lead landed on a
    // page with no way to answer any of them at all.
    const runnerAsked = screen.getByTestId("runner-questions");
    expect(runnerAsked.textContent).toContain("turnover_declared");
    expect(runnerAsked.textContent).toContain("cis_materials_declared");
    expect(runnerAsked.textContent).not.toContain("disposal_proceeds");
    expect(runnerAsked.textContent).toContain("vehicle_roster");
    // Title is the retired CaseProgress panel's wording, hardcoded; the body is
    // now the journey rail's own `ai_review` station caption (Task 6, 2026-09-14).
    expect(
      screen.getByText(/we.re going through your statements/i),
    ).toBeTruthy();
    // ⚠️ THE BODY, PINNED. This card renders directly ABOVE the outstanding
    // questions asserted a few lines up, so it must describe what WE are doing
    // and never tell the customer there is nothing for them to do. It briefly
    // carried the old "you don't need to do anything else for now" wording,
    // which contradicted the questions underneath it (fixed 14 Sep 2026).
    expect(
      screen.getByText(/which payments count towards your refund/i),
    ).toBeTruthy();
    expect(
      screen.queryByText(/don.t need to do anything else for now/i),
    ).toBeNull();
    expect(screen.queryByText(/nothing outstanding/i)).toBeNull();
    expect(screen.queryByText(/can.t load your questions/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /authorise/i })).toBeNull();
    // Fix round 2 (Task 6): covers a content branch too, so the rail isn't
    // verified only on the two failure-card paths.
    expect(screen.getByTestId("journey-rail")).toBeTruthy();
  });

  /**
   * ⚠️ THE REGRESSION THAT NEARLY SHIPPED. `buildExpenseForm` has no card
   * field for `turnover_declared` at all, so a page that renders only
   * `ExpenseFormPage` once any card exists is a dead end for this question —
   * and EVERY brand-new lead starts in exactly this state (it is the one
   * question a clean case still has outstanding once the other three
   * unconditional ones and the roster are answered). A future refactor that
   * drops `LiveQuestionsFlow` from this page should fail HERE, loudly, rather
   * than silently stranding every new customer on their first visit.
   */
  it("renders something answerable when the only outstanding question is turnover_declared", async () => {
    listAnswers.mockResolvedValue([
      {
        questionId: "cis_materials_declared",
        kind: "cis_materials_declared",
        materialsPence: 0,
      },
      { questionId: "vehicle_roster", kind: "vehicle_roster", vehicles: [] },
    ]);
    loadCaseProposals.mockResolvedValue({ kind: "none" });
    const element = await QuestionsPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    render(element);
    const runnerAsked = screen.getByTestId("runner-questions");
    expect(runnerAsked.textContent).toContain("turnover_declared");
  });

  /**
   * Confirms the fix's own premise: the all-answered branch — the one that
   * produces `AuthorizationFlow` and its figure — is reachable once the
   * runner's remainder is answered, not just the cards'. `questions.length
   * === 0` is the SAME gate this page always had; nothing about it changed,
   * so answering `motor_method` through `LiveQuestionsFlow` has to remove it
   * from `buildQuestions()`'s outstanding set exactly like a card answer does.
   */
  it("links to Form without charging once the runner's remainder is answered too", async () => {
    listVehicles.mockResolvedValue([
      { id: "veh-1", label: "Van", kind: "van" },
    ]);
    listAnswers.mockResolvedValue([
      {
        questionId: "vehicle_roster",
        kind: "vehicle_roster",
        vehicles: [{ id: "veh-1", label: "Van", kind: "van" }],
      },
      // Mileage: `missing_vehicle_costs`/`vehicle_private_use` (and the
      // car-only capital-allowance chain) are gated on the ACTUALS method, so
      // choosing mileage closes this vehicle out with no further vehicle
      // questions — the simplest path to "fully answered".
      {
        questionId: "motor_method:veh-1",
        kind: "motor_method",
        vehicleId: "veh-1",
        method: "mileage",
        businessMiles: 5000,
      },
      {
        questionId: "turnover_declared",
        kind: "turnover_declared",
        turnoverPence: 3_000_000,
        cisDeductedPence: 600_000,
      },
      {
        questionId: "cis_materials_declared",
        kind: "cis_materials_declared",
        materialsPence: 0,
      },
    ]);
    loadCaseProposals.mockResolvedValue({ kind: "none" });
    const element = await QuestionsPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    const { container } = render(element);
    expect(
      container.querySelector('[data-slot="authorisation-summary"]'),
    ).not.toBe(null);
    expect(
      screen
        .getByRole("link", { name: "Continue to Form" })
        .getAttribute("href"),
    ).toBe("/dashboard/return?case=lead-1");
    expect(screen.queryByText(/Pay .* and .*see my form/i)).toBeNull();
    // ⚠️ AND THE FORM, below it. This branch used to render the figure, the
    // authorise control and nothing else, so the "Anything else?" card — the
    // accepted route to home working and to a work cost no statement shows
    // (spec §10) — was absent exactly where a subbie sits looking at their
    // figure. It is a correction path here, not the main action.
    expect(screen.getByTestId("questions").textContent).toContain(
      "additional_expenses",
    );
  });

  it("withholds authorisation and points to the added-cost correction when a saved van item becomes ineligible", async () => {
    listAnswers.mockResolvedValue([
      { questionId: "vehicle_roster", kind: "vehicle_roster", vehicles: [] },
      {
        questionId: "turnover_declared",
        kind: "turnover_declared",
        turnoverPence: 3_000_000,
        cisDeductedPence: 600_000,
      },
      {
        questionId: "cis_materials_declared",
        kind: "cis_materials_declared",
        materialsPence: 0,
      },
      {
        questionId: "additional_expenses",
        kind: "additional_expenses",
        items: [
          {
            id: "1d597f62-2b73-4a1a-b441-0509a376c21c",
            label: "Van repair",
            group: "van",
            category: "motor_and_fuel",
            month: "2025-09",
            workPence: 12000,
          },
        ],
      },
    ] as Answer[]);
    loadCaseProposals.mockResolvedValue({ kind: "none" });
    render(
      await QuestionsPage({
        searchParams: Promise.resolve({ case: "lead-1" }),
      }),
    );
    expect(
      screen.getByText(/Your added Van costs no longer match/),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: /correct added van costs/i })
        .getAttribute("href"),
    ).toBe("#manual-costs");
    expect(
      screen.queryByRole("button", { name: /Authorise this figure/ }),
    ).toBeNull();
  });

  it("withholds the figure, not the page, once every question IS answered but statements are unprocessed", async () => {
    // The branch the suppression actually lives on: nothing left to ask, so
    // without the guard this is where a recompute would run and hand the
    // customer a figure missing every bank-derived expense.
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
      {
        questionId: "cis_materials_declared",
        kind: "cis_materials_declared",
        materialsPence: 0,
      },
      { questionId: "vehicle_roster", kind: "vehicle_roster", vehicles: [] },
    ]);
    loadCaseProposals.mockResolvedValue({ kind: "awaiting_processing" });
    const element = await QuestionsPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    render(element);
    expect(
      screen.getByText(/we.re going through your statements/i),
    ).toBeTruthy();
    // NOT "nothing outstanding" — that would read as "we're done", which is the
    // one thing this state is not.
    expect(screen.queryByText(/nothing outstanding/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /authorise/i })).toBeNull();
    // The FORM does render here now, and that is the point of this test's own
    // name: the FIGURE is withheld, not the page. It carries "Anything else?",
    // which is answerable with no processed statement at all — and is the only
    // route to a home-working correction, since `editableAnswers` no longer
    // offers `use_of_home_hours`.
    expect(screen.getByTestId("questions")).toBeTruthy();
  });

  it("asks a real per-merchant question when proposals are ready", async () => {
    getCisReviewDraft.mockResolvedValue({
      status: "ready",
      grossPence: 4_200_000,
      deductedPence: 840_000,
      materialsPence: 0,
      reconciledFiles: 2,
      failedFiles: 0,
      confirmed: true,
    });
    loadCaseProposals.mockResolvedValue({
      kind: "ready",
      coverageFiles: [
        {
          name: "bank.pdf",
          family: "bank",
          state: "read",
          periodStart: "2025-04-06",
          periodEnd: "2025-05-05",
          address: { kind: "batch_index", groupId: "batch-1", index: 0 },
        },
      ],
      proposals: [proposal],
      missingMerchantKeys: [],
      blockedFamilies: [],
    });
    const element = await QuestionsPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    render(element);
    // A real card for the merchant group, keyed on its merchantKey — the
    // card-based page's equivalent of the old per-merchant Question.
    expect(screen.getByText("screwfix")).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Income on CIS statements" }),
    ).toBeTruthy();
    expect(screen.getByText("£33,600.00")).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: /Statement coverage for/ }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /April bank statements: covered/ }),
    ).toBeTruthy();
    // Plus the "Anything else?" card, always present.
    expect(screen.getByText("additional_expenses")).toBeTruthy();
    // No unusable rows this time, so no notice.
    expect(screen.queryByText(/couldn.t place/i)).toBeNull();
  });

  /**
   * Task 5 of the 2026-09-15 "partial categorisation" plan: the disclosure
   * that must appear wherever this page asks the subbie to confirm figures
   * built from a batch with a blocked family.
   */
  it("tells the subbie a document family was blocked, on the same screen that asks them to confirm figures", async () => {
    loadCaseProposals.mockResolvedValue({
      kind: "ready",
      coverageFiles: [],
      proposals: [proposal],
      missingMerchantKeys: [],
      blockedFamilies: [{ source: "credit_card", reason: "unreadable" }],
      batchId: "batch-1",
      fileCount: 6,
      uploadedAt: "2026-09-01T10:00:00.000Z",
    });
    const element = await QuestionsPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    render(element);

    expect(
      screen.getByText(/some of your documents could not be used/i),
    ).toBeTruthy();
    expect(
      screen.getByText(/^We could not use your credit card statements/i),
    ).toBeTruthy();
    // Links back to the overview, where the re-upload form lives.
    expect(
      screen.getByRole("link", { name: /send them to us again/i }),
    ).toBeTruthy();
  });

  it("renders no blocked-documents notice when nothing was blocked", async () => {
    loadCaseProposals.mockResolvedValue({
      kind: "ready",
      coverageFiles: [],
      proposals: [proposal],
      missingMerchantKeys: [],
      blockedFamilies: [],
    });
    const element = await QuestionsPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    render(element);

    expect(
      screen.queryByText(/some of your documents could not be used/i),
    ).toBeNull();
  });

  /**
   * ⚠️ THE confirm_batch / confirm_group FIX, AT THE PAGE LEVEL. `proposal`
   * (declared above) is HIGH confidence, so `buildQuestions` asks
   * `confirm_batch:screwfix` — `fields.ts` used to hardcode every choice
   * field's questionId as `confirm_group:<key>` regardless, so this exact
   * merchant appeared in BOTH the card AND the runner remainder, and an
   * answer given on the card never satisfied the question the runner (and
   * `buildQuestions`) was actually waiting on. `confirmQuestionIdForOutcome`
   * in build.ts now resolves the card's field to the SAME id, so
   * `reachableQuestionIds` (page.tsx) correctly excludes it from the runner.
   */
  it("keeps a high-confidence merchant out of the runner remainder once the card's questionId matches", async () => {
    loadCaseProposals.mockResolvedValue({
      kind: "ready",
      coverageFiles: [],
      proposals: [proposal],
      missingMerchantKeys: [],
      blockedFamilies: [],
    });
    const element = await QuestionsPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    render(element);
    expect(screen.getByText("screwfix")).toBeTruthy();
    // The unconditional case-level questions are still outstanding (nothing
    // in this fixture answers them), so the runner renders — but WITHOUT the
    // merchant the card already covers.
    const runnerAsked = screen.getByTestId("runner-questions");
    expect(runnerAsked.textContent).toContain("turnover_declared");
    expect(runnerAsked.textContent).not.toContain("confirm_batch:screwfix");
  });

  it("surfaces missingMerchantKeys instead of dropping them, even when other proposals exist", async () => {
    // The failure this guards: 26 of 30 merchants proposed and answered, 4
    // unusable — buildQuestions has nothing to ask about the 4, so without
    // this notice the page would say only "all questions answered" while
    // that spend never reached a question at all. NOT the same as the
    // ready-empty-array case above (0 proposed, "nothing categorised yet");
    // here proposals ARE non-empty, so the notice must appear alongside them.
    loadCaseProposals.mockResolvedValue({
      kind: "ready",
      coverageFiles: [],
      proposals: [proposal],
      missingMerchantKeys: ["cash-withdrawal-x", "unknown-merchant-y"],
      blockedFamilies: [],
    });
    const element = await QuestionsPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    render(element);
    expect(screen.getByText("screwfix")).toBeTruthy();
    // "businesses", not "payments": one entry is a merchant GROUP, which may hold
    // any number of transactions — see MissingMerchantsNotice.
    expect(screen.getByText(/couldn.t place 2 businesses/i)).toBeTruthy();
  });

  it("renders NO figure for a Scottish taxpayer while that gate is closed", async () => {
    // The calculator already refuses to estimate for a Scottish subbie. Without
    // this, the dashboard was the surface that quietly did it anyway — handing
    // them a figure computed on rest-of-UK bands that reconciles against every
    // other box, which is the exact drift config/tax-rates.ts warns about.
    findAdoptableCases.mockResolvedValue([
      {
        leadId: "lead-1",
        taxYear: "2025/26",
        taxRegion: "scotland",
        maskedName: "J*** S****",
        capturedAt: "2026-01-01T00:00:00.000Z",
      },
    ]);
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

    const element = await QuestionsPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    const { container } = render(element);
    expect(container.querySelector('[data-slot="authorisation-summary"]')).toBe(
      null,
    );
  });

  it("renders NO figure for a tax year we hold no signed-off rates for", async () => {
    // The load-bearing case. config/tax-rates.ts holds 2025/26 only, while a
    // subbie can claim four years back, so recompute REFUSES 2023/24 — and a
    // refusal must fall back to the plain card rather than rendering a figure
    // computed from the wrong year's bands, which would reconcile perfectly.
    findAdoptableCases.mockResolvedValue([
      {
        leadId: "lead-1",
        taxYear: "2023/24",
        taxRegion: null,
        maskedName: "J*** S****",
        capturedAt: "2026-01-01T00:00:00.000Z",
      },
    ]);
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

    const element = await QuestionsPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    const { container } = render(element);
    expect(container.querySelector('[data-slot="authorisation-summary"]')).toBe(
      null,
    );
    expect(screen.getByText(/nothing outstanding/i)).toBeTruthy();
  });

  /**
   * The correction path on the all-answered screen — the half item 16 left open.
   *
   * Its Back button lives in the runner's component state, and the runner is
   * exactly what these branches do NOT render, so reaching the end used to mean
   * losing every route back to an earlier figure.
   */
  describe("changing an answer once everything is answered", () => {
    /** The all-answered state, with recompute refusing on an unsupported year. */
    function allAnswered() {
      findAdoptableCases.mockResolvedValue([
        {
          leadId: "lead-1",
          taxYear: "2023/24",
          taxRegion: null,
          maskedName: "J*** S****",
          capturedAt: "2026-01-01T00:00:00.000Z",
        },
      ]);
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
        {
          questionId: "cis_materials_declared",
          kind: "cis_materials_declared",
          materialsPence: 0,
        },
        {
          questionId: "vehicle_roster",
          kind: "vehicle_roster",
          vehicles: [],
        },
      ]);
      loadCaseProposals.mockResolvedValue({ kind: "none" });
    }

    it("offers the figures they typed, even where the figure itself is withheld", async () => {
      // THE BRANCH THAT MOST NEEDS IT: recompute has refused, so there is no
      // number on screen — and one of its refusals is a missing turnover, which
      // is an answer the customer can fix from right here.
      allAnswered();

      const element = await QuestionsPage({
        searchParams: Promise.resolve({ case: "lead-1" }),
      });
      const { container } = render(element);

      expect(
        container.querySelector('[data-slot="change-answer-panel"]'),
      ).not.toBe(null);
      expect(
        screen.getByText("What you were paid, and CIS deducted"),
      ).toBeTruthy();
      // Their own figures, via the same formatter the in-flow Back panel uses.
      expect(
        screen.getByText("Paid £30,000.00, CIS deducted £6,000.00"),
      ).toBeTruthy();
    });

    it("does NOT offer the empty roster as something to change", async () => {
      // `replaceability` keeps the roster out: an entry with no id mints a
      // vehicle row, so re-answering would leave the subbie owning a
      // duplicate. Asserted at the page level too, because this is the
      // surface a customer sees.
      //
      // THREE rows, not four: `allAnswered()`'s use_of_home_hours answer is no
      // longer offered either, since 8 Sep 2026 — `editableAnswers` re-derives
      // via `buildQuestions`, which never asks for it any more (it is reached
      // only through "Anything else?"), so property 2 (an answer the deriver
      // would no longer ask is not offered) silently drops it, same as the
      // roster.
      //
      // ⚠️ THAT IS ONLY DEFENSIBLE BECAUSE THE FORM RENDERS HERE TOO. The
      // hours answer reaches the return (`computeExpenseComponents`), so with
      // no panel row AND no form this branch made a wrong hours figure
      // uncorrectable from every surface — the second assertion below is what
      // stops this row count from meaning that again.
      allAnswered();

      const element = await QuestionsPage({
        searchParams: Promise.resolve({ case: "lead-1" }),
      });
      const { container } = render(element);

      const rows = container.querySelectorAll(
        '[data-slot="change-answer-row"]',
      );
      expect(rows.length).toBe(2);
      expect(
        [...rows].some((row) => /vehicle/i.test(row.textContent ?? "")),
      ).toBe(false);
      // The route back to the hours answer: the "Anything else?" card, which
      // `buildExpenseForm` always produces and `isAlwaysOpen` keeps open.
      expect(screen.getByTestId("questions").textContent).toContain(
        "additional_expenses",
      );
    });

    it("withdraws the whole panel AND the form once the return has been authorised", async () => {
      // ⚠️ `return_authorizations` SNAPSHOTS the figures at authorisation. A later
      // edit cannot alter that snapshot, so leaving the panel up would show a
      // figure the customer never authorised above a record of one they did, with
      // nothing to say which is which.
      allAnswered();
      latestForLead.mockResolvedValue({ id: "auth-1" });

      const element = await QuestionsPage({
        searchParams: Promise.resolve({ case: "lead-1" }),
      });
      const { container } = render(element);

      expect(container.querySelector('[data-slot="change-answer-panel"]')).toBe(
        null,
      );
      // The cards go too, for the identical reason — an answer changed after
      // authorisation cannot move the snapshot, so offering the form would put
      // a figure the customer never authorised above a record of one they did.
      expect(screen.queryByTestId("questions")).toBeNull();
    });
  });

  it("treats a 'ready' result with an empty proposals array exactly like 'none'", async () => {
    // Task 7's report: `ready` can legitimately carry an empty array (every
    // stored proposal row turned out unusable). buildQuestions has no
    // special case for this — an empty proposals array behaves identically
    // regardless of which CaseProposals kind supplied it. Answering the one
    // unconditional questions up front removes the only questions that do
    // NOT depend on proposals, so the two kinds can be compared against the
    // same "nothing outstanding" outcome. `hoursPerMonth: 10` is below the
    // 25-hour floor, so use_of_home_months is not asked either.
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
    const noneElement = await QuestionsPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    const { container: noneContainer } = render(noneElement);
    // With every question answered — including the declared turnover — this
    // branch now renders the FIGURE rather than an empty state. What the two
    // kinds must agree on is the outcome, whatever that outcome is.
    expect(
      noneContainer.querySelector('[data-slot="authorisation-summary"]'),
    ).not.toBe(null);
    cleanup();

    loadCaseProposals.mockResolvedValue({
      kind: "ready",
      coverageFiles: [],
      proposals: [],
      missingMerchantKeys: ["some-unusable-row"],
      blockedFamilies: [],
    });
    const readyEmptyElement = await QuestionsPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    const { container: readyContainer } = render(readyEmptyElement);
    expect(
      readyContainer.querySelector('[data-slot="authorisation-summary"]'),
    ).not.toBe(null);
    expect(screen.queryByText(/can.t load your questions/i)).toBeNull();
    // The one row that IS unusable still gets surfaced, even in the branch
    // that behaves like "none" for question-building purposes — the notice
    // and the empty state are not mutually exclusive.
    expect(screen.getByText(/couldn.t place 1 business\b/i)).toBeTruthy();
  });
});

/**
 * ⚠️ THE SCOPE FILTER AT THE PAGE LEVEL — the half that was missing. It used to
 * live inside `buildExpenseForm`, which this page calls ONLY on the
 * outstanding-questions branch. `buildQuestions` (which decides whether that
 * branch is taken at all) and `applyAnswers` → `recompute` (which produces the
 * figure) both ran over the UNFILTERED list, so a subbie who answered
 * everything and then uploaded another statement covering more of an answered
 * merchant group took the all-answered branch and saw a figure that included
 * spend they had never been shown.
 */
describe("an answer a later upload has outgrown", () => {
  const ORIGINAL_LINES = [
    { date: "2026-01-01", description: "SCREWFIX 123", moneyOutPence: 5000 },
  ];
  /** The same group after a second upload added a £30 line. */
  const CURRENT_LINES = [
    ...ORIGINAL_LINES,
    { date: "2026-02-02", description: "SCREWFIX 123", moneyOutPence: 3000 },
  ];

  const widenedProposal = asProposal({
    group: {
      merchantKey: "screwfix",
      exampleDescription: "SCREWFIX 123",
      lines: CURRENT_LINES,
      totalPence: 8000,
    },
    outcome: {
      kind: "proposed",
      category: "tools_and_equipment",
      confidence: "high",
      reason: "Builders' merchant.",
    },
  });

  /** Every case-level question answered, PLUS the group's confirmation. */
  function everythingAnswered(): Answer[] {
    return [
      {
        questionId: "turnover_declared",
        kind: "turnover_declared",
        turnoverPence: 3_000_000,
        cisDeductedPence: 600_000,
      },
      {
        questionId: "cis_materials_declared",
        kind: "cis_materials_declared",
        materialsPence: 0,
      },
      { questionId: "vehicle_roster", kind: "vehicle_roster", vehicles: [] },
      {
        // `confirm_batch:` — `widenedProposal` is HIGH confidence, so that is
        // the id its group is asked and stored under.
        questionId: "confirm_batch:screwfix",
        kind: "confirm_batch",
        accepted: true,
        category: "tools_and_equipment",
      },
    ];
  }

  beforeEach(() => {
    listAnswers.mockResolvedValue(everythingAnswered());
    loadCaseProposals.mockResolvedValue({
      kind: "ready",
      coverageFiles: [],
      proposals: [widenedProposal],
      missingMerchantKeys: [],
      blockedFamilies: [],
      batchId: "batch-1",
    });
  });

  it("re-asks the group and shows NO figure, rather than widening the claim", async () => {
    // The confirmation was recorded about the ORIGINAL single line.
    listAnswerScopes.mockResolvedValue(
      new Map([
        ["confirm_batch:screwfix", scopeDigest(lineKeys(ORIGINAL_LINES))],
      ]),
    );

    const element = await QuestionsPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    const { container } = render(element);

    // Back on the outstanding branch: the card is asked again, and the figure
    // (with its authorise control) is not offered at all.
    expect(screen.getByTestId("questions")).toBeTruthy();
    expect(screen.getByText("screwfix")).toBeTruthy();
    expect(container.querySelector('[data-slot="authorisation-summary"]')).toBe(
      null,
    );
  });

  it("shows the figure when the group's recorded scope still covers it", async () => {
    // The direction guard: a filter that re-asked everything would pass the
    // test above while making the page unusable.
    listAnswerScopes.mockResolvedValue(
      new Map([
        ["confirm_batch:screwfix", scopeDigest(lineKeys(CURRENT_LINES))],
      ]),
    );

    const element = await QuestionsPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    const { container } = render(element);

    expect(
      container.querySelector('[data-slot="authorisation-summary"]'),
    ).not.toBe(null);
  });

  it("renders the retry card when the answer scopes cannot be read", async () => {
    // `null` is a FAILED READ, not "no answer has a scope". Treating it as the
    // latter would apply every stored answer as current — the widening this
    // whole mechanism exists to prevent, on the screen whose figure the
    // customer authorises.
    listAnswerScopes.mockResolvedValue(null);

    const element = await QuestionsPage({
      searchParams: Promise.resolve({ case: "lead-1" }),
    });
    render(element);

    expect(
      screen.getByText(/can.t load your questions right now/i),
    ).toBeTruthy();
    expect(screen.queryByTestId("questions")).toBeNull();
    // Fix round 2 (Task 6): same reasoning as the proposals-unavailable case
    // above — a failed answer-scopes read is a different failure from an
    // unreadable journey-artefact count, so the rail must still show.
    expect(screen.getByTestId("journey-rail")).toBeTruthy();
  });

  it("records a questions station visit for the resolved case", async () => {
    // No null-lead case exists on this page: the redirect above already sent
    // away a session with no matched case, so only the positive call is
    // assertable here.
    loadCaseProposals.mockResolvedValue({ kind: "none" });

    await QuestionsPage({ searchParams: Promise.resolve({ case: "lead-1" }) });

    expect(recordStationVisit).toHaveBeenCalledWith("lead-1", "questions");
  });
});

vi.mock("@/components/upload/QuestionsReviewGate", () => ({
  QuestionsReviewGate: ({ children }: { children: React.ReactNode }) =>
    children,
}));

const revisionQuestions = vi.hoisted(() => ({
  enabled: false,
  kind: "draft",
  code: "revision_required",
  guard: vi.fn(),
}));
vi.mock("@/config/return-revisions", () => ({
  get RETURN_REVISIONS_ENABLED() {
    return revisionQuestions.enabled;
  },
}));
vi.mock("@/lib/return-revisions/ownership", () => ({
  resolveRevisionOwnership: async (proof: unknown) => ({
    leadId: "lead-1",
    taxYear: "2025/26",
    proof,
  }),
}));
vi.mock("@/lib/return-revisions/edit-guard", () => ({
  authorizeRevisionEdit: revisionQuestions.guard,
}));
vi.mock("@/components/return-revisions/AmendReturnDialog", () => ({
  AmendReturnDialog: () => <button type="button">Amend my answers</button>,
}));
afterEach(() => {
  revisionQuestions.enabled = false;
  revisionQuestions.guard.mockReset();
});
it("carries an owned draft into the Questions review", async () => {
  revisionQuestions.enabled = true;
  loadCaseProposals.mockResolvedValue({ kind: "none" });
  revisionQuestions.guard.mockResolvedValue({
    kind: "draft",
    revisionId: "draft-a",
  });
  render(
    await QuestionsPage({
      searchParams: Promise.resolve({ case: "lead-1", revision: "draft-a" }),
    }),
  );
  expect(revisionQuestions.guard).toHaveBeenCalledWith(
    expect.objectContaining({ leadId: "lead-1" }),
    "draft-a",
  );
  expect(screen.getByText(/Saved edits do not replace/)).toBeTruthy();
});
it("offers amendment entry for a paid read-only review", async () => {
  revisionQuestions.enabled = true;
  loadCaseProposals.mockResolvedValue({ kind: "none" });
  revisionQuestions.guard.mockResolvedValue({
    kind: "error",
    code: "revision_required",
  });
  render(
    await QuestionsPage({ searchParams: Promise.resolve({ case: "lead-1" }) }),
  );
  expect(screen.getByRole("button", { name: "Amend my answers" })).toBeTruthy();
  expect(screen.getByText(/Paid return review/)).toBeTruthy();
});
