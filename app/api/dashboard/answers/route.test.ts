import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { asProposal, type Proposal } from "@/lib/expense-categorize/types";
import { splitByScope } from "@/lib/expense-form/answer-scope";
import { dispositionKeys } from "@/lib/expense-form/scope";
import { EXPENSE_FORM_RULE_VERSION } from "@/lib/expense-form/types";
import { buildQuestions } from "@/lib/live-questions/questions";
import type { Answer } from "@/lib/live-questions/types";

const paidEdit = vi.hoisted(() => ({ paid: false }));
vi.mock("@/lib/return-revisions/edit-guard", () => ({
  authorizeRevisionEdit: async (_owner: unknown, id?: string) =>
    !paidEdit.paid
      ? { kind: "unpaid" }
      : id === "draft"
        ? { kind: "draft", draftId: "draft" }
        : { kind: "error", code: "revision_required" },
}));

/**
 * The one security property this route exists to enforce: `lead_id` in the
 * body is NEVER trusted directly. `findAdoptableCases` is mocked so the test
 * can prove the route re-derives ownership from the session's own email and
 * rejects any claimed leadId outside that re-derived set — see
 * lib/live-questions/adopt.ts's module doc on why that call site discipline
 * is "the only thing standing between this function and case enumeration".
 */
/**
 * The two go-live gates are read through getters so a single test can turn one
 * off — the route captures them at call time, not module load.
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
vi.mock("@/config/expense-categories", async (importOriginal) => {
  // The real taxonomy is kept: `expenseCategoryById` still has to reject an
  // invented category, which is the point of the validation tests below.
  const actual =
    await importOriginal<typeof import("@/config/expense-categories")>();
  return {
    ...actual,
    get EXPENSE_TAXONOMY_SIGNED_OFF() {
      return flags.taxonomySignedOff;
    },
  };
});

const state = vi.hoisted(() => ({
  profile: {
    id: "profile-1",
    email: "subbie@example.com",
    role: "user",
    display_name: null,
    avatar_url: null,
  } as {
    id: string;
    email: string | null;
    role: string;
    display_name: string | null;
    avatar_url: string | null;
  } | null,
  cases: [
    {
      leadId: "lead-1",
      taxYear: "2025/26",
      maskedName: "J**",
      capturedAt: "2026-01-01",
    },
  ] as {
    leadId: string;
    taxYear: string | null;
    maskedName: string;
    capturedAt: string;
  }[],
  reviewComplete: true,
  saveAnswerResult: true,
  saveMethodLockResult: true,
  /** What `leads.tax_year` reports for the token path's resolved lead. */
  tokenLeadTaxYear: "2025/26" as string | null,
  locks: [] as {
    vehicleId: string;
    method: "mileage" | "actuals";
    chosenAt: string;
    firstTaxYear: string;
  }[],
  vehicles: [] as { id: string; label: string }[],
  // The batch's proposals, for Task 13's visibility/scope rebuild. Empty by
  // default so every PRE-EXISTING test (none of which set this up) keeps
  // hitting `findFieldCard`'s "not found" branch — i.e. unchanged behaviour —
  // and only the new describes below opt a merchant into having a real card.
  proposals: [] as Proposal[],
  // Empty by default — "no answer has a scope on record", the legitimate
  // reading `splitByScope` treats as nothing being stale, so every
  // pre-existing test (none of which populates this) keeps the SAME
  // behaviour as before this map existed. Tests covering the round-3 fix set
  // entries directly to exercise `stillOutstanding`/staleness.
  answerScopes: new Map<string, string | null>(),
}));

/**
 * The route now gates on session AND assurance level. Whether the MFA half
 * refuses is a knob rather than derived from fake factors: the decision itself
 * is covered exhaustively in lib/auth/mfa-gate.test.ts, so all this file needs
 * to prove is that the route HONOURS a refusal.
 */
const mfaGateRefuses = vi.fn(() => false);
/**
 * A spy, not a bare stub, because two tests assert the gate is NOT reached —
 * the flag checks must 404 before any session is read, so the route never
 * confirms it exists while the flow is dark.
 */
const requireCustomerApiSession = vi.fn(async () => {
  if (!state.profile) return { status: "signed-out" };
  if (mfaGateRefuses()) {
    const { NextResponse } = await import("next/server");
    return {
      status: "mfa-required",
      response: NextResponse.json({ error: "mfa_required" }, { status: 403 }),
    };
  }
  return { status: "ok", profile: state.profile };
});
vi.mock("@/lib/auth/customer-session", () => ({
  requireCustomerApiSession: () => requireCustomerApiSession(),
}));

const findAdoptableCases = vi.fn(async (_email: string) => state.cases);
vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: (email: string) => findAdoptableCases(email),
}));

/** One persisted `live_question_answers` row, as the route hands it over. */
interface SavedRow {
  answer: Answer;
  scopeDigest?: string;
  scopeLineCount?: number;
  ruleVersion?: string;
}
/**
 * Every row this test has persisted, in save order, through EITHER store
 * method.
 *
 * ⚠️ `saveAnswer.mock.calls` ALONE CANNOT SERVE ANY MORE. The confirm+amount
 * pair goes through `saveAnswers`, so a helper reading only the single-row
 * mock would report an empty store for it — `listAnswers` would hide the pair
 * from a later POST in the same test, and `persistedAnswerScopes` would omit
 * both its scope stamps. Kept in save order across the two methods so
 * latest-wins stays unambiguous.
 */
const savedRows: SavedRow[] = [];

/**
 * Captures the FULL input, unlike the old bare stub — Task 13's route now
 * stamps `scopeDigest`/`scopeLineCount`/`ruleVersion` alongside `answer`, and
 * the new tests below inspect those fields directly off `saveAnswer.mock.calls`.
 */
const saveAnswer = vi.fn(async (input: unknown) => {
  // Recorded only on success, so `savedRows` means "persisted" rather than
  // "attempted" — the save-failure tests below assert on the 500, not on rows.
  if (state.saveAnswerResult) savedRows.push(input as SavedRow);
  return state.saveAnswerResult;
});
/**
 * The multi-row primitive (Task 8) — ONE insert, which is what makes the
 * confirm+amount pair unable to half-land. Shares `state.saveAnswerResult` so
 * the route's `save_failed` path is the same knob for both methods.
 */
const saveAnswers = vi.fn(async (inputs: readonly unknown[]) => {
  if (state.saveAnswerResult)
    savedRows.push(...(inputs as readonly SavedRow[]));
  return state.saveAnswerResult;
});
/**
 * ⚠️ THE FIRST ARGUMENT IS AN OWNER DISCRIMINANT, NOT A PROFILE ID (10 Sep
 * 2026). `{kind:"profile",profileId}` on the session path and
 * `{kind:"lead",leadId}` on the token one — a token proves the CASE, never the
 * PERSON, so per-person artefacts written from it belong to the lead until a
 * verified session adopts it. See lib/live-questions/owner.ts.
 */
const saveMethodLock = vi.fn(
  async (_owner: unknown, _lock: unknown) => state.saveMethodLockResult,
);
const listMethodLocks = vi.fn(async (_owner: unknown) => state.locks);
const listVehicles = vi.fn(async (_owner: unknown) => state.vehicles);
const createVehicle = vi.fn(
  async (_owner: unknown, label: string, kind: string) => ({
    id: `veh-new-${label.toLowerCase().replace(/\s+/g, "-")}`,
    label,
    kind,
  }),
);
/**
 * Promotion runs on every session request that resolves an owned case, so the
 * mock store must carry it or every session test dies in the route rather than
 * in an assertion. Recorded, not merely stubbed: one test below asserts it runs
 * BEFORE the roster is read.
 */
const promoteLeadArtefacts = vi.fn(
  async (_leadId: string, _profileId: string) => true,
);
/**
 * Latest-per-questionId, exactly like the real store's `listAnswers` — derived
 * from what this test has actually persisted (`savedRows`, reset per test) so
 * a sequence of POSTs within one test sees its own earlier saves. Needed for
 * Task 13: `group_work_amount`'s visibility depends on a `confirm_group`
 * answered moments earlier in the SAME test.
 */
function currentAnswers(): Answer[] {
  const seen = new Set<string>();
  const out: Answer[] = [];
  for (let i = savedRows.length - 1; i >= 0; i--) {
    const row = savedRows[i];
    if (seen.has(row.answer.questionId)) continue;
    seen.add(row.answer.questionId);
    out.push(row.answer);
  }
  return out;
}
const listAnswers = vi.fn(async (_leadId: string) => currentAnswers());
/**
 * The round-3 fix's scope-filtered `outstanding` (and, before that, the
 * outstanding-based `answerScope` miss-branch allow) both read this. Backed
 * by `state.answerScopes` so a test can populate it directly rather than
 * this file re-simulating what a real save would have stamped.
 */
const listAnswerScopes = vi.fn(
  async (_leadId: string): Promise<ReadonlyMap<string, string | null> | null> =>
    state.answerScopes,
);
/**
 * What `listAnswerScopes` would return after this test's own POSTs — the real
 * store's reduction, rebuilt from `saveAnswer`'s call history.
 *
 * ⚠️ EVERY SAVED QUESTION ID IS PRESENT, with `null` where the route stamped
 * no scope. That is what both store implementations do (`scope_digest ?? null`
 * over every current row — lib/live-questions/store.ts), and it is the whole
 * mechanism of the defect this exists to catch: `splitByScope` reads a PRESENT
 * key with a null digest as "predates the scope columns" and re-asks the group
 * on the very next render. Other suites already seed non-empty maps and cover
 * staleness in both directions (`app/dashboard/questions/page.test.tsx` with
 * real digests, `app/dashboard/page.test.tsx` with a non-empty map) — what was
 * actually missing here was a MOTOR group plus a map derived from what THIS
 * route persisted, nulls included, which is what this helper adds.
 */
function persistedAnswerScopes(): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const row of savedRows) {
    out.set(row.answer.questionId, row.scopeDigest ?? null);
  }
  return out;
}
/**
 * The batch proposals Task 13's route rebuilds the form from. `none` when
 * `state.proposals` is empty (the pre-existing default), `ready` once a test
 * opts a merchant in — mirrors `loadCaseProposals`'s own real return shape
 * closely enough for `buildExpenseForm` to consume it.
 */
const loadCaseProposals = vi.fn(async (_leadId: string) =>
  state.proposals.length > 0
    ? {
        kind: "ready" as const,
        proposals: state.proposals,
        missingMerchantKeys: [] as string[],
        batchId: "batch-1",
      }
    : { kind: "none" as const },
);
vi.mock("@/lib/live-questions/case-proposals", () => ({
  loadCaseProposals: (leadId: string) => loadCaseProposals(leadId),
}));
vi.mock("@/lib/live-questions/store", () => ({
  getLiveQuestionStore: () => ({
    saveAnswer: (input: { answer: Answer }) => saveAnswer(input),
    saveAnswers: (inputs: readonly { answer: Answer }[]) => saveAnswers(inputs),
    saveMethodLock: (owner: unknown, lock: unknown) =>
      saveMethodLock(owner, lock),
    listAnswers: (leadId: string) => listAnswers(leadId),
    listAnswerScopes: (leadId: string) => listAnswerScopes(leadId),
    listMethodLocks: (owner: unknown) => listMethodLocks(owner),
    listVehicles: (owner: unknown) => listVehicles(owner),
    // Forwards the KIND too. This wrapper names its arguments explicitly, so a
    // new one is silently dropped unless it is added here — which is what the
    // "never trusting the body" test caught when `kind` was introduced.
    createVehicle: (owner: unknown, label: string, kind: string) =>
      createVehicle(owner, label, kind),
    promoteLeadArtefacts: (leadId: string, profileId: string) =>
      promoteLeadArtefacts(leadId, profileId),
  }),
}));

/** The token door's lead resolver — the ONLY source of a lead on that path. */
const findLeadForUnexpiredToken = vi.fn(async (token: string) =>
  token === "tok-good" ? "lead-from-token" : null,
);
vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    findLeadForUnexpiredToken: (token: string) =>
      findLeadForUnexpiredToken(token),
  }),
}));

/**
 * The token path reads the tax year off the lead rather than off an
 * `AdoptableCase`, because it has no session to derive one from.
 */
const taxYearFor = vi.fn(async (_leadId: string) => state.tokenLeadTaxYear);
vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({ taxYearFor: (leadId: string) => taxYearFor(leadId) }),
}));

/**
 * The Task 6 dual-write spy. Resolves `true` by default (a successful fan-out)
 * so every PRE-EXISTING test — none of which asserts on this — keeps its
 * unchanged behaviour; the disposition-fan-out describe below overrides it per
 * test to exercise the failure-swallowing path.
 */
const saveDispositions = vi.fn(async (_inputs: readonly unknown[]) => true);
/**
 * The READ side, which the route now also calls: the per-line decisions are
 * threaded into the visibility rebuild (`buildExpenseForm` and the
 * `askableQuestion` probe) so the route's notion of "still outstanding" matches
 * the screen's. Empty by default, which is the state every test here is in —
 * none of them writes a disposition first.
 */
const listDispositions = vi.fn(async (_leadId: string) => new Map());
vi.mock("@/lib/dispositions/store", () => ({
  getDispositionStore: () => ({
    saveDispositions: (inputs: readonly unknown[]) => saveDispositions(inputs),
    listDispositions: (leadId: string) => listDispositions(leadId),
  }),
}));

/** The vehicle this session's profile owns, for the ownership checks below. */
const OWNED_VEHICLE = {
  id: "veh-van",
  label: "White Transit",
  kind: "van",
} as const;

/**
 * Merchant-group fixtures for Task 13's visibility/scope tests — a builders
 * merchant (materials → the "Tools & materials" card's `split()` fields), a
 * workwear supplier (protective clothing → the "Boots & clothing" card), and a
 * mobile network (phone → the always-visible work-use-percent field). Real
 * `CandidateLine`/`MerchantGroup`/`Proposal` shapes, built with `asProposal`
 * exactly as the categoriser does, so `buildExpenseForm` sees genuine data
 * rather than a shortcut.
 */
const TRAVIS_PERKINS_GROUP = {
  merchantKey: "travis perkins",
  exampleDescription: "TRAVIS PERKINS",
  totalPence: 800_000,
  lines: [
    {
      date: "2025-04-10",
      description: "TRAVIS PERKINS",
      moneyOutPence: 500_000,
    },
    {
      date: "2025-05-12",
      description: "TRAVIS PERKINS",
      moneyOutPence: 300_000,
    },
  ],
};
const TRAVIS_PERKINS_PROPOSAL: Proposal = asProposal({
  group: TRAVIS_PERKINS_GROUP,
  outcome: {
    kind: "proposed",
    category: "materials",
    confidence: "high",
    reason: "Builders merchant.",
  },
});

const ARCO_GROUP = {
  merchantKey: "arco",
  exampleDescription: "ARCO LTD",
  totalPence: 12_000,
  lines: [
    { date: "2025-06-01", description: "ARCO LTD", moneyOutPence: 12_000 },
  ],
};
const ARCO_PROPOSAL: Proposal = asProposal({
  group: ARCO_GROUP,
  outcome: {
    kind: "proposed",
    category: "protective_clothing",
    confidence: "high",
    reason: "Workwear supplier.",
  },
});

const DVLA_GROUP = {
  merchantKey: "dvla",
  exampleDescription: "DVLA",
  totalPence: 6_000,
  lines: [{ date: "2025-07-01", description: "DVLA", moneyOutPence: 6_000 }],
};
const DVLA_PROPOSAL: Proposal = asProposal({
  group: DVLA_GROUP,
  outcome: { kind: "never_allowable", matched: "parking fine" },
});

// A classifier `personal` call on a mobile direct debit — the ordinary case
// the BLOCKING round-2 finding names: rescued into `phone_and_internet`
// (needs apportionment), it must still be answerable from the runner's
// `apportionment` question even though no card field exists for it yet.
const EE_MOBILE_GROUP = {
  merchantKey: "ee mobile",
  exampleDescription: "EE MOBILE",
  totalPence: 3_600,
  lines: [
    { date: "2025-05-01", description: "EE MOBILE", moneyOutPence: 3_600 },
  ],
};
const EE_MOBILE_PROPOSAL: Proposal = asProposal({
  group: EE_MOBILE_GROUP,
  outcome: {
    kind: "personal",
    confidence: "high",
    reason: "Looks like a personal mobile contract.",
  },
});

/**
 * A fuel merchant — the everyday MOTOR case, and the one no scope test used to
 * cover. `buildExpenseForm` gives a motor group NO per-merchant card at all
 * (`build.ts` pushes it onto `motorGroups` and `continue`s), and the vehicle
 * card that aggregates it is keyed on the VEHICLE id with `merchantKey: ""`
 * fields — so neither `findFieldCard` nor a `form.cards.find(c => c.id ===
 * merchantKey)` can reach it. Every scope assertion before this one used
 * `travis perkins`, a non-motor group that DOES have a card field, which is
 * why the null-scope defect survived three fix rounds.
 */
const SHELL_GROUP = {
  merchantKey: "shell",
  exampleDescription: "SHELL FUEL",
  totalPence: 24_000,
  lines: [
    { date: "2025-04-20", description: "SHELL FUEL", moneyOutPence: 9_000 },
    { date: "2025-06-14", description: "SHELL FUEL", moneyOutPence: 15_000 },
  ],
};
const SHELL_PROPOSAL: Proposal = asProposal({
  group: SHELL_GROUP,
  outcome: {
    kind: "proposed",
    category: "motor_and_fuel",
    confidence: "high",
    reason: "Fuel station.",
  },
});

const VODAFONE_GROUP = {
  merchantKey: "vodafone",
  exampleDescription: "VODAFONE",
  totalPence: 4_000,
  lines: [
    { date: "2025-04-01", description: "VODAFONE", moneyOutPence: 4_000 },
  ],
};
const VODAFONE_PROPOSAL: Proposal = asProposal({
  group: VODAFONE_GROUP,
  outcome: {
    kind: "proposed",
    category: "phone_and_internet",
    confidence: "high",
    reason: "Mobile network.",
  },
});

/**
 * A builders' merchant with THREE lines — the disposition dual-write describe
 * below (Task 6) fans a single group answer out to one row per line, so it
 * needs a group with more than one line to prove the fan-out actually
 * multiplies rather than coincidentally matching a single-line group. High
 * confidence, matching every other `confirm_batch:`-keyed fixture above.
 */
const SCREWFIX_GROUP = {
  merchantKey: "screwfix",
  exampleDescription: "SCREWFIX 402",
  totalPence: 37_000,
  lines: [
    { date: "2025-04-12", description: "SCREWFIX 402", moneyOutPence: 20_000 },
    { date: "2025-05-19", description: "SCREWFIX 402", moneyOutPence: 12_000 },
    { date: "2025-06-02", description: "SCREWFIX 402", moneyOutPence: 5_000 },
  ],
};
const SCREWFIX_PROPOSAL: Proposal = asProposal({
  group: SCREWFIX_GROUP,
  outcome: {
    kind: "proposed",
    category: "materials",
    confidence: "high",
    reason: "Builders' merchant.",
  },
});

import { POST } from "./route";

function post(body: unknown): NextRequest {
  return new Request("http://localhost/api/dashboard/answers", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

const VALID_ANSWER = {
  questionId: "cis_materials_declared",
  kind: "cis_materials_declared",
  materialsPence: 1000,
};

beforeEach(() => {
  paidEdit.paid = false;
  state.profile = {
    id: "profile-1",
    email: "subbie@example.com",
    role: "user",
    display_name: null,
    avatar_url: null,
  };
  state.cases = [
    {
      leadId: "lead-1",
      taxYear: "2025/26",
      maskedName: "J**",
      capturedAt: "2026-01-01",
    },
  ];
  state.reviewComplete = true;
  state.saveAnswerResult = true;
  state.saveMethodLockResult = true;
  state.tokenLeadTaxYear = "2025/26";
  findLeadForUnexpiredToken.mockClear();
  taxYearFor.mockClear();
  promoteLeadArtefacts.mockClear();
  state.locks = [];
  state.vehicles = [OWNED_VEHICLE];
  state.proposals = [];
  state.answerScopes = new Map();
  flags.customerDashboardEnabled = true;
  flags.taxonomySignedOff = true;
  requireCustomerApiSession.mockClear();
  findAdoptableCases.mockClear();
  saveAnswer.mockClear();
  saveAnswers.mockClear();
  // Cleared alongside the two mocks it mirrors — `listAnswers` reads it, so a
  // leftover row would leak one test's answers into the next one's form.
  savedRows.length = 0;
  saveMethodLock.mockClear();
  listMethodLocks.mockClear();
  listVehicles.mockClear();
  createVehicle.mockClear();
  listAnswers.mockClear();
  listAnswerScopes.mockClear();
  loadCaseProposals.mockClear();
  saveDispositions.mockClear();
  // ⚠️ RESET, not merely cleared. The re-answer tests below install a
  // persistent `mockResolvedValue` (including a `null` failed read), and
  // `mockClear` does NOT undo one — so without this line the LAST of them
  // silently disabled the fan-out for every test that ran after it.
  listDispositions.mockClear();
  listDispositions.mockResolvedValue(new Map());
});

it("refuses a paid answer save outside an active draft before any mutation", async () => {
  paidEdit.paid = true;
  const response = await POST(post({ leadId: "lead-1", answer: VALID_ANSWER }));
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ error: "revision_required" });
  expect(saveAnswer).not.toHaveBeenCalled();
  expect(saveAnswers).not.toHaveBeenCalled();
  expect(promoteLeadArtefacts).not.toHaveBeenCalled();
});
it("carries the active draft into a paid answer write", async () => {
  paidEdit.paid = true;
  const response = await POST(
    post({ leadId: "lead-1", answer: VALID_ANSWER, revisionId: "draft" }),
  );
  expect(response.status).toBe(201);
  expect(saveAnswer).toHaveBeenCalledWith(
    expect.objectContaining({ returnRevisionId: "draft" }),
  );
});

describe("POST /api/dashboard/answers", () => {
  it("404s while the customer dashboard is dark, before reading the session", async () => {
    // Both /dashboard pages notFound() on this flag; this route is the only
    // write behind them. Without the gate, "the customer dashboard is off"
    // hid the screens while any signed-in user with a matching lead could
    // still write permanent, trigger-protected answer rows.
    flags.customerDashboardEnabled = false;
    const res = await POST(post({ leadId: "lead-1", answer: VALID_ANSWER }));

    expect(res.status).toBe(404);
    expect(requireCustomerApiSession).not.toHaveBeenCalled();
    expect(findAdoptableCases).not.toHaveBeenCalled();
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("404s when the expense taxonomy is not signed off", async () => {
    // Spec §12: the flow refuses outright. This route mints the Confirmed
    // values every downstream claim is built from, so it must not keep minting
    // them against a taxonomy nobody has signed.
    flags.taxonomySignedOff = false;
    const res = await POST(post({ leadId: "lead-1", answer: VALID_ANSWER }));

    expect(res.status).toBe(404);
    expect(requireCustomerApiSession).not.toHaveBeenCalled();
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("saves a valid answer against a case the session owns", async () => {
    const res = await POST(post({ leadId: "lead-1", answer: VALID_ANSWER }));

    expect(res.status).toBe(201);
    expect(saveAnswer).toHaveBeenCalledWith({
      leadId: "lead-1",
      profileId: "profile-1",
      taxYear: "2025/26",
      answer: VALID_ANSWER,
      prompt: null,
      questionVersion: "3.3",
      choices: null,
    });
  });

  it("re-derives ownership from the SESSION email, never a body field", async () => {
    await POST(post({ leadId: "lead-1", answer: VALID_ANSWER }));
    expect(findAdoptableCases).toHaveBeenCalledWith("subbie@example.com");
  });

  it("rejects a lead id the session does not own, and writes nothing", async () => {
    // The load-bearing case: the body CLAIMS a lead id outside the session's
    // own re-derived set. A body-supplied lead id reaching the store would let
    // any signed-in user write answers onto a stranger's tax case.
    const res = await POST(
      post({ leadId: "someone-elses-lead", answer: VALID_ANSWER }),
    );

    expect(res.status).toBe(404);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("rejects with a specific reason when the lead has no tax year on file, rather than defaulting", async () => {
    // Ruling from review: defaulting to the current tax year would silently
    // stamp it onto both the answer and (for motor_method) the method lock's
    // first_tax_year — the sole record of which year a mileage-vs-actuals
    // choice was locked for. taxYear is never shown in the UI, so a
    // misattribution would be invisible, and a subbie can legitimately be
    // claiming several years back. Same precedent as
    // app/api/prepared-return/route.ts: 400 rather than guess.
    state.cases = [
      { leadId: "lead-1", taxYear: null, maskedName: "J**", capturedAt: "x" },
    ];
    const res = await POST(post({ leadId: "lead-1", answer: VALID_ANSWER }));

    expect(res.status).toBe(400);
    const body = await res.json();
    // A DISTINCT reason from the ownership check's "not_found" — conflating
    // the two would hide this failure mode behind the security one.
    expect(body.error).toBe("lead_missing_tax_year");
    expect(saveAnswer).not.toHaveBeenCalled();
    expect(saveMethodLock).not.toHaveBeenCalled();
  });

  it("also persists a method lock, keyed on the VEHICLE, when the answer is motor_method", async () => {
    // ⚠️ ACTUALS, not mileage (22 Sep 2026). This used to write a NEW mileage
    // lock, which is precisely what the withdrawal now refuses; the property
    // it proves — that a lock is written, owned by the profile and keyed on
    // the vehicle — is unchanged and holds on either method.
    const motorAnswer = {
      questionId: `motor_method:${OWNED_VEHICLE.id}`,
      kind: "motor_method",
      vehicleId: OWNED_VEHICLE.id,
      method: "actuals",
      businessMiles: null,
    };
    await POST(post({ leadId: "lead-1", answer: motorAnswer }));

    expect(saveMethodLock).toHaveBeenCalledTimes(1);
    const [owner, lock] = saveMethodLock.mock.calls[0] as [
      unknown,
      { vehicleId: string; method: string; firstTaxYear: string },
    ];
    // The PROFILE owns it on the session path — the lock is a per-person fact
    // that has to outlast this lead (a new tax year means a new leads row).
    expect(owner).toEqual({ kind: "profile", profileId: "profile-1" });
    // The vehicle is what HMRC's rule turns on — a lock without it binds the
    // person, which is the rule Aaron superseded on 2026-08-10.
    expect(lock.vehicleId).toBe(OWNED_VEHICLE.id);
    expect(lock.method).toBe("actuals");
    expect(lock.firstTaxYear).toBe("2025/26");
  });

  it("REFUSES to put a vehicle on mileage for the first time", async () => {
    // ⛔ REFUSED SERVER-SIDE, not merely hidden on screen, because this answer
    // WRITES A LOCK: a crafted request would bind the vehicle to mileage for
    // as long as the subbie uses it, and gov.uk gives us no way back out.
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: `motor_method:${OWNED_VEHICLE.id}`,
          kind: "motor_method",
          vehicleId: OWNED_VEHICLE.id,
          method: "mileage",
          businessMiles: 1200,
        },
      }),
    );

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "mileage_withdrawn" });
    expect(saveMethodLock).not.toHaveBeenCalled();
  });

  it("STILL accepts mileage for a vehicle already locked to it", async () => {
    // ⛔ THE HALF THE WITHDRAWAL MUST NOT TAKE WITH IT. gov.uk: "Once you use
    // the flat rates for a vehicle, you must continue to do so as long as you
    // use that vehicle for your business." Refusing this would strand a
    // locked subbie with no answerable question, and the only way past it
    // would be an actuals answer that breaks the rule.
    state.locks = [
      {
        vehicleId: OWNED_VEHICLE.id,
        method: "mileage",
        firstTaxYear: "2024/25",
        chosenAt: "2024-06-01T00:00:00Z",
      },
    ];

    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: `motor_method:${OWNED_VEHICLE.id}`,
          kind: "motor_method",
          vehicleId: OWNED_VEHICLE.id,
          method: "mileage",
          businessMiles: 1200,
        },
      }),
    );

    expect(res.status).toBe(201);
  });

  it("REFUSES a method that contradicts the vehicle's existing lock", async () => {
    // gov.uk: "Once you use the flat rates for a vehicle, you must continue to
    // do so as long as you use that vehicle for your business."
    //
    // Under the per-person key this was enforced by SILENCE — the question was
    // simply never re-asked. It cannot be now: the method question is asked
    // every year to collect that year's mileage, so this route is the only
    // place the lock can bite. Without it the answer and the claim would
    // silently disagree — the claim right, the screen wrong.
    state.locks = [
      {
        vehicleId: OWNED_VEHICLE.id,
        method: "mileage",
        chosenAt: "2025-06-01T00:00:00.000Z",
        firstTaxYear: "2025/26",
      },
    ];
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: `motor_method:${OWNED_VEHICLE.id}`,
          kind: "motor_method",
          vehicleId: OWNED_VEHICLE.id,
          method: "actuals",
          businessMiles: null,
        },
      }),
    );

    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("method_locked");
    expect(saveAnswer).not.toHaveBeenCalled();
    expect(saveMethodLock).not.toHaveBeenCalled();
  });

  it("ACCEPTS re-answering with the same method a vehicle is already locked to", async () => {
    // Re-answering is how this year's mileage is collected for a returning
    // subbie, so it must not 409 — the store keeps the earliest lock per
    // vehicle, making the extra row harmless.
    state.locks = [
      {
        vehicleId: OWNED_VEHICLE.id,
        method: "mileage",
        chosenAt: "2025-06-01T00:00:00.000Z",
        firstTaxYear: "2025/26",
      },
    ];
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: `motor_method:${OWNED_VEHICLE.id}`,
          kind: "motor_method",
          vehicleId: OWNED_VEHICLE.id,
          method: "mileage",
          businessMiles: 9_000,
        },
      }),
    );

    expect(res.status).toBe(201);
    expect(saveAnswer).toHaveBeenCalledTimes(1);
  });

  it("REFUSES a vehicle id the session's profile does not own", async () => {
    // The same class of hole `leadId` is re-derived to close: without this,
    // knowing (or guessing) a vehicle id would let one customer record a
    // regulated method choice against a stranger's van.
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "motor_method:veh-someone-else",
          kind: "motor_method",
          vehicleId: "veh-someone-else",
          method: "mileage",
          businessMiles: 1200,
        },
      }),
    );

    expect(res.status).toBe(404);
    expect(saveAnswer).not.toHaveBeenCalled();
    expect(saveMethodLock).not.toHaveBeenCalled();
  });

  it("MINTS vehicle ids server-side for a roster answer, never trusting the body", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "vehicle_roster",
          kind: "vehicle_roster",
          vehicles: [
            {
              id: OWNED_VEHICLE.id,
              label: OWNED_VEHICLE.label,
              // Ignored by the route for an EXISTING vehicle (the stored kind
              // wins) — only needs to be a valid kind to pass validation.
              kind: "van",
            },
            { id: null, label: "Blue Astra", kind: "car" },
          ],
        },
      }),
    );

    expect(res.status).toBe(201);
    expect(createVehicle).toHaveBeenCalledTimes(1);
    expect(createVehicle).toHaveBeenCalledWith(
      { kind: "profile", profileId: "profile-1" },
      "Blue Astra",
      "car",
    );
    const [saved] = saveAnswer.mock.calls[0] as [
      { answer: { vehicles: { id: string }[] } },
    ];
    // Every stored id is a real one — the null the client sent is gone.
    expect(saved.answer.vehicles.every((v) => typeof v.id === "string")).toBe(
      true,
    );
  });

  it("REFUSES a roster claiming a vehicle the profile does not own", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "vehicle_roster",
          kind: "vehicle_roster",
          vehicles: [
            { id: "veh-someone-else", label: "Not mine", kind: "van" },
          ],
        },
      }),
    );

    expect(res.status).toBe(404);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  // REFUSED, not defaulted. Defaulting an absent kind to car/van is exactly how
  // a motorcycle would land on the 45p rate without anyone choosing it.
  // "I didn't use a vehicle" — a real answer since the roster became
  // unconditional (2026-08-25), and the route used to 400 it. Refusing it here
  // is what would leave a subbie with no vehicle on a screen whose only button
  // is disabled. It cannot strand motor spend: buildQuestions offers the empty
  // answer only when there is none, and re-asks the roster if one turns up.
  it("ACCEPTS an empty roster as the no-vehicle answer", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "vehicle_roster",
          kind: "vehicle_roster",
          vehicles: [],
        },
      }),
    );

    expect(res.status).toBe(201);
    const [saved] = saveAnswer.mock.calls[0] as [
      { answer: { vehicles: unknown[] } },
    ];
    expect(saved.answer.vehicles).toEqual([]);
  });

  it("rejects a roster entry with no vehicle kind", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "vehicle_roster",
          kind: "vehicle_roster",
          vehicles: [{ id: null, label: "Blue Astra" }],
        },
      }),
    );

    expect(res.status).toBe(400);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  // The kind of an EXISTING vehicle comes from its stored row, so a body
  // claiming a motorcycle is a van cannot buy the car-and-van mileage rate.
  it("ignores a body that re-declares an owned vehicle's kind", async () => {
    await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "vehicle_roster",
          kind: "vehicle_roster",
          vehicles: [
            {
              id: OWNED_VEHICLE.id,
              label: OWNED_VEHICLE.label,
              kind: "motorcycle",
            },
          ],
        },
      }),
    );

    const [saved] = saveAnswer.mock.calls[0] as [
      { answer: { vehicles: { kind: string }[] } },
    ];
    expect(saved.answer.vehicles[0].kind).toBe(OWNED_VEHICLE.kind);
  });

  it("writes no method lock for a non-motor answer", async () => {
    await POST(post({ leadId: "lead-1", answer: VALID_ANSWER }));
    expect(saveMethodLock).not.toHaveBeenCalled();
  });

  it("rejects a body that isn't JSON at all", async () => {
    const res = await POST(
      new Request("http://localhost/api/dashboard/answers", {
        method: "POST",
        body: "not json",
      }) as unknown as NextRequest,
    );
    expect(res.status).toBe(400);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("rejects an answer missing its required fields for its own kind", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: { questionId: "x", kind: "apportionment" }, // no privateUsePercent
      }),
    );
    expect(res.status).toBe(400);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("rejects a category that isn't one of the nine expense categories", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "place_unknown:x",
          kind: "place_unknown",
          category: "not_a_real_category",
        },
      }),
    );
    expect(res.status).toBe(400);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("accepts a personal_spend answer left untouched (category: null means 'not a business cost')", async () => {
    // Unlike confirm_batch/confirm_group, `null` here is the EXPECTED answer —
    // the sweep's default, "leave it out" — not "no override". Regression test
    // for the missing switch case that 400ed every answer this screen posted.
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "personal_spend:x",
          kind: "personal_spend",
          category: null,
        },
      }),
    );
    expect(res.status).toBe(201);
    expect(saveAnswer).toHaveBeenCalledTimes(1);
  });

  it("accepts a personal_spend answer with a real category (the customer rescues it as business)", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "personal_spend:x",
          kind: "personal_spend",
          category: "materials",
        },
      }),
    );
    expect(res.status).toBe(201);
    expect(saveAnswer).toHaveBeenCalledTimes(1);
  });

  it("rejects a fractional Pence amount — this table is append-only, so a malformed figure can never be corrected", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "cash_withdrawal:x",
          kind: "cash_withdrawal",
          category: "materials",
          spentPence: 300.5,
        },
      }),
    );
    expect(res.status).toBe(400);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("rejects a fractional or negative additionalPence the same way", async () => {
    // The other Pence field, and the one the missing-vehicle-costs screen
    // produces — `parseAmountToPence` reads "-50" and "(50)" as negatives.
    for (const additionalPence of [12.5, -500]) {
      const res = await POST(
        post({
          leadId: "lead-1",
          answer: {
            questionId: "missing_vehicle_costs",
            kind: "missing_vehicle_costs",
            additionalPence,
          },
        }),
      );
      expect(res.status).toBe(400);
    }
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("rejects a private-use share above 100", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: `vehicle_private_use:${OWNED_VEHICLE.id}`,
          kind: "vehicle_private_use",
          vehicleId: OWNED_VEHICLE.id,
          privateUsePercent: 101,
        },
      }),
    );
    expect(res.status).toBe(400);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("saves one van's finance provider and rejects a purchase outside the tax year", async () => {
    const finance = {
      questionId: `van_details:${OWNED_VEHICLE.id}`,
      kind: "van_details",
      vehicleId: OWNED_VEHICLE.id,
      onFinance: true,
      financeProvider: "Close Brothers",
      boughtMonth: null,
      purchasePence: null,
    };
    const accepted = await POST(post({ leadId: "lead-1", answer: finance }));
    expect(accepted.status).toBe(201);
    expect(saveAnswer).toHaveBeenCalledWith(
      expect.objectContaining({ answer: finance }),
    );

    saveAnswer.mockClear();
    const outsideYear = await POST(
      post({
        leadId: "lead-1",
        answer: {
          ...finance,
          onFinance: false,
          financeProvider: null,
          boughtMonth: "2024-05",
          purchasePence: 695_000,
        },
      }),
    );
    expect(outsideYear.status).toBe(400);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("rejects an acquisition cost on a car NOT bought this year", async () => {
    // A cost on a car bought earlier would be read as a pool balance it isn't.
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: `vehicle_acquisition:${OWNED_VEHICLE.id}`,
          kind: "vehicle_acquisition",
          vehicleId: OWNED_VEHICLE.id,
          acquiredInTaxYear: false,
          costPence: 2_000_000,
        },
      }),
    );
    expect(res.status).toBe(400);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("rejects a missing cost on a car bought this year", async () => {
    // A car bought this year with no cost has nothing to compute an allowance
    // from.
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: `vehicle_acquisition:${OWNED_VEHICLE.id}`,
          kind: "vehicle_acquisition",
          vehicleId: OWNED_VEHICLE.id,
          acquiredInTaxYear: true,
          costPence: null,
        },
      }),
    );
    expect(res.status).toBe(400);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("accepts an acquisition answer that carries both the boolean and the cost consistently", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: `vehicle_acquisition:${OWNED_VEHICLE.id}`,
          kind: "vehicle_acquisition",
          vehicleId: OWNED_VEHICLE.id,
          acquiredInTaxYear: true,
          costPence: 2_000_000,
        },
      }),
    );
    expect(res.status).toBe(201);
    expect(saveAnswer).toHaveBeenCalledTimes(1);
  });

  it("rejects a vehicleId that is not on the caller's roster", async () => {
    // Same ownership re-check already enforced for motor_method,
    // vehicle_attribution and missing_vehicle_costs — a stranger's vehicle id
    // must 404 here too, not merely fail shape validation. This is a DIFFERENT
    // status from the brief's own illustrative snippet (which wrote 400): the
    // route's existing ownership check ("REFUSES a vehicle id the session's
    // profile does not own", above) already established 404 as the answer for
    // exactly this class of rejection, so this test follows that precedent
    // rather than the brief's shorthand.
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "vehicle_co2:someone-elses-car",
          kind: "vehicle_co2",
          vehicleId: "someone-elses-car",
          co2GramsPerKm: 120,
        },
      }),
    );
    expect(res.status).toBe(404);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("accepts a valid CO2 answer for an owned car", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: `vehicle_co2:${OWNED_VEHICLE.id}`,
          kind: "vehicle_co2",
          vehicleId: OWNED_VEHICLE.id,
          co2GramsPerKm: 120,
        },
      }),
    );
    expect(res.status).toBe(201);
  });

  it("accepts a turnover declaration with both figures", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "turnover_declared",
          kind: "turnover_declared",
          turnoverPence: 3_000_000,
          cisDeductedPence: 600_000,
        },
      }),
    );
    expect(res.status).toBe(201);
    expect(saveAnswer).toHaveBeenCalled();
  });

  it("accepts a CIS materials declaration, including a zero", async () => {
    // Zero is "my statements show no materials" — a real answer that must be
    // storable, or the question can never be cleared.
    for (const materialsPence of [800_000, 0]) {
      const res = await POST(
        post({
          leadId: "lead-1",
          answer: {
            questionId: "cis_materials_declared",
            kind: "cis_materials_declared",
            materialsPence,
          },
        }),
      );
      expect(res.status).toBe(201);
    }
  });

  it("rejects fractional or negative CIS materials pence", async () => {
    for (const materialsPence of [800_000.5, -100]) {
      const res = await POST(
        post({
          leadId: "lead-1",
          answer: {
            questionId: "cis_materials_declared",
            kind: "cis_materials_declared",
            materialsPence,
          },
        }),
      );
      expect(res.status).toBe(400);
    }
  });

  it("accepts CIS materials LARGER than a turnover already declared", async () => {
    // Deliberately not cross-validated. The two arrive as separate answers in
    // either order, so a rule rejecting materials above turnover would reject a
    // truthful figure typed first. Their relationship is a second-check
    // concern, not a validity one.
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "cis_materials_declared",
          kind: "cis_materials_declared",
          materialsPence: 99_000_000,
        },
      }),
    );
    expect(res.status).toBe(201);
  });

  it("rejects a turnover declaration missing its CIS figure", async () => {
    // BOTH are required: a turnover with no CIS figure would compute a refund
    // of the entire tax due. Zero is a real answer (gross-payment status) and
    // is accepted; absent is not.
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "turnover_declared",
          kind: "turnover_declared",
          turnoverPence: 3_000_000,
        },
      }),
    );
    expect(res.status).toBe(400);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("rejects fractional or negative turnover pence", async () => {
    for (const turnoverPence of [3_000_000.5, -100]) {
      const res = await POST(
        post({
          leadId: "lead-1",
          answer: {
            questionId: "turnover_declared",
            kind: "turnover_declared",
            turnoverPence,
            cisDeductedPence: 600_000,
          },
        }),
      );
      expect(res.status).toBe(400);
    }
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("rejects a negative Pence amount", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "cash_withdrawal:x",
          kind: "cash_withdrawal",
          category: "materials",
          spentPence: -500,
        },
      }),
    );
    expect(res.status).toBe(400);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("ACCEPTS a fractional mileage count — they are counts, not pence", async () => {
    // ⚠️ NEEDS A LOCK IN PLACE (22 Sep 2026). This test is about the
    // VALIDATOR accepting a fractional count, not about the method, but
    // mileage is the only kind that carries miles at all — so the vehicle has
    // to be one that may still answer mileage.
    state.locks = [
      {
        vehicleId: OWNED_VEHICLE.id,
        method: "mileage",
        firstTaxYear: "2024/25",
        chosenAt: "2024-06-01T00:00:00Z",
      },
    ];
    const fractionalMiles = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: `motor_method:${OWNED_VEHICLE.id}`,
          kind: "motor_method",
          vehicleId: OWNED_VEHICLE.id,
          method: "mileage",
          businessMiles: 8_200.5,
        },
      }),
    );
    expect(fractionalMiles.status).toBe(201);
  });

  it("still rejects a negative or non-finite count field", async () => {
    // Relaxing "integer" must not relax "non-negative and real" with it —
    // negative miles or hours are not a legitimate answer in either direction.
    const negativeMiles = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: `motor_method:${OWNED_VEHICLE.id}`,
          kind: "motor_method",
          vehicleId: OWNED_VEHICLE.id,
          method: "mileage",
          businessMiles: -100,
        },
      }),
    );
    expect(negativeMiles.status).toBe(400);

    const notANumber = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "use_of_home_hours",
          kind: "use_of_home_hours",
          hoursPerMonth: "twelve",
        },
      }),
    );
    expect(notANumber.status).toBe(400);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("401s when there is no signed-in session, and derives nothing", async () => {
    state.profile = null;
    const res = await POST(post({ leadId: "lead-1", answer: VALID_ANSWER }));
    expect(res.status).toBe(401);
    expect(findAdoptableCases).not.toHaveBeenCalled();
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  // 403 rather than 401, and it must derive nothing: the caller is a known
  // customer who simply has not presented their second factor.
  it("403s a caller who owes a second factor, and derives nothing", async () => {
    mfaGateRefuses.mockReturnValueOnce(true);
    const res = await POST(post({ leadId: "lead-1", answer: VALID_ANSWER }));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("mfa_required");
    expect(findAdoptableCases).not.toHaveBeenCalled();
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("500s when the store write fails, and reports failure rather than ok", async () => {
    state.saveAnswerResult = false;
    const res = await POST(post({ leadId: "lead-1", answer: VALID_ANSWER }));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.ok).not.toBe(true);
  });

  // ⚠️ `null` MEANS THE READ FAILED (lib/live-questions/store.ts's own
  // doc on `listAnswerScopes`) — "we could not read what these answers
  // were about" is NOT the same as "they have no scope", and treating it
  // as the latter would apply every stored answer as still current,
  // reopening the claim-widening defect `splitByScope` exists to close.
  // Same posture as the render pages (`LoadFailureNotice` on a `null`
  // read) — refuse outright rather than guess.
  it("503s when the answer-scopes read fails, rather than guessing nothing is stale", async () => {
    listAnswerScopes.mockResolvedValueOnce(null);
    const res = await POST(post({ leadId: "lead-1", answer: VALID_ANSWER }));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("answer_scopes_unavailable");
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  /**
   * ⚠️ THE 503 MUST COME BEFORE THE METHOD LOCK IS WRITTEN. The lock is
   * append-only and permanent, and the store keeps the FIRST one per vehicle,
   * so a lock committed under a 503 is unrecoverable from the customer's
   * side: they are told the save failed, retry with the other method, and get
   * `409 method_locked` for ever — for a choice they were told was not
   * recorded. The scopes read used to sit below this write.
   */
  it("writes no method lock when the answer-scopes read fails", async () => {
    listAnswerScopes.mockResolvedValueOnce(null);
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: `motor_method:${OWNED_VEHICLE.id}`,
          kind: "motor_method",
          vehicleId: OWNED_VEHICLE.id,
          method: "mileage",
          businessMiles: 4_000,
        },
      }),
    );
    expect(res.status).toBe(503);
    expect(saveMethodLock).not.toHaveBeenCalled();
    expect(saveAnswer).not.toHaveBeenCalled();
  });
});

describe("isValidAnswer — the new expense-form kinds", () => {
  // Reached through the route, since isValidAnswer is module-private.
  async function post(answer: unknown) {
    return await POST(
      new Request("http://localhost/api/dashboard/answers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ leadId: "lead-1", answer }),
      }),
    );
  }

  it("stores a boolean stay-away answer and rejects a string", async () => {
    const accepted = await post({
      questionId: "stays_away",
      kind: "stays_away",
      staysAway: false,
    });
    expect(accepted.status).toBe(201);
    expect(saveAnswer).toHaveBeenCalledWith(
      expect.objectContaining({
        answer: {
          questionId: "stays_away",
          kind: "stays_away",
          staysAway: false,
        },
      }),
    );
    const invalid = await post({
      questionId: "stays_away",
      kind: "stays_away",
      staysAway: "false",
    });
    expect(invalid.status).toBe(400);
  });

  it("accepts a group work amount in whole pence", async () => {
    const res = await post({
      questionId: "group_work_amount:travis perkins",
      kind: "group_work_amount",
      merchantKey: "travis perkins",
      workPence: 786_000,
    });
    expect(res.status).toBe(201);
  });

  it("refuses a fractional or negative group work amount", async () => {
    for (const workPence of [1.5, -1]) {
      const res = await post({
        questionId: "group_work_amount:travis perkins",
        kind: "group_work_amount",
        merchantKey: "travis perkins",
        workPence,
      });
      expect(res.status).toBe(400);
    }
  });

  it("accepts additional expense rows and an empty list", async () => {
    for (const items of [
      [],
      [
        {
          id: "8144c76d-b41b-4494-8142-61891d95ef3f",
          label: "Site radio",
          group: "tools_and_equipment",
          category: "tools_and_equipment",
          month: "2025-09",
          workPence: 4_500,
        },
      ],
    ]) {
      const res = await post({
        questionId: "additional_expenses",
        kind: "additional_expenses",
        items,
      });
      expect(res.status).toBe(201);
    }
  });

  it("refuses an additional expense row with no label", async () => {
    const res = await post({
      questionId: "additional_expenses",
      kind: "additional_expenses",
      items: [
        {
          id: "8144c76d-b41b-4494-8142-61891d95ef3f",
          label: "  ",
          group: "tools_and_equipment",
          category: "tools_and_equipment",
          month: "2025-09",
          workPence: 4_500,
        },
      ],
    });
    expect(res.status).toBe(400);
  });

  it("applies the same month and category validation to session and token writes", async () => {
    const valid = {
      questionId: "additional_expenses",
      kind: "additional_expenses",
      items: [
        {
          id: "8144c76d-b41b-4494-8142-61891d95ef3f",
          label: "Site radio",
          group: "tools_and_equipment",
          category: "tools_and_equipment",
          month: "2025-09",
          workPence: 4_500,
        },
      ],
    };
    for (const ownership of [
      { kind: "session", leadId: "lead-1" },
      { kind: "token", token: "tok-good" },
    ]) {
      const good = await POST(
        new Request("http://localhost/api/dashboard/answers", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ownership, answer: valid }),
        }),
      );
      expect(good.status).toBe(201);
      for (const changes of [{ month: "2026-04" }, { group: "food" }]) {
        const bad = await POST(
          new Request("http://localhost/api/dashboard/answers", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              ownership,
              answer: {
                ...valid,
                items: [{ ...valid.items[0], ...changes }],
              },
            }),
          }),
        );
        expect(bad.status).toBe(400);
      }
    }
  });

  // ⚠️ The drafts must NOT be accepted AS-IS. They carry a WORK-use
  // percentage, and everything downstream stores PRIVATE use — storing one
  // where a private-use percentage belongs is the four-fold under-claim.
  // isValidAnswer still returns false for them, exactly as it does for
  // vehicle_roster; Task 13's route converts them separately (below) rather
  // than loosening this check.
  it("still refuses a work-use draft from isValidAnswer's own shape check", async () => {
    const res = await post({
      questionId: "apportionment:vodafone",
      kind: "apportionment_work_use",
      merchantKey: "vodafone",
      workUsePercent: 70,
    });
    // Task 13 makes this reachable via the SEPARATE draft-conversion path
    // (see "work-use drafts" below) — this only proves isValidAnswer itself
    // never grew a case for it.
    expect(res.status).toBe(201);
    const [saved] = saveAnswer.mock.calls.at(-1) as [{ answer: Answer }];
    expect(saved.answer.kind).toBe("apportionment");
  });
});

describe("work-use drafts", () => {
  beforeEach(() => {
    // A real phone card so the conversion is checked against a genuine
    // always-visible field, not merely the "no card found → allow" fallback.
    state.proposals = [VODAFONE_PROPOSAL];
  });

  it("stores 80% work use as 20% private use", async () => {
    // ⚠️ THE FOUR-FOLD UNDER-CLAIM, guarded at the boundary that writes. The
    // conversion is server-side so a client bug cannot become a wrong claim.
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "apportionment:vodafone",
          kind: "apportionment_work_use",
          merchantKey: "vodafone",
          workUsePercent: 80,
        },
      }),
    );
    expect(res.status).toBe(201);
    const [saved] = saveAnswer.mock.calls.at(-1) as [{ answer: Answer }];
    expect(saved.answer.kind).toBe("apportionment");
    expect(saved.answer).toMatchObject({ privateUsePercent: 20 });
  });

  it("refuses a work-use percentage outside 0..100", async () => {
    for (const workUsePercent of [-1, 101, Number.NaN]) {
      const res = await POST(
        post({
          leadId: "lead-1",
          answer: {
            questionId: "apportionment:vodafone",
            kind: "apportionment_work_use",
            merchantKey: "vodafone",
            workUsePercent,
          },
        }),
      );
      expect(res.status).toBe(400);
    }
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("checks vehicle ownership on a vehicle work-use draft", async () => {
    // Converted FIRST, then refused by the SAME ownsVehicle check every other
    // vehicle-scoped kind already runs — not a second copy of it.
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "vehicle_private_use:someone-elses-van",
          kind: "vehicle_work_use",
          vehicleId: "someone-elses-van",
          workUsePercent: 80,
        },
      }),
    );
    expect(res.status).toBe(404);
    expect(saveAnswer).not.toHaveBeenCalled();
  });
});

describe("the visibility refusal", () => {
  beforeEach(() => {
    state.proposals = [TRAVIS_PERKINS_PROPOSAL, ARCO_PROPOSAL, DVLA_PROPOSAL];
  });

  it("refuses a work amount for a group answered None", async () => {
    // Otherwise the claim does not match the answer the subbie gave. The
    // client reveals live for responsiveness; the SERVER decides what is
    // answerable.
    //
    // ⚠️ `confirm_batch:`, because TRAVIS_PERKINS_PROPOSAL is HIGH confidence
    // and that is the id its confirmation is asked and stored under. Under
    // `confirm_group:` this test still went 400 — but for the wrong reason
    // (the group read as UNANSWERED rather than as declined), so it proved
    // nothing about the None state it names.
    const confirmed = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "confirm_batch:travis perkins",
          kind: "confirm_batch",
          accepted: false,
          category: "materials",
        },
      }),
    );
    expect(confirmed.status).toBe(201);

    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "group_work_amount:travis perkins",
          kind: "group_work_amount",
          merchantKey: "travis perkins",
          workPence: 786_000,
        },
      }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("not_answerable");
  });

  // ⚠️ THE FIX for the `answerScope` fail-open: a `never_allowable` group's
  // card carries `fields: []` (`excludedCard`, lib/expense-form/build.ts) —
  // no `group_work_amount`/`apportionment` field ever existed for DVLA to
  // reveal, so `findFieldCard` misses. The generic "no card carries this
  // questionId ⇒ allow" reading (correct for kinds the form never renders at
  // all) used to fold this in too, silently persisting a work amount for a
  // deny-listed merchant with 201. `answerScope` now checks, on that miss,
  // whether a CARD exists for the merchant either of these two kinds names
  // and refuses when one does.
  it("refuses a work amount for a never_allowable merchant with no confirm/rescue field to have granted it", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "group_work_amount:dvla",
          kind: "group_work_amount",
          merchantKey: "dvla",
          workPence: 1_000,
        },
      }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("not_answerable");
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("refuses an apportionment for a never_allowable merchant with no confirm/rescue field to have granted it", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "apportionment:dvla",
          kind: "apportionment",
          privateUsePercent: 20,
        },
      }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("not_answerable");
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  /**
   * THE OTHER SIDE OF THE SAME SET, pinned so the two decisions cannot be
   * conflated later.
   *
   * `confirm_batch:` is one of the five GROUP-SCOPED prefixes, so it now gets
   * a real scope stamped (that is the round-4 fix). It is NOT one of the two
   * REFUSAL kinds, and must not become one: `refusalMerchantKey` covers
   * `group_work_amount` and `apportionment` only, because only those two are
   * gated by a prior confirm/rescue field. Deriving the refusal from the
   * scope set instead — the obvious "simplification", now that both need a
   * merchant key — would 400 this POST, and with it every confirmation on a
   * fieldless card.
   *
   * DVLA is the sharpest shape available: its card exists (`excludedCard`)
   * with `fields: []`, and no `confirm_batch:dvla` question is ever asked (a
   * deny-list hit is never interrogated), so BOTH halves of the refusal test
   * hold — card present, question not outstanding — and only the narrowness
   * of the kind set keeps this a 201.
   */
  it("still accepts a confirm_batch on a fieldless card — the scope set is wider than the refusal set", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "confirm_batch:dvla",
          kind: "confirm_batch",
          accepted: true,
          category: "materials",
        },
      }),
    );
    expect(res.status).toBe(201);
    const [saved] = saveAnswer.mock.calls.at(-1) as [{ scopeDigest?: string }];
    // And it carries the group's OWN scope, so it cannot read stale next render.
    expect(saved.scopeDigest).toMatch(/^[0-9a-f]{64}$/);
  });

  // ⚠️ THE BLOCKING FIX (fix round 2). A `personal`/`unplaceable`/
  // `never_allowable` group rescued into `phone_and_internet` — which
  // `needsCustomerApportionment` — gets a real card with `fields: []` (no
  // `proposed` outcome behind it, so no `confirm_batch`/`confirm_group`
  // choice field to hang an apportionment field on), AND an outstanding
  // `apportionment:<key>` question (`pushApportionment`,
  // lib/live-questions/questions.ts, fired by `pushCategoryFollowUps` for
  // EVERY branch that can produce a claim, not only `proposed`). The
  // question is answerable from no OTHER surface, so refusing it here would
  // strand the customer — this is the exact scenario the merchant-key-only
  // check from fix round 1 could not distinguish from a genuinely unasked
  // one, and it is the ordinary case for an AI `personal` call on a mobile
  // or broadband line, not a corner.
  it("accepts an apportionment for a rescued group whose follow-up question is still outstanding, persists it with a REAL scope, and does not re-ask it on the next render", async () => {
    state.proposals = [EE_MOBILE_PROPOSAL];
    const rescued = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "personal_spend:ee mobile",
          kind: "personal_spend",
          category: "phone_and_internet",
        },
      }),
    );
    expect(rescued.status).toBe(201);

    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "apportionment:ee mobile",
          kind: "apportionment",
          privateUsePercent: 10,
        },
      }),
    );
    expect(res.status).toBe(201);
    const [saved] = saveAnswer.mock.calls.at(-1) as [
      {
        answer: Answer;
        scopeDigest?: string;
        scopeLineCount?: number;
        ruleVersion?: string;
      },
    ];
    expect(saved.answer).toMatchObject({
      kind: "apportionment",
      privateUsePercent: 10,
    });

    // ⚠️ THE ASSERTION FIX ROUND 3 TURNS ON. The miss-branch allow used to
    // return `scope: null` — a real 201, but `splitByScope` reads a PRESENT
    // scope key with a null digest as "predates the scope columns" and
    // re-asks the group on the very next render, with no card field able to
    // answer it a second time (the round-2 fix only got the FIRST POST
    // through; the identical 400 struck the re-answer). A real scope here
    // is the actual fix — everything else follows from it.
    expect(saved.scopeDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(saved.scopeLineCount).toBe(EE_MOBILE_GROUP.lines.length);
    expect(saved.ruleVersion).toBe(EXPENSE_FORM_RULE_VERSION);

    // Simulate the NEXT RENDER with exactly what a real save just persisted
    // — the scope this route actually stamped, on record for this exact
    // questionId — and prove `pushApportionment` (lib/live-questions/
    // questions.ts) does NOT re-ask it: the group is not stale, so it never
    // reaches the runner a second time.
    const persistedAnswers: Answer[] = [
      {
        questionId: "personal_spend:ee mobile",
        kind: "personal_spend",
        category: "phone_and_internet",
      },
      {
        questionId: "apportionment:ee mobile",
        kind: "apportionment",
        privateUsePercent: 10,
      },
    ];
    const answerScopesOnRecord = new Map<string, string | null>([
      ["apportionment:ee mobile", saved.scopeDigest as string],
    ]);
    const { inScope, stale } = splitByScope(
      persistedAnswers,
      [EE_MOBILE_PROPOSAL],
      answerScopesOnRecord,
    );
    expect(stale.size).toBe(0);
    const nextRenderOutstanding = buildQuestions(
      [EE_MOBILE_PROPOSAL],
      inScope,
      [],
      [],
    );
    expect(
      nextRenderOutstanding.some((q) => q.id === "apportionment:ee mobile"),
    ).toBe(false);
  });

  /**
   * ⛔ I3 — THE SECOND SAVE, which the first one's own fix made impossible.
   *
   * `answerScope`'s miss-branch refusal was gated on the question being
   * OUTSTANDING, computed over stored answers WITHOUT this request's. That is
   * right for the FIRST apportionment (nothing is stored, so it IS outstanding)
   * and exactly wrong for the second: by then the answer is on record, so
   * `buildQuestions` correctly stops asking, `stillOutstanding` is false, the
   * rescued card exists under the merchant key with `fields: []`, and the
   * re-answer 400s `not_answerable` for ever.
   *
   * `ChangeAnswerPanel` offers this edit (`editableAnswers` probes
   * `buildQuestions` with the answer removed, and `apportionment` comes back),
   * so the customer is shown a control whose every use is refused. A phone bill
   * corrected from 50% to 20% private leaves £300 on the return instead of
   * £480.
   *
   * The seam now asks whether the deriver would ASK this question at all for
   * this group, ignoring any answer already stored under its own id — which is
   * a superset of "outstanding" containing exactly the re-answerable ones. It
   * cannot admit a `group_work_amount`: `buildQuestions` never mints one.
   */
  it("accepts a SECOND apportionment for a rescued group — a corrected share is not refused for ever", async () => {
    state.proposals = [EE_MOBILE_PROPOSAL];
    const rescued = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "personal_spend:ee mobile",
          kind: "personal_spend",
          category: "phone_and_internet",
        },
      }),
    );
    expect(rescued.status).toBe(201);

    const first = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "apportionment:ee mobile",
          kind: "apportionment",
          privateUsePercent: 50,
        },
      }),
    );
    expect(first.status).toBe(201);

    // Exactly what the real store would hand back now — every saved id
    // present, with the scope this route actually stamped — so the rebuild
    // sees the first answer as in-scope and therefore answered.
    state.answerScopes = persistedAnswerScopes();

    const corrected = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "apportionment:ee mobile",
          kind: "apportionment",
          privateUsePercent: 20,
        },
      }),
    );
    expect(corrected.status).toBe(201);
    const [saved] = saveAnswer.mock.calls.at(-1) as [
      { answer: Answer; scopeDigest?: string },
    ];
    expect(saved.answer).toMatchObject({
      kind: "apportionment",
      privateUsePercent: 20,
    });
    // Still a REAL scope, so the correction cannot read stale next render.
    expect(saved.scopeDigest).toMatch(/^[0-9a-f]{64}$/);
  });

  /**
   * The other half of the widening, stated as an assertion rather than an
   * argument: `group_work_amount` is not re-answerable on a fieldless card,
   * because `buildQuestions` mints no such question for the seam to find
   * whether an answer exists or not. The refusal set therefore grew by
   * apportionment re-answers and by nothing else.
   */
  it("still refuses a SECOND work amount on a fieldless card", async () => {
    state.proposals = [EE_MOBILE_PROPOSAL];
    await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "personal_spend:ee mobile",
          kind: "personal_spend",
          category: "phone_and_internet",
        },
      }),
    );
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "group_work_amount:ee mobile",
          kind: "group_work_amount",
          merchantKey: "ee mobile",
          workPence: 100,
        },
      }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("not_answerable");
  });

  it("accepts a work amount for a high-confidence group confirmed under confirm_batch", async () => {
    // ⚠️ THE PERMANENT DEAD END. `work_amount_minor` is revealed by
    // `business_use === "some"`, and `priorAnswersForGroup` reconstructs
    // "some" from the group's confirmation PLUS an amount. While that
    // read-back was hardcoded to `confirm_group:<key>`, a HIGH-confidence
    // group's confirmation (stored under `confirm_batch:<key>`) was never
    // found, `business_use` was always null, the field was never visible, and
    // this POST returned 400 `not_answerable` FOR EVER — a subbie could
    // answer only "all" or "none", never "some". No test in the suite posted
    // this pair, which is why it survived to the whole-branch review.
    const confirmed = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "confirm_batch:travis perkins",
          kind: "confirm_batch",
          accepted: true,
          category: "materials",
        },
      }),
    );
    expect(confirmed.status).toBe(201);

    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "group_work_amount:travis perkins",
          kind: "group_work_amount",
          merchantKey: "travis perkins",
          // Inside TRAVIS_PERKINS_GROUP.totalPence (800_000).
          workPence: 300_000,
        },
      }),
    );
    expect(res.status).toBe(201);
    const [saved] = saveAnswer.mock.calls.at(-1) as [{ answer: Answer }];
    expect(saved.answer).toMatchObject({
      kind: "group_work_amount",
      workPence: 300_000,
    });
  });

  it("refuses a work amount larger than the group total", async () => {
    // ⚠️ THE BOUND, REACHED FOR REAL. Establishing "some" needs BOTH the
    // confirmation AND an in-range amount: accepted-with-no-amount is the ALL
    // state (`CHOICE_FIELD_BY_PRESENTATION`, build.ts), which leaves
    // `work_amount_minor` invisible — so the earlier version of this test
    // 400ed on VISIBILITY and never consulted the bound at all. Two POSTs
    // first, then the over-limit one, so the only thing left to refuse it is
    // the maxMinor check.
    await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "confirm_batch:travis perkins",
          kind: "confirm_batch",
          accepted: true,
          category: "materials",
        },
      }),
    );
    const inRange = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "group_work_amount:travis perkins",
          kind: "group_work_amount",
          merchantKey: "travis perkins",
          workPence: 300_000,
        },
      }),
    );
    expect(inRange.status).toBe(201);

    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "group_work_amount:travis perkins",
          kind: "group_work_amount",
          merchantKey: "travis perkins",
          // TRAVIS_PERKINS_GROUP.totalPence is 800_000.
          workPence: 900_000,
        },
      }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("not_answerable");
    // The confirmation and the in-range amount only — the over-limit one was
    // refused before any save.
    expect(saveAnswer).toHaveBeenCalledTimes(2);
  });

  it("accepts not_sure and stores it as pending", async () => {
    // ⚠️ NOT a refusal. Rich: a missing or unsure work amount "remains
    // pending; it does not become 100% or zero automatically." Declining
    // Arco's clothing question with no category override must save cleanly —
    // there is nothing here to coerce to 0 or 100.
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "confirm_group:arco",
          kind: "confirm_group",
          accepted: false,
          category: null,
        },
      }),
    );
    expect(res.status).toBe(201);
  });
});

describe("answer scope", () => {
  beforeEach(() => {
    state.proposals = [TRAVIS_PERKINS_PROPOSAL];
  });

  it("stamps the group's transaction digest and the rule version", async () => {
    // TRAVIS_PERKINS_PROPOSAL is HIGH confidence, so this is the confirm
    // question `buildQuestions` actually asks (`confirm_batch:<key>`, never
    // `confirm_group:<key>`) — see `confirmQuestionIdForOutcome` in
    // lib/expense-form/build.ts, which resolves the card's own choice field
    // to this same id. Posting under the OLD hardcoded `confirm_group` id
    // would no longer match that field at all, so `findFieldCard` would miss
    // it and this scope would go unstamped — exactly the defect the fix
    // closes.
    await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "confirm_batch:travis perkins",
          kind: "confirm_batch",
          accepted: true,
          category: "materials",
        },
      }),
    );

    const [saved] = saveAnswer.mock.calls.at(-1) as [
      { scopeDigest: string; scopeLineCount: number; ruleVersion: string },
    ];
    expect(saved.scopeDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(saved.scopeLineCount).toBe(TRAVIS_PERKINS_GROUP.lines.length);
    expect(saved.ruleVersion).toBe(EXPENSE_FORM_RULE_VERSION);
  });

  it("stamps no scope for a case-level answer", async () => {
    await POST(post({ leadId: "lead-1", answer: VALID_ANSWER }));

    const [saved] = saveAnswer.mock.calls.at(-1) as [
      { scopeDigest?: string; ruleVersion?: string },
    ];
    expect(saved.scopeDigest).toBeUndefined();
    expect(saved.ruleVersion).toBeUndefined();
  });

  /**
   * ⚠️ THE TEST THIS WHOLE MECHANISM TURNS ON, and the shape every earlier
   * scope test was missing: the NEXT RENDER is judged against what a real save
   * ACTUALLY PERSISTED (`persistedAnswerScopes()`), never against an empty map.
   *
   * A motor group is the everyday case with no per-merchant card
   * (`build.ts` aggregates it onto the vehicle card, whose id is the VEHICLE's
   * and whose fields carry `merchantKey: ""`), so BOTH of its group-scoped
   * answers miss `findFieldCard` AND miss `form.cards.find(c => c.id ===
   * merchantKey)`. Saved with a null digest, each one reads stale on the very
   * next render — `deriveReviewSurface` re-asks it, the card has no field to
   * answer it with, so it lands in the runner, the customer answers again, and
   * it saves with a null scope again. `questions.length > 0` stays true for
   * ever and the customer can NEVER authorise their return.
   *
   * Reachable with one van on actuals and one fuel merchant — nothing exotic.
   */
  it("stamps a real scope for a MOTOR group's confirmation and apportionment, so neither reads stale on the next render", async () => {
    state.proposals = [SHELL_PROPOSAL];

    // buildQuestions asks nothing else about motor spend until every rostered
    // vehicle has a method, so these two come first exactly as they do on the
    // page. One vehicle on ACTUALS ⇒ motorDisposition "claim", so the group's
    // confirmation is asked and its apportionment follows it.
    expect(
      (
        await POST(
          post({
            leadId: "lead-1",
            answer: {
              questionId: "vehicle_roster",
              kind: "vehicle_roster",
              vehicles: [
                {
                  id: OWNED_VEHICLE.id,
                  label: OWNED_VEHICLE.label,
                  kind: "van",
                },
              ],
            },
          }),
        )
      ).status,
    ).toBe(201);
    expect(
      (
        await POST(
          post({
            leadId: "lead-1",
            answer: {
              questionId: `motor_method:${OWNED_VEHICLE.id}`,
              kind: "motor_method",
              vehicleId: OWNED_VEHICLE.id,
              method: "actuals",
              businessMiles: null,
            },
          }),
        )
      ).status,
    ).toBe(201);

    // SHELL_PROPOSAL is high confidence, so the confirmation is asked under
    // `confirm_batch:<key>` — a group-scoped id, and one no card carries for a
    // motor merchant.
    expect(
      (
        await POST(
          post({
            leadId: "lead-1",
            answer: {
              questionId: "confirm_batch:shell",
              kind: "confirm_batch",
              accepted: true,
              category: "motor_and_fuel",
            },
          }),
        )
      ).status,
    ).toBe(201);
    expect(
      (
        await POST(
          post({
            leadId: "lead-1",
            answer: {
              questionId: "apportionment:shell",
              kind: "apportionment",
              privateUsePercent: 20,
            },
          }),
        )
      ).status,
    ).toBe(201);

    // Both group-scoped answers must carry a REAL digest of the group's own
    // lines. A null on either one is enough to age the whole group out, since
    // `splitByScope` decides staleness once per merchant group.
    const onRecord = persistedAnswerScopes();
    // `not.toBeNull()` first, deliberately: a null digest is what the defect
    // persisted, and `toMatch` reports it only as "expected a string, got
    // object" — which reads as a broken assertion rather than as the bug.
    expect(onRecord.get("confirm_batch:shell")).not.toBeNull();
    expect(onRecord.get("apportionment:shell")).not.toBeNull();
    expect(onRecord.get("confirm_batch:shell")).toMatch(/^[0-9a-f]{64}$/);
    expect(onRecord.get("apportionment:shell")).toMatch(/^[0-9a-f]{64}$/);

    // THE NEXT RENDER, against exactly what was persisted: the group is not
    // stale, and neither question is asked again.
    const { inScope, stale } = splitByScope(
      currentAnswers(),
      [SHELL_PROPOSAL],
      onRecord,
    );
    expect(stale.size).toBe(0);
    const nextRenderOutstanding = buildQuestions(
      [SHELL_PROPOSAL],
      inScope,
      [],
      [OWNED_VEHICLE],
    );
    expect(nextRenderOutstanding.map((q) => q.id)).not.toContain(
      "confirm_batch:shell",
    );
    expect(nextRenderOutstanding.map((q) => q.id)).not.toContain(
      "apportionment:shell",
    );
  });

  // Task 7: `deny_list_correction` was rejected by `isValidAnswer`'s
  // `default: return false` before this — see the `NEVER_ALLOWABLE`
  // misfire this correction exists for (config/expense-categories.ts,
  // "payment on account"). Group-scoped like `confirm_batch`/`apportionment`
  // above, so it must stamp a real scope from its own merchant group, not
  // `scope: null`.
  it("accepts a deny-list correction and stamps it with the group's scope", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "deny_list_correction:travis perkins",
          kind: "deny_list_correction",
          category: "materials",
        },
      }),
    );
    expect(res.status).toBe(201);
    const [saved] = saveAnswer.mock.calls.at(-1) as [{ scopeDigest?: string }];
    expect(saved.scopeDigest).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses a deny-list correction naming a category that does not exist", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "deny_list_correction:travis perkins",
          kind: "deny_list_correction",
          category: "not_a_category",
        },
      }),
    );
    expect(res.status).toBe(400);
    expect(saveAnswer).not.toHaveBeenCalled();
  });
});

/**
 * THE TOKEN OWNERSHIP PROOF — `/upload/<token>/questions` writing answers with
 * no session at all (10 Sep 2026).
 *
 * The whole point of these cases is that the token branch keeps the property
 * the session branch was built around: NOTHING IN THE BODY IS A CREDENTIAL. The
 * lead is resolved from the token server-side, and a body-supplied `leadId` on
 * this path must be inert — not merely unused by chance, but unreachable.
 */
describe("POST /api/dashboard/answers — proved by the upload token", () => {
  /** What `saveAnswer` was actually called with, for the lead-id assertions. */
  function savedInput(): { leadId: string; profileId: string | null } {
    return saveAnswer.mock.calls[0][0] as {
      leadId: string;
      profileId: string | null;
    };
  }

  it("accepts an answer proved by the upload token", async () => {
    const res = await POST(
      post({
        ownership: { kind: "token", token: "tok-good" },
        answer: VALID_ANSWER,
      }),
    );

    expect(res.status).toBe(201);
    expect(savedInput().leadId).toBe("lead-from-token");
  });

  it("IGNORES a body-supplied leadId on the token path", async () => {
    // ⛔ THE CASE THIS ROUTE EXISTS TO REFUSE. If the body could name the case,
    // anyone holding any valid token could write answers onto every other
    // subbie's tax case by id.
    const res = await POST(
      post({
        ownership: { kind: "token", token: "tok-good" },
        leadId: "attacker-chosen-lead",
        answer: VALID_ANSWER,
      }),
    );

    expect(res.status).toBe(201);
    expect(savedInput().leadId).toBe("lead-from-token");
  });

  it("records NO profile against a token-given answer", async () => {
    // `profile_id` is the ATTRIBUTION — "who asserted this". A token proves the
    // case, never the person, so null is the honest record. Guessing a profile
    // from the lead's (never-verified) email is the rejected option.
    await POST(
      post({
        ownership: { kind: "token", token: "tok-good" },
        answer: VALID_ANSWER,
      }),
    );

    expect(savedInput().profileId).toBeNull();
  });

  it("never reads the session on the token path", async () => {
    // Not an optimisation — requiring a session here would reintroduce the
    // email round-trip the whole surface exists to remove, and a signed-in
    // staff member's session must never become a second way to reach this.
    await POST(
      post({
        ownership: { kind: "token", token: "tok-good" },
        answer: VALID_ANSWER,
      }),
    );

    expect(findAdoptableCases).not.toHaveBeenCalled();
  });

  it("refuses an unknown token exactly as it refuses an unowned case", async () => {
    const res = await POST(
      post({
        ownership: { kind: "token", token: "tok-bogus" },
        answer: VALID_ANSWER,
      }),
    );

    // 404 and nothing else: `findLeadForUnexpiredToken` already collapses
    // unknown / expired / already-spent into one null, and this keeps them
    // indistinguishable.
    expect(res.status).toBe(404);
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("refuses rather than guessing when the lead has no tax year", async () => {
    state.tokenLeadTaxYear = null;

    const res = await POST(
      post({
        ownership: { kind: "token", token: "tok-good" },
        answer: VALID_ANSWER,
      }),
    );

    // The same refusal the session path makes off AdoptableCase.taxYear. A
    // guess here would stamp the wrong year onto an append-only answer and onto
    // a PERMANENT method lock, invisibly.
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "lead_missing_tax_year" });
  });

  it("writes vehicles against the LEAD, never a profile", async () => {
    // ⛔ The heart of the design. A token-written vehicle scoped to a profile
    // would land on a stranger's record whenever an email was mistyped at
    // capture — see lib/live-questions/owner.ts.
    await POST(
      post({
        ownership: { kind: "token", token: "tok-good" },
        answer: {
          questionId: "vehicle_roster",
          kind: "vehicle_roster",
          vehicles: [{ id: null, label: "Blue Astra", kind: "car" }],
        },
      }),
    );

    expect(createVehicle).toHaveBeenCalledWith(
      { kind: "lead", leadId: "lead-from-token" },
      "Blue Astra",
      "car",
    );
  });

  it("reads the vehicle roster with the LEAD owner too", async () => {
    // Reads and writes must agree about scope, or a vehicle written from the
    // token would be invisible to the ownership check on the very next answer.
    await POST(
      post({
        ownership: { kind: "token", token: "tok-good" },
        answer: VALID_ANSWER,
      }),
    );

    expect(listVehicles).toHaveBeenCalledWith({
      kind: "lead",
      leadId: "lead-from-token",
    });
    expect(listMethodLocks).toHaveBeenCalledWith({
      kind: "lead",
      leadId: "lead-from-token",
    });
  });

  it("promotes nothing — there is no verified identity to promote to", async () => {
    await POST(
      post({
        ownership: { kind: "token", token: "tok-good" },
        answer: VALID_ANSWER,
      }),
    );

    expect(promoteLeadArtefacts).not.toHaveBeenCalled();
  });

  it("still refuses a session request with no session", async () => {
    state.profile = null;

    const res = await POST(
      post({
        ownership: { kind: "session", leadId: "lead-1" },
        answer: VALID_ANSWER,
      }),
    );

    expect(res.status).toBe(401);
  });

  it("refuses a body with neither ownership nor a legacy leadId", async () => {
    const res = await POST(post({ answer: VALID_ANSWER }));

    expect(res.status).toBe(400);
  });

  it("still accepts the legacy { leadId } body — the deploy-window shim", async () => {
    // A tab holding the previous bundle across a deploy posts this shape. It
    // resolves to the SAME re-derivation the session branch has always done, so
    // it grants nothing the explicit discriminant does not.
    const res = await POST(post({ leadId: "lead-1", answer: VALID_ANSWER }));

    expect(res.status).toBe(201);
  });
});

/**
 * PROMOTION ON ADOPTION — the moment a verified session first claims a case,
 * the lead-scoped artefacts become that person's.
 */
describe("POST /api/dashboard/answers — promotion on the session path", () => {
  it("promotes this lead's artefacts onto the verified profile", async () => {
    await POST(
      post({
        ownership: { kind: "session", leadId: "lead-1" },
        answer: VALID_ANSWER,
      }),
    );

    expect(promoteLeadArtefacts).toHaveBeenCalledWith("lead-1", "profile-1");
  });

  it("promotes BEFORE reading the roster", async () => {
    // ⚠️ ORDER IS LOAD-BEARING. A vehicle declared on the token surface must be
    // visible to `ownsVehicle` on the very first signed-in request, or the
    // customer's next answer 404s against a vehicle they can see on screen.
    await POST(
      post({
        ownership: { kind: "session", leadId: "lead-1" },
        answer: VALID_ANSWER,
      }),
    );

    expect(promoteLeadArtefacts.mock.invocationCallOrder[0]).toBeLessThan(
      listVehicles.mock.invocationCallOrder[0],
    );
  });

  it("never promotes a lead the session does not own", async () => {
    const res = await POST(
      post({
        ownership: { kind: "session", leadId: "someone-elses-lead" },
        answer: VALID_ANSWER,
      }),
    );

    expect(res.status).toBe(404);
    expect(promoteLeadArtefacts).not.toHaveBeenCalled();
  });
});

/**
 * THE CONFIRM+AMOUNT PAIR — "Some for work", posted as ONE request.
 *
 * ⛔ WHY IT CANNOT BE TWO REQUESTS, in either order:
 *
 *  - confirm THEN amount: if the second request fails, storage holds
 *    `confirm{accepted:true}` with no amount, which `priorAnswersForGroup`
 *    (lib/expense-form/build.ts) reads back as ALL — the group's full total
 *    claimed from a customer who said only part of it was for work. Every
 *    figure involved is real, so it reconciles perfectly.
 *  - amount THEN confirm: `answerScope` judges the amount against a form in
 *    which no confirmation exists, so `work_amount_minor` is invisible and the
 *    amount is refused `not_answerable`.
 */
describe("POST /api/dashboard/answers — the confirm-and-amount pair", () => {
  beforeEach(() => {
    state.proposals = [TRAVIS_PERKINS_PROPOSAL, ARCO_PROPOSAL];
  });

  /**
   * `confirm_batch:`, because TRAVIS_PERKINS_PROPOSAL is HIGH confidence and
   * that is the id `confirmQuestionIdForOutcome` asks its confirmation under.
   * 300_000 is inside TRAVIS_PERKINS_GROUP.totalPence (800_000).
   */
  const PAIR = [
    {
      questionId: "confirm_batch:travis perkins",
      kind: "confirm_batch",
      accepted: true,
      category: "materials",
    },
    {
      questionId: "group_work_amount:travis perkins",
      kind: "group_work_amount",
      merchantKey: "travis perkins",
      workPence: 300_000,
    },
  ] as const;

  it("saves the pair in ONE insert, never two", async () => {
    // ⚠️ THE ATOMICITY ASSERTION. Two `saveAnswer` calls would satisfy every
    // other test in this describe while leaving a window in which the
    // confirmation stands alone — the over-claim above.
    const res = await POST(post({ leadId: "lead-1", answers: PAIR }));

    expect(res.status).toBe(201);
    expect(saveAnswers).toHaveBeenCalledTimes(1);
    expect(saveAnswer).not.toHaveBeenCalled();
    expect(savedRows.map((r) => r.answer.questionId)).toEqual([
      "confirm_batch:travis perkins",
      "group_work_amount:travis perkins",
    ]);
  });

  it.each([50, 100])(
    "atomically saves a phone confirmation with a %s%% work share",
    async (workUsePercent) => {
      state.proposals = [VODAFONE_PROPOSAL];
      const res = await POST(
        post({
          leadId: "lead-1",
          answers: [
            {
              questionId: "confirm_batch:vodafone",
              kind: "confirm_batch",
              accepted: true,
              category: "phone_and_internet",
            },
            {
              questionId: "apportionment:vodafone",
              kind: "apportionment_work_use",
              merchantKey: "vodafone",
              workUsePercent,
            },
          ],
        }),
      );

      expect(res.status).toBe(201);
      expect(saveAnswers).toHaveBeenCalledTimes(1);
      expect(saveAnswer).not.toHaveBeenCalled();
      expect(savedRows.map((row) => row.answer)).toEqual([
        expect.objectContaining({ kind: "confirm_batch", accepted: true }),
        expect.objectContaining({
          kind: "apportionment",
          questionId: "apportionment:vodafone",
          privateUsePercent: 100 - workUsePercent,
        }),
      ]);
    },
  );

  it("refuses a phone-share pair whose two answers name different merchants", async () => {
    state.proposals = [VODAFONE_PROPOSAL];
    const res = await POST(
      post({
        leadId: "lead-1",
        answers: [
          {
            questionId: "confirm_batch:vodafone",
            kind: "confirm_batch",
            accepted: true,
            category: "phone_and_internet",
          },
          {
            questionId: "apportionment:someone-else",
            kind: "apportionment_work_use",
            merchantKey: "someone-else",
            workUsePercent: 50,
          },
        ],
      }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "bad_request" });
    expect(saveAnswers).not.toHaveBeenCalled();
  });

  it("judges the pair's visibility with BOTH members folded in", async () => {
    // ⚠️ THE ASSERTION THAT SEPARATES A WORKING PAIR FROM A PLAUSIBLE ONE.
    // `work_amount_minor` is revealed by `business_use === "some"`, and
    // `priorAnswersForGroup` reconstructs "some" from the confirmation PLUS an
    // amount. Validated member-by-member against the PRE-request state the
    // amount is therefore invisible, and this 400s `not_answerable` exactly as
    // the sequential amount-first POST does.
    const res = await POST(post({ leadId: "lead-1", answers: PAIR }));

    expect(res.status).toBe(201);
    expect(currentAnswers()).toHaveLength(2);
  });

  it("stamps a real scope on BOTH members, and the same one", async () => {
    // An unstamped group-scoped answer reads stale on the very next render and
    // is re-asked for ever; a group's answers must also age out TOGETHER, so
    // the two digests have to be the one group's, not one each.
    await POST(post({ leadId: "lead-1", answers: PAIR }));

    const [inputs] = saveAnswers.mock.calls.at(-1) as [SavedRow[]];
    expect(inputs).toHaveLength(2);
    for (const input of inputs) {
      expect(input.scopeDigest).toMatch(/^[0-9a-f]{64}$/);
      expect(input.scopeLineCount).toBe(2);
      expect(input.ruleVersion).toBe(EXPENSE_FORM_RULE_VERSION);
    }
    expect(inputs[0].scopeDigest).toBe(inputs[1].scopeDigest);
  });

  it("saves NEITHER member when one of them is refused", async () => {
    // ⚠️ ALL OR NONE, and the refusal lands on the SECOND member — the
    // sequential shape (validate, save, validate, save) passes every other
    // assertion here and fails this one, having already committed the
    // confirmation that reads back as ALL.
    const res = await POST(
      post({
        leadId: "lead-1",
        answers: [
          PAIR[0],
          // Over TRAVIS_PERKINS_GROUP.totalPence (800_000), so refused by
          // `answerScope`'s bound rather than by the shape check.
          { ...PAIR[1], workPence: 900_000 },
        ],
      }),
    );

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "not_answerable",
      questionId: "group_work_amount:travis perkins",
    });
    expect(saveAnswers).not.toHaveBeenCalled();
    expect(saveAnswer).not.toHaveBeenCalled();
    expect(savedRows).toHaveLength(0);
  });

  it("still refuses a work amount posted on its own, with the unchanged body", async () => {
    // The single-`answer` contract is this route's published one and every
    // other control on the page reads it — no `questionId` field here.
    const res = await POST(post({ leadId: "lead-1", answer: PAIR[1] }));

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "not_answerable" });
    expect(savedRows).toHaveLength(0);
  });

  it.each([
    ["one member", [PAIR[0]]],
    ["three members", [PAIR[0], PAIR[1], PAIR[1]]],
    ["the wrong order", [PAIR[1], PAIR[0]]],
    ["two confirmations", [PAIR[0], PAIR[0]]],
    [
      "two different merchants",
      [
        PAIR[0],
        {
          questionId: "group_work_amount:arco",
          kind: "group_work_amount",
          merchantKey: "arco",
          workPence: 1_000,
        },
      ],
    ],
    ["a shape-invalid member", [PAIR[0], { ...PAIR[1], workPence: -1 }]],
    [
      // ⚠️ THE AMOUNT DISAGREEING WITH ITSELF. Its `merchantKey` matches the
      // confirmation's suffix, so the pair check above passes; its own
      // `questionId` names a DIFFERENT merchant, and the two derivations that
      // read them disagree — `refusalMerchantKey` takes the field,
      // `scopeForGroupScopedAnswer` and `splitByScope` take the id.
      "an amount whose questionId and merchantKey name different merchants",
      [PAIR[0], { ...PAIR[1], questionId: "group_work_amount:shell" }],
    ],
    ["not an array at all", "confirm_batch:travis perkins"],
  ])(
    "400s on an array that is not a pair (%s), saving nothing",
    async (_label, answers) => {
      const res = await POST(post({ leadId: "lead-1", answers }));

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "bad_request" });
      expect(saveAnswers).not.toHaveBeenCalled();
      expect(saveAnswer).not.toHaveBeenCalled();
    },
  );

  it("never falls back to `answer` when `answers` is present but malformed", async () => {
    // Otherwise a client bug that mangles the array would silently persist
    // HALF the pair — the confirmation alone, the over-claim this whole shape
    // exists to prevent.
    const res = await POST(
      post({ leadId: "lead-1", answers: [PAIR[0]], answer: PAIR[0] }),
    );

    expect(res.status).toBe(400);
    expect(savedRows).toHaveLength(0);
  });

  it("accepts the pair on the TOKEN path too, unattributed", async () => {
    // The pair reaches the shared tail through the same preamble as any other
    // answer, so neither ownership branch is forked for it.
    const res = await POST(
      post({ ownership: { kind: "token", token: "tok-good" }, answers: PAIR }),
    );

    expect(res.status).toBe(201);
    const [inputs] = saveAnswers.mock.calls.at(-1) as [
      { leadId: string; profileId: string | null }[],
    ];
    expect(inputs.every((i) => i.leadId === "lead-from-token")).toBe(true);
    expect(inputs.every((i) => i.profileId === null)).toBe(true);
  });

  it("503s on a failed scopes read without inserting either member", async () => {
    // The hoisted `answer_scopes_unavailable` refusal is unchanged by the
    // pair: "we could not read what these answers were about" must never be
    // read as "they have no scope".
    listAnswerScopes.mockResolvedValueOnce(null);

    const res = await POST(post({ leadId: "lead-1", answers: PAIR }));

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "answer_scopes_unavailable" });
    expect(savedRows).toHaveLength(0);
  });
});

/**
 * THE DUAL WRITE (Task 6) — the group answer keeps being saved exactly as
 * today, and additionally fans out to one `transaction_dispositions` row per
 * line in that group. Nothing reads dispositions for a claim yet (Task 7 is
 * that reader), so these tests only prove the fan-out itself: which answers
 * trigger it, what each row carries, the private/work inversion, and — the
 * one that matters most — that a disposition write failure never costs the
 * customer their already-saved answer.
 */
describe("POST /api/dashboard/answers — disposition fan-out", () => {
  /** Matches `state.profile.id` in the shared `beforeEach` above. */
  const SESSION_PROFILE_ID = "profile-1";

  const CONFIRM_SCREWFIX = {
    questionId: "confirm_batch:screwfix",
    kind: "confirm_batch",
    accepted: true,
    category: "materials",
  } as const;

  beforeEach(() => {
    state.proposals = [SCREWFIX_PROPOSAL];
  });

  it("writes one disposition per line when a whole group is confirmed", async () => {
    const res = await POST(
      post({ leadId: "lead-1", answer: CONFIRM_SCREWFIX }),
    );

    expect(res.status).toBe(201);
    expect(saveDispositions).toHaveBeenCalledTimes(1);
    // SCREWFIX_GROUP carries three lines.
    expect(saveDispositions.mock.calls[0][0]).toHaveLength(3);
  });

  it("saves exactly the selected merchant payments with the confirmation", async () => {
    const keys = dispositionKeys(SCREWFIX_GROUP.lines as never);
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          ...CONFIRM_SCREWFIX,
          selectedLineKeys: [keys[1]],
        },
      }),
    );
    expect(res.status).toBe(201);
    const inputs = saveDispositions.mock.calls[0][0] as {
      lineKey: string;
      category: string | null;
      workUsePercent: number;
    }[];
    expect(
      inputs.map((item) => [item.lineKey, item.category, item.workUsePercent]),
    ).toEqual([
      [keys[0], null, 0],
      [keys[1], "materials", 100],
      [keys[2], null, 0],
    ]);
  });

  it("rejects selected payment keys from outside the merchant", async () => {
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          ...CONFIRM_SCREWFIX,
          selectedLineKeys: ["a payment from another case"],
        },
      }),
    );
    expect(res.status).toBe(400);
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  it("stamps decidedBy 'bulk' and the confirmed category for a group answer", async () => {
    await POST(post({ leadId: "lead-1", answer: CONFIRM_SCREWFIX }));

    const inputs = saveDispositions.mock.calls[0][0] as {
      decidedBy: string;
      category: string | null;
    }[];
    for (const input of inputs) {
      expect(input.decidedBy).toBe("bulk");
      expect(input.category).toBe("materials");
    }
  });

  it("restores every payment after a line is unticked, the merchant is made personal, then All work is selected", async () => {
    const lineKeys = dispositionKeys(SCREWFIX_GROUP.lines as never);
    const initial = await POST(
      post({
        leadId: "lead-1",
        answers: [
          CONFIRM_SCREWFIX,
          {
            questionId: "group_work_amount:screwfix",
            kind: "group_work_amount",
            merchantKey: "screwfix",
            workPence: 18_500,
          },
        ],
      }),
    );
    expect(initial.status).toBe(201);

    // One individually unticked payment is now newer than the first group
    // answer, matching the payment-table gesture before "Untick all".
    listDispositions.mockResolvedValue(
      new Map([
        [
          lineKeys[1],
          {
            lineKey: lineKeys[1],
            merchantKey: "screwfix",
            category: null,
            workUsePercent: 0,
            exclusionReason: "declined",
            decidedBy: "line",
            decidedAt: "2026-09-15T10:00:00.000Z",
          },
        ],
      ]),
    );
    saveDispositions.mockClear();
    const personal = await POST(
      post({
        leadId: "lead-1",
        answer: { ...CONFIRM_SCREWFIX, accepted: false },
      }),
    );
    expect(personal.status).toBe(201);
    const declined = saveDispositions.mock.calls[0][0] as {
      lineKey: string;
      category: string | null;
      workUsePercent: number;
      decidedBy: string;
    }[];
    expect(declined).toHaveLength(3);
    expect(declined.map((entry) => entry.lineKey)).toEqual(lineKeys);
    expect(
      declined.every(
        (entry) =>
          entry.category === null &&
          entry.workUsePercent === 0 &&
          entry.decidedBy === "bulk",
      ),
    ).toBe(true);

    listDispositions.mockResolvedValue(
      new Map(
        declined.map((entry) => [
          entry.lineKey,
          {
            ...entry,
            merchantKey: "screwfix",
            decidedAt: "2026-09-15T11:00:00.000Z",
          },
        ]),
      ),
    );
    saveDispositions.mockClear();
    const allWork = await POST(
      post({
        leadId: "lead-1",
        answers: [
          CONFIRM_SCREWFIX,
          {
            questionId: "group_work_amount:screwfix",
            kind: "group_work_amount",
            merchantKey: "screwfix",
            workPence: 37_000,
          },
        ],
      }),
    );
    expect(allWork.status).toBe(201);
    const restored = saveDispositions.mock.calls.at(-1)?.[0] as {
      lineKey: string;
      category: string | null;
      workUsePercent: number;
      decidedBy: string;
    }[];
    expect(restored).toHaveLength(3);
    expect(restored.map((entry) => entry.lineKey)).toEqual(lineKeys);
    expect(
      restored.every(
        (entry) =>
          entry.category === "materials" &&
          entry.workUsePercent === 100 &&
          entry.decidedBy === "bulk",
      ),
    ).toBe(true);
  });

  it("leaves payments unticked when a merchant moves into Food", async () => {
    const first = await POST(
      post({ leadId: "lead-1", answer: CONFIRM_SCREWFIX }),
    );
    expect(first.status).toBe(201);
    saveDispositions.mockClear();

    const second = await POST(
      post({
        leadId: "lead-1",
        answer: {
          ...CONFIRM_SCREWFIX,
          category: "travel_and_subsistence",
          reviewGroup: "food",
          paymentsConfirmed: false,
        },
      }),
    );
    expect(second.status).toBe(201);
    const inputs = saveDispositions.mock.calls[0][0] as {
      category: string | null;
    }[];
    expect(inputs).toHaveLength(3);
    expect(inputs.every((input) => input.category === null)).toBe(true);

    const confirmed = await POST(
      post({
        leadId: "lead-1",
        answer: {
          ...CONFIRM_SCREWFIX,
          category: "travel_and_subsistence",
          reviewGroup: "food",
          paymentsConfirmed: true,
        },
      }),
    );
    expect(confirmed.status).toBe(201);
  });

  it("saves only ticked Food payments when a merchant is reclassified", async () => {
    const keys = dispositionKeys(SCREWFIX_GROUP.lines as never);
    state.proposals = [
      {
        ...SCREWFIX_PROPOSAL,
        outcome: {
          kind: "proposed",
          category: "travel_and_subsistence",
          confidence: "high",
          reason: "Possible overnight expense.",
        },
      },
    ];
    const stayAway = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "stays_away",
          kind: "stays_away",
          staysAway: true,
        },
      }),
    );
    expect(stayAway.status).toBe(201);
    const materials = await POST(
      post({
        leadId: "lead-1",
        answer: {
          ...CONFIRM_SCREWFIX,
          accepted: false,
          selectedLineKeys: [],
        },
      }),
    );
    expect(materials.status).toBe(201);
    saveDispositions.mockClear();
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          ...CONFIRM_SCREWFIX,
          category: "travel_and_subsistence",
          reviewGroup: "food",
          paymentsConfirmed: true,
          selectedLineKeys: [keys[1]],
        },
      }),
    );
    expect(res.status).toBe(201);
    const inputs = saveDispositions.mock.calls[0][0] as {
      lineKey: string;
      category: string | null;
      decidedBy: string;
    }[];
    expect(
      inputs.map(({ lineKey, category, decidedBy }) => [
        lineKey,
        category,
        decidedBy,
      ]),
    ).toEqual([
      [keys[0], null, "line"],
      [keys[1], "travel_and_subsistence", "line"],
      [keys[2], null, "line"],
    ]);
  });

  it("clears an individually ticked payment when its merchant moves into Food", async () => {
    const selectedLineKey = dispositionKeys(SCREWFIX_GROUP.lines as never)[1];
    await POST(post({ leadId: "lead-1", answer: CONFIRM_SCREWFIX }));
    saveDispositions.mockClear();
    listDispositions.mockResolvedValue(
      new Map([
        [
          selectedLineKey,
          {
            lineKey: selectedLineKey,
            merchantKey: "screwfix",
            category: "materials",
            workUsePercent: 100,
            exclusionReason: null,
            decidedBy: "line",
            decidedAt: "2026-09-15T10:00:00.000Z",
          },
        ],
      ]),
    );
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          ...CONFIRM_SCREWFIX,
          category: "travel_and_subsistence",
          reviewGroup: "food",
          paymentsConfirmed: false,
        },
      }),
    );
    expect(res.status).toBe(201);
    const inputs = saveDispositions.mock.calls[0][0] as {
      lineKey: string;
      category: string | null;
    }[];
    expect(
      inputs.find((input) => input.lineKey === selectedLineKey)?.category,
    ).toBeNull();
  });

  it("keeps the new merchant category through a confirm-and-percentage pair", async () => {
    const selectedLineKey = dispositionKeys(SCREWFIX_GROUP.lines as never)[1];
    await POST(post({ leadId: "lead-1", answer: CONFIRM_SCREWFIX }));
    saveDispositions.mockClear();
    listDispositions.mockResolvedValue(
      new Map([
        [
          selectedLineKey,
          {
            lineKey: selectedLineKey,
            merchantKey: "screwfix",
            category: "materials",
            workUsePercent: 100,
            exclusionReason: null,
            decidedBy: "line",
            decidedAt: "2026-09-15T10:00:00.000Z",
          },
        ],
      ]),
    );
    const res = await POST(
      post({
        leadId: "lead-1",
        answers: [
          { ...CONFIRM_SCREWFIX, category: "phone_and_internet" },
          {
            questionId: "apportionment:screwfix",
            kind: "apportionment_work_use",
            merchantKey: "screwfix",
            workUsePercent: 50,
          },
        ],
      }),
    );
    expect(res.status).toBe(201);
    expect(saveDispositions).toHaveBeenCalledTimes(2);
    for (const [inputs] of saveDispositions.mock.calls) {
      const selected = (
        inputs as { lineKey: string; category: string | null }[]
      ).find((input) => input.lineKey === selectedLineKey);
      expect(selected?.category).toBe("phone_and_internet");
    }
  });

  it("accepts a phone work share when moving the merchant to Materials", async () => {
    state.proposals = [VODAFONE_PROPOSAL];
    const res = await POST(
      post({
        leadId: "lead-1",
        answers: [
          {
            questionId: "confirm_batch:vodafone",
            kind: "confirm_batch",
            accepted: true,
            category: "materials",
          },
          {
            questionId: "group_work_amount:vodafone",
            kind: "group_work_amount",
            merchantKey: "vodafone",
            workPence: 2_000,
          },
        ],
      }),
    );
    expect(res.status).toBe(201);
    const inputs = saveDispositions.mock.calls.at(-1)?.[0] as
      | { category: string | null; workUsePercent: number }[]
      | undefined;
    expect(inputs?.every((input) => input.category === "materials")).toBe(true);
    expect(inputs?.every((input) => input.workUsePercent === 50)).toBe(true);
  });

  it("stamps profileId NULL on the token branch and the profile on the session branch", async () => {
    const tokenRes = await POST(
      post({
        ownership: { kind: "token", token: "tok-good" },
        answer: CONFIRM_SCREWFIX,
      }),
    );
    expect(tokenRes.status).toBe(201);
    const tokenInputs = saveDispositions.mock.calls[0][0] as {
      profileId: string | null;
    }[];
    expect(tokenInputs[0].profileId).toBeNull();

    saveDispositions.mockClear();

    const sessionRes = await POST(
      post({
        ownership: { kind: "session", leadId: "lead-1" },
        answer: CONFIRM_SCREWFIX,
      }),
    );
    expect(sessionRes.status).toBe(201);
    const sessionInputs = saveDispositions.mock.calls[0][0] as {
      profileId: string | null;
    }[];
    expect(sessionInputs[0].profileId).toBe(SESSION_PROFILE_ID);
  });

  it("writes NOTHING to dispositions for a CASE-LEVEL answer", async () => {
    // turnover_declared is not in GROUP_SCOPED_QUESTION_ID_PREFIXES and has no
    // group to fan out over. Same reasoning covers disposal, use-of-home and
    // every vehicle question.
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "turnover_declared",
          kind: "turnover_declared",
          turnoverPence: 4_200_000,
          cisDeductedPence: 0,
        },
      }),
    );

    expect(res.status).toBe(201);
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  it("still saves the answer and returns success when the disposition write reports failure", async () => {
    // ⚠️ THE DIRECTION THAT MATTERS. Nothing reads dispositions for a claim
    // yet, so a miss here is a repairable gap Task 8's backfill closes,
    // whereas refusing the answer would lose work the customer has already
    // done. This tolerance is removed once dispositions are the only source.
    saveDispositions.mockResolvedValueOnce(false);

    const res = await POST(
      post({ leadId: "lead-1", answer: CONFIRM_SCREWFIX }),
    );

    expect(res.status).toBe(201);
    expect(saveAnswer).toHaveBeenCalled();
  });

  it("still saves the answer and returns success when the disposition write THROWS", async () => {
    saveDispositions.mockRejectedValueOnce(new Error("network blip"));

    const res = await POST(
      post({ leadId: "lead-1", answer: CONFIRM_SCREWFIX }),
    );

    expect(res.status).toBe(201);
    expect(saveAnswer).toHaveBeenCalled();
  });

  /**
   * ⛔ THE SEAM BETWEEN THE GROUP FAN-OUT AND THE PER-LINE LEDGER, and the
   * failure it produced was silent in both directions.
   *
   * Re-answering a merchant's confirmation is a supported gesture
   * (`ChangeAnswerPanel` / `editableAnswers`), and the fan-out writes one
   * `"bulk"` row per line of the group. Reads are latest-wins, so the second
   * answer used to BURY the first: a £310 payment the subbie had marked "not
   * for the business" came back as `materials, 100%`, went back onto the
   * return, and the ledger then credited the change to them.
   */
  describe("a group re-answer never overwrites a per-line correction", () => {
    /**
     * SCREWFIX_GROUP's SECOND line — deliberately not the first, so an
     * implementation that happened to skip index 0 would still fail, and
     * deliberately the £120 one rather than the £200 one, so the two figures
     * involved cannot be confused for one another.
     */
    const EXCLUDED_LINE_KEY = dispositionKeys(SCREWFIX_GROUP.lines as never)[1];

    beforeEach(() => {
      // The state after the subbie opened the ledger and said "this one wasn't
      // for the business": a `"line"` row, category null, claiming nothing.
      listDispositions.mockResolvedValue(
        new Map([
          [
            EXCLUDED_LINE_KEY,
            {
              lineKey: EXCLUDED_LINE_KEY,
              merchantKey: "screwfix",
              category: null,
              workUsePercent: 0,
              exclusionReason: "declined",
              decidedBy: "line",
              decidedAt: "2026-09-15T10:00:00.000Z",
            },
          ],
        ]),
      );
    });

    it("skips the line the customer decided and fans out over the rest", async () => {
      const res = await POST(
        post({ leadId: "lead-1", answer: CONFIRM_SCREWFIX }),
      );

      expect(res.status).toBe(201);
      const inputs = saveDispositions.mock.calls[0][0] as {
        lineKey: string;
        category: string | null;
        workUsePercent: number;
      }[];
      // Two of the three lines, and the excluded one is not among them — so
      // the newest row for it stays the customer's own `category: null`, the
      // spend stays off the claim, and the ledger keeps saying "You changed
      // this" rather than attributing our overwrite to them.
      expect(inputs).toHaveLength(2);
      expect(inputs.map((i) => i.lineKey)).not.toContain(EXCLUDED_LINE_KEY);
      // The siblings are still fanned out normally: this refuses one line, not
      // the re-answer.
      for (const input of inputs) {
        expect(input.category).toBe("materials");
        expect(input.workUsePercent).toBe(100);
      }
    });

    it("writes NOTHING when every line of the group is already line-decided", async () => {
      listDispositions.mockResolvedValue(
        new Map(
          dispositionKeys(SCREWFIX_GROUP.lines as never).map((lineKey) => [
            lineKey,
            {
              lineKey,
              merchantKey: "screwfix",
              category: null,
              workUsePercent: 0,
              exclusionReason: "declined",
              decidedBy: "line",
              decidedAt: "2026-09-15T10:00:00.000Z",
            },
          ]),
        ),
      );

      const res = await POST(
        post({ leadId: "lead-1", answer: CONFIRM_SCREWFIX }),
      );

      // An empty insert would be rejected by PostgREST, and there is nothing
      // for the group answer to say about a group whose every payment the
      // customer has already ruled on individually.
      expect(res.status).toBe(201);
      expect(saveDispositions).not.toHaveBeenCalled();
    });

    it("overwrites a `bulk` row, which is the whole point of re-answering", async () => {
      listDispositions.mockResolvedValue(
        new Map([
          [
            EXCLUDED_LINE_KEY,
            {
              lineKey: EXCLUDED_LINE_KEY,
              merchantKey: "screwfix",
              category: "tools_and_equipment",
              workUsePercent: 100,
              exclusionReason: null,
              decidedBy: "bulk",
              decidedAt: "2026-09-15T10:00:00.000Z",
            },
          ],
        ]),
      );

      await POST(post({ leadId: "lead-1", answer: CONFIRM_SCREWFIX }));

      const inputs = saveDispositions.mock.calls[0][0] as {
        lineKey: string;
      }[];
      expect(inputs).toHaveLength(3);
      expect(inputs.map((i) => i.lineKey)).toContain(EXCLUDED_LINE_KEY);
    });

    /**
     * ⛔ THE FRESH-CASE ORDERING, WHICH IS THE COMMONEST STATE A CASE IS IN.
     *
     * `reconcileGroupLines` exempts a `"line"` row from the group-share cap
     * because such a row is "later and more specifically than the group answer
     * it departs from". On a fresh case that is EXACTLY BACKWARDS: no group
     * answer exists yet, every group is line-editable by design, so the ledger
     * shows a payment at 100%, a Save that changes nothing mints a cap-exempt
     * `"line"` row at 100, and the apportionment answered minutes later can no
     * longer reduce it. Six £100 payments at 40% private then claim £400 against
     * the group path's £360.
     *
     * The ordering cannot be recovered at read time, so the fan-out enforces it
     * here, where this answer IS the later event by construction.
     *
     * ⚠️ 40% PRIVATE / 60% WORK. A 50/50 share is invariant under the inversion
     * and would pass against an implementation holding the two backwards.
     */
    describe("a group answer CAPS a per-line share it arrives after", () => {
      /** Six £100 phone payments — the reviewer's own worked example. */
      const EE_GROUP = {
        merchantKey: "ee",
        exampleDescription: "EE MOBILE",
        totalPence: 60_000,
        lines: Array.from({ length: 6 }, (_, i) => ({
          date: `2025-0${i + 1}-01`,
          description: "EE MOBILE",
          moneyOutPence: 10_000,
        })),
      };
      const EE_PROPOSAL: Proposal = asProposal({
        group: EE_GROUP,
        outcome: {
          kind: "proposed",
          category: "phone_and_internet",
          confidence: "high",
          reason: "Mobile network.",
        },
      });
      const EE_KEYS = dispositionKeys(EE_GROUP.lines as never);
      const APPORTION_40_PRIVATE = {
        questionId: "apportionment:ee",
        kind: "apportionment",
        privateUsePercent: 40,
      } as const;

      /** One line carrying a `"line"` row at `share`, the rest undecided. */
      const withFirstLineAt = (share: number) =>
        new Map([
          [
            EE_KEYS[0],
            {
              lineKey: EE_KEYS[0],
              merchantKey: "ee",
              category: "phone_and_internet",
              workUsePercent: share,
              exclusionReason: null,
              decidedBy: "line",
              decidedAt: "2026-09-15T10:00:00.000Z",
            },
          ],
        ]);

      beforeEach(() => {
        state.proposals = [EE_PROPOSAL];
      });

      it("reduces a stranded 100 to the group's 60, keeping the category and the 'line' provenance", async () => {
        listDispositions.mockResolvedValue(withFirstLineAt(100));

        const res = await POST(
          post({ leadId: "lead-1", answer: APPORTION_40_PRIVATE }),
        );

        expect(res.status).toBe(201);
        const inputs = saveDispositions.mock.calls[0][0] as {
          lineKey: string;
          category: string | null;
          workUsePercent: number;
          decidedBy: string;
        }[];
        // All six lines are written: five fresh `"bulk"` rows plus the capping
        // row for the one the customer had already touched.
        expect(inputs).toHaveLength(6);

        const capped = inputs.find((i) => i.lineKey === EE_KEYS[0]);
        expect(capped?.workUsePercent).toBe(60);
        // ⚠️ STILL THEIRS. Only the share moves — the category and the
        // provenance are the customer's and survive, which is the C1 rule.
        expect(capped?.category).toBe("phone_and_internet");
        expect(capped?.decidedBy).toBe("line");

        for (const input of inputs.filter((i) => i.lineKey !== EE_KEYS[0])) {
          expect(input.workUsePercent).toBe(60);
          expect(input.decidedBy).toBe("bulk");
        }
      });

      it("does NOT raise a line the customer put BELOW the group share", async () => {
        // A CAP, not an overwrite. 40 is narrower than the group's 60 and is
        // the customer's own statement about that payment; raising it to 60
        // would claim spend they deliberately left out.
        listDispositions.mockResolvedValue(withFirstLineAt(40));

        const res = await POST(
          post({ leadId: "lead-1", answer: APPORTION_40_PRIVATE }),
        );

        expect(res.status).toBe(201);
        const inputs = saveDispositions.mock.calls[0][0] as {
          lineKey: string;
        }[];
        // Five rows: nothing is written for the untouched line at all, so its
        // 40 stays the newest row for that key.
        expect(inputs).toHaveLength(5);
        expect(inputs.map((i) => i.lineKey)).not.toContain(EE_KEYS[0]);
      });

      it("writes no capping row when the group answer implies no reduction", async () => {
        // A plain re-confirmation implies 100% work, so `Math.min` moves
        // nothing and a re-answer over an untouched group stays a genuine
        // no-op rather than appending a row per line to an append-only table.
        listDispositions.mockResolvedValue(withFirstLineAt(100));

        await POST(
          post({
            leadId: "lead-1",
            answer: {
              questionId: "confirm_batch:ee",
              kind: "confirm_batch",
              accepted: true,
              category: "phone_and_internet",
            },
          }),
        );

        const inputs = saveDispositions.mock.calls[0][0] as {
          lineKey: string;
        }[];
        expect(inputs).toHaveLength(5);
        expect(inputs.map((i) => i.lineKey)).not.toContain(EE_KEYS[0]);
      });
    });

    it("SKIPS the fan-out entirely when the disposition read fails", async () => {
      // ⚠️ FAIL-CLOSED, unlike every other branch of this block. A blind
      // fan-out would destroy a decision the customer cannot get back, while a
      // missing fan-out costs nothing: `reconcileGroupLines` makes an undecided
      // line inherit the group's own answer, so the claim is exactly what the
      // group path would have produced. The ANSWER is still saved.
      listDispositions.mockResolvedValue(null as never);

      const res = await POST(
        post({ leadId: "lead-1", answer: CONFIRM_SCREWFIX }),
      );

      expect(res.status).toBe(201);
      expect(saveAnswer).toHaveBeenCalled();
      expect(saveDispositions).not.toHaveBeenCalled();
    });
  });

  it("inverts an apportionment answer, since it stores PRIVATE use", async () => {
    // A phone group's apportionment field is always visible with no prior
    // confirm needed — the same fixture "work-use drafts" above uses.
    state.proposals = [VODAFONE_PROPOSAL];

    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "apportionment:vodafone",
          kind: "apportionment",
          privateUsePercent: 30,
        },
      }),
    );

    expect(res.status).toBe(201);
    const inputs = saveDispositions.mock.calls[0][0] as {
      workUsePercent: number;
    }[];
    expect(inputs).toHaveLength(1);
    // 30% private => 70% work — never 30, which an inverted implementation
    // would (wrongly) write here.
    expect(inputs[0].workUsePercent).toBe(70);
  });

  it("does NOT invert a group_work_amount, which is already a work figure", async () => {
    await POST(post({ leadId: "lead-1", answer: CONFIRM_SCREWFIX }));
    saveDispositions.mockClear();

    // £111.00 of SCREWFIX_GROUP's £370.00 total is an ASYMMETRIC 30% — a
    // 50/50 split would pass whether or not the inversion bug were present
    // (Task 5 shipped ten such tests that could not tell the two apart).
    const res = await POST(
      post({
        leadId: "lead-1",
        answer: {
          questionId: "group_work_amount:screwfix",
          kind: "group_work_amount",
          merchantKey: "screwfix",
          workPence: 11_100,
        },
      }),
    );

    expect(res.status).toBe(201);
    const inputs = saveDispositions.mock.calls[0][0] as {
      workUsePercent: number;
    }[];
    for (const input of inputs) {
      expect(input.workUsePercent).toBe(30);
    }
  });
});

vi.mock("@/lib/upload/ai-review-completion", () => ({
  loadAiReviewCompletion: async () => state.reviewComplete,
}));

it.each(["session", "token"] as const)(
  "blocks a direct %s answer POST until AI review finishes",
  async (kind) => {
    state.reviewComplete = false;
    const ownership =
      kind === "token"
        ? { kind, token: "tok-good" }
        : { kind, leadId: "lead-1" };
    const result = await POST(
      post({
        ownership,
        answer: {
          kind: "turnover_declared",
          questionId: "turnover_declared",
          turnoverPence: 100_000,
          cisDeductedPence: 20_000,
        },
      }),
    );
    expect(result.status).toBe(409);
    expect(await result.json()).toEqual({ error: "ai_review_incomplete" });
    expect(saveAnswer).not.toHaveBeenCalled();
    expect(saveAnswers).not.toHaveBeenCalled();
  },
);
