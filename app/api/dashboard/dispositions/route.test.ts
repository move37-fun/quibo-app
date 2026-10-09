import { beforeEach, describe, expect, it, vi } from "vitest";
import { asProposal, type Proposal } from "@/lib/expense-categorize/types";
import { dispositionKeys } from "@/lib/expense-form/scope";
import { type Answer, questionId } from "@/lib/live-questions/types";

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
 * Mirrors the mocking and request-construction style of the sibling
 * `app/api/dashboard/answers/route.test.ts` rather than inventing one: hoisted
 * flag getters, a hoisted `state` bag the tests mutate, and per-module `vi.mock`
 * factories delegating to spies declared above them.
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
  // The real taxonomy is kept: the route must still reject an invented
  // category, and `use_of_home` must still be rejected as unroutable.
  const actual =
    await importOriginal<typeof import("@/config/expense-categories")>();
  return {
    ...actual,
    get EXPENSE_TAXONOMY_SIGNED_OFF() {
      return flags.taxonomySignedOff;
    },
  };
});

const LEAD_BEHIND_LIVE_TOKEN = "lead-from-token";
const SOMEONE_ELSES_LEAD = "lead-belonging-to-someone-else";
const LIVE_TOKEN = "tok-good";
const EXPIRED_TOKEN = "tok-expired";

/** Three Screwfix payments — the middle one is what a subbie corrects. */
const SCREWFIX_LINES = [
  { date: "2025-04-12", description: "SCREWFIX 402", moneyOutPence: 4820 },
  { date: "2025-05-19", description: "SCREWFIX 402", moneyOutPence: 1200 },
  { date: "2025-06-02", description: "SCREWFIX 402", moneyOutPence: 31000 },
];
/** A cash withdrawal — `unplaceable`, so `applyAnswers` claims it group-wide. */
const CASH_LINES = [
  { date: "2025-07-01", description: "CASH WITHDRAWAL", moneyOutPence: 10000 },
];

const SCREWFIX_GROUP = {
  merchantKey: "screwfix",
  exampleDescription: "SCREWFIX 402",
  lines: SCREWFIX_LINES,
  totalPence: 37020,
};
const CASH_GROUP = {
  merchantKey: "cash",
  exampleDescription: "CASH WITHDRAWAL",
  lines: CASH_LINES,
  totalPence: 10000,
};

const SCREWFIX_KEYS = dispositionKeys(SCREWFIX_LINES as never);
const CASH_KEYS = dispositionKeys(CASH_LINES as never);

const PROPOSED_SCREWFIX = asProposal({
  group: SCREWFIX_GROUP as never,
  outcome: {
    kind: "proposed",
    category: "materials",
    confidence: "high",
    reason: "Builders' merchant.",
  },
});
const UNPLACEABLE_CASH = asProposal({
  group: CASH_GROUP as never,
  outcome: { kind: "unplaceable", reason: "Cash withdrawal." },
});

/**
 * A motor merchant, for the two motor-shaped refusals below. Its own effective
 * category is `motor_and_fuel`, which is what makes `motorDisposition` apply.
 */
const FUEL_LINES = [
  { date: "2025-08-03", description: "SHELL BRIDGWATER", moneyOutPence: 6500 },
];
const FUEL_GROUP = {
  merchantKey: "shell",
  exampleDescription: "SHELL BRIDGWATER",
  lines: FUEL_LINES,
  totalPence: 6500,
};
const FUEL_KEYS = dispositionKeys(FUEL_LINES as never);
const PROPOSED_FUEL = asProposal({
  group: FUEL_GROUP as never,
  outcome: {
    kind: "proposed",
    category: "motor_and_fuel",
    confidence: "high",
    reason: "Fuel.",
  },
});

/** A household-looking merchant the classifier routes to use of home. */
const HOME_LINES = [
  { date: "2025-08-09", description: "BRITISH GAS", moneyOutPence: 9000 },
];
const HOME_GROUP = {
  merchantKey: "britishgas",
  exampleDescription: "BRITISH GAS",
  lines: HOME_LINES,
  totalPence: 9000,
};
const HOME_KEYS = dispositionKeys(HOME_LINES as never);
const PROPOSED_HOME = asProposal({
  group: HOME_GROUP as never,
  outcome: {
    kind: "proposed",
    category: "use_of_home",
    confidence: "high",
    reason: "Household energy.",
  },
});

const VAN = { id: "veh-van", label: "Van", kind: "car_or_van" };
const CAR = { id: "veh-car", label: "Car", kind: "car_or_van" };
const roster = (vehicles: readonly { id: string; label: string }[]): Answer =>
  ({
    questionId: questionId("vehicle_roster"),
    kind: "vehicle_roster",
    vehicles,
  }) as unknown as Answer;
const method = (vehicleId: string, m: "mileage" | "actuals"): Answer =>
  ({
    questionId: questionId("motor_method", vehicleId),
    kind: "motor_method",
    vehicleId,
    method: m,
  }) as unknown as Answer;
const confirm = (merchantKey: string, accepted: boolean): Answer =>
  ({
    questionId: questionId("confirm_batch", merchantKey),
    kind: "confirm_batch",
    accepted,
    category: null,
  }) as unknown as Answer;

const state = vi.hoisted(() => ({
  reviewComplete: true,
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
  cases: [{ leadId: "lead-1", taxYear: "2025/26" }] as {
    leadId: string;
    taxYear: string | null;
  }[],
  /** Set per test — the route's own view of which lines exist. */
  proposals: [] as Proposal[],
  proposalsKind: "ready" as
    | "ready"
    | "none"
    | "awaiting_processing"
    | "unavailable",
  saveResult: true,
  /** This lead's stored answers, which decide what `applyAnswers` refuses. */
  answers: [] as Answer[],
  /** The vehicle roster the method answers are filtered against. */
  vehicles: [] as { id: string; label: string; kind: string }[],
  answerScopes: new Map<string, string | null>() as ReadonlyMap<
    string,
    string | null
  > | null,
  dispositions: new Map() as ReadonlyMap<string, unknown> | null,
  alreadyAuthorized: false,
  authorizationUnavailable: false,
}));

const mfaGateRefuses = vi.fn(() => false);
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

/**
 * The token door's lead resolver — the ONLY source of a lead on that path.
 * ⚠️ Unknown and EXPIRED both come back null, which is what makes the two
 * indistinguishable at the HTTP edge; the oracle test below depends on it.
 */
const findLeadForUnexpiredToken = vi.fn(async (token: string) =>
  token === LIVE_TOKEN ? LEAD_BEHIND_LIVE_TOKEN : null,
);
vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    findLeadForUnexpiredToken: (token: string) =>
      findLeadForUnexpiredToken(token),
  }),
}));

const loadCaseProposals = vi.fn(async (_leadId: string) => {
  if (state.proposalsKind === "ready") {
    return {
      kind: "ready" as const,
      proposals: state.proposals,
      missingMerchantKeys: [] as string[],
      batchId: "batch-1",
    };
  }
  return { kind: state.proposalsKind } as { kind: "none" };
});
vi.mock("@/lib/live-questions/case-proposals", () => ({
  loadCaseProposals: (leadId: string) => loadCaseProposals(leadId),
}));

const saveDispositions = vi.fn(
  async (_inputs: readonly unknown[]) => state.saveResult,
);
/**
 * The READ side. The route now runs the REAL `applyAnswers` to find out which
 * groups a per-line decision would actually be read for, and that call takes
 * this lead's existing dispositions.
 */
const listDispositions = vi.fn(async (_leadId: string) => state.dispositions);
vi.mock("@/lib/dispositions/store", () => ({
  getDispositionStore: () => ({
    saveDispositions: (inputs: readonly unknown[]) => saveDispositions(inputs),
    listDispositions: (leadId: string) => listDispositions(leadId),
  }),
}));

const latestAuthorization = vi.fn(async (_leadId: string) =>
  state.alreadyAuthorized ? { id: "authorization-1" } : null,
);
vi.mock("@/lib/recompute/authorization-store", () => ({
  getAuthorizationStore: () => ({
    latestForLead: (leadId: string) => latestAuthorization(leadId),
    authorizationStatus: async (leadId: string) => {
      if (state.authorizationUnavailable) return "unavailable";
      return (await latestAuthorization(leadId)) ? "present" : "absent";
    },
  }),
}));

/**
 * The case state `applyAnswers` reads. ⚠️ NOT A STUB OF THE PREDICATE — the
 * route runs the real `applyAnswers` and reads its own
 * `lineEditableMerchantKeys`, so these fixtures drive the refusal through the
 * same control flow production does. That is the whole point of K1's fix: a
 * predicate over the proposal alone matched the branch and not the state.
 */
const listAnswers = vi.fn(async (_leadId: string) => state.answers);
const listMethodLocks = vi.fn(async (_owner: unknown) => []);
const listVehicles = vi.fn(async (_owner: unknown) => state.vehicles);
const listAnswerScopes = vi.fn(
  async (_leadId: string): Promise<ReadonlyMap<string, string | null> | null> =>
    state.answerScopes,
);
vi.mock("@/lib/live-questions/store", () => ({
  getLiveQuestionStore: () => ({
    listAnswers: (leadId: string) => listAnswers(leadId),
    listMethodLocks: (owner: unknown) => listMethodLocks(owner),
    listVehicles: (owner: unknown) => listVehicles(owner),
    listAnswerScopes: (leadId: string) => listAnswerScopes(leadId),
  }),
}));

const { POST } = await import("./route");

const post = (body: unknown) =>
  POST(
    new Request("https://quibo.co.uk/api/dashboard/dispositions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

/** The middle Screwfix payment, re-filed as "other" and fully work-use. */
const EDIT = {
  lineKey: SCREWFIX_KEYS[1],
  merchantKey: "screwfix",
  category: "other",
  workUsePercent: 100,
};

beforeEach(() => {
  paidEdit.paid = false;
  state.reviewComplete = true;
  flags.customerDashboardEnabled = true;
  flags.taxonomySignedOff = true;
  state.profile = {
    id: "profile-1",
    email: "subbie@example.com",
    role: "user",
    display_name: null,
    avatar_url: null,
  };
  state.cases = [{ leadId: "lead-1", taxYear: "2025/26" }];
  state.proposals = [PROPOSED_SCREWFIX, UNPLACEABLE_CASH];
  state.proposalsKind = "ready";
  state.saveResult = true;
  state.answers = [];
  state.vehicles = [];
  state.answerScopes = new Map();
  state.dispositions = new Map();
  state.alreadyAuthorized = false;
  state.authorizationUnavailable = false;
  mfaGateRefuses.mockReturnValue(false);
  saveDispositions.mockClear();
  requireCustomerApiSession.mockClear();
  findLeadForUnexpiredToken.mockClear();
  latestAuthorization.mockClear();
});

describe("POST /api/dashboard/dispositions", () => {
  it("refuses a paid transaction edit without a draft", async () => {
    paidEdit.paid = true;
    const response = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [EDIT],
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "revision_required" });
    expect(saveDispositions).not.toHaveBeenCalled();
  });
  it("permits an active paid revision despite the original authorization and carries its ID", async () => {
    paidEdit.paid = true;
    state.alreadyAuthorized = true;
    const response = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [EDIT],
      revisionId: "draft",
    });
    expect(response.status).toBe(200);
    expect(saveDispositions).toHaveBeenCalledWith([
      expect.objectContaining({ returnRevisionId: "draft" }),
    ]);
  });
  it("writes one disposition with decidedBy 'line'", async () => {
    const res = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [EDIT],
    });
    expect(res.status).toBe(200);
    expect(saveDispositions).toHaveBeenCalledWith([
      expect.objectContaining({
        lineKey: SCREWFIX_KEYS[1],
        category: "other",
        decidedBy: "line",
      }),
    ]);
  });

  it("resolves the lead SERVER-SIDE on the token branch and ignores the body's leadId", async () => {
    await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      leadId: SOMEONE_ELSES_LEAD,
      edits: [EDIT],
    });
    expect(saveDispositions).toHaveBeenCalledWith([
      expect.objectContaining({ leadId: LEAD_BEHIND_LIVE_TOKEN }),
    ]);
  });

  it("stamps profileId NULL on the token branch, since no identity was proved", async () => {
    await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [EDIT],
    });
    expect(saveDispositions).toHaveBeenCalledWith([
      expect.objectContaining({ profileId: null }),
    ]);
  });

  it("stamps the session's profile id on the session branch", async () => {
    await post({
      ownership: { kind: "session", leadId: "lead-1" },
      edits: [EDIT],
    });
    expect(saveDispositions).toHaveBeenCalledWith([
      expect.objectContaining({ leadId: "lead-1", profileId: "profile-1" }),
    ]);
  });

  it("refuses every disposition write once the return has been authorised", async () => {
    state.alreadyAuthorized = true;

    const token = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [EDIT],
    });
    const session = await post({
      ownership: { kind: "session", leadId: "lead-1" },
      edits: [EDIT],
    });

    expect(token.status).toBe(409);
    expect(session.status).toBe(409);
    expect(await token.json()).toEqual({ error: "already_authorized" });
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  it("fails closed when authorization state cannot be read", async () => {
    state.authorizationUnavailable = true;

    const res = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [EDIT],
    });

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "authorization_unavailable" });
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  it("404s a session claiming a lead outside its OWN re-derived adoptable set", async () => {
    const res = await post({
      ownership: { kind: "session", leadId: SOMEONE_ELSES_LEAD },
      edits: [EDIT],
    });
    expect(res.status).toBe(404);
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  it("404s an unknown token exactly as an expired one does, leaking no oracle", async () => {
    const unknown = await post({
      ownership: { kind: "token", token: "nope" },
      edits: [EDIT],
    });
    const expired = await post({
      ownership: { kind: "token", token: EXPIRED_TOKEN },
      edits: [EDIT],
    });
    expect(unknown.status).toBe(404);
    expect(expired.status).toBe(404);
    expect(await unknown.text()).toBe(await expired.text());
  });

  it("refuses a lineKey that is not in this lead's own parsed batches", async () => {
    const res = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [{ ...EDIT, lineKey: "a-line-from-someone-elses-case" }],
    });
    expect(res.status).toBe(400);
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  it("refuses a workUsePercent outside 0..100", async () => {
    for (const workUsePercent of [-1, 101]) {
      const res = await post({
        ownership: { kind: "token", token: LIVE_TOKEN },
        edits: [{ ...EDIT, workUsePercent }],
      });
      expect(res.status).toBe(400);
    }
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  it("refuses a category that is not an ExpenseCategoryId", async () => {
    const res = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [{ ...EDIT, category: "tools_and_utilities" }],
    });
    expect(res.status).toBe(400);
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  /**
   * ⛔ `use_of_home` IS A REAL CATEGORY AND STILL MUST NOT BE ROUTABLE. Its
   * claim is HMRC's hours-banded flat rate over declared hours, never a share of
   * a transaction, so a payment filed under it claims a household bill in full
   * AND stacks on the flat rate — the one method Aaron explicitly refused. The
   * runner and the card pickers already exclude it via `TRANSACTION_CATEGORIES`;
   * a route that accepted it would reopen the hole behind both of them.
   */
  it("refuses use_of_home, which is a real category but never a transaction's", async () => {
    const res = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [{ ...EDIT, category: "use_of_home" }],
    });
    expect(res.status).toBe(400);
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  it("writes NOTHING when any edit in the batch is invalid", async () => {
    const res = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [
        EDIT,
        { ...EDIT, lineKey: SCREWFIX_KEYS[2], workUsePercent: 500 },
      ],
    });
    expect(res.status).toBe(400);
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  /**
   * ADDITION 3. Only `applyAnswers`' `proposed` branch consults dispositions,
   * so a row written against an `unplaceable` group would be stored and read by
   * nothing — the figure would not move. Refused here, and the ledger declines
   * to offer the control on the same groups using the same predicate, so a
   * subbie sees a reason rather than a dead button.
   */
  it("REFUSES a line in a group whose claim ignores per-line decisions", async () => {
    const res = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [
        {
          lineKey: CASH_KEYS[0],
          merchantKey: "cash",
          category: "materials",
          workUsePercent: 100,
        },
      ],
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "group_not_line_editable" });
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  /**
   * ⚠️ ASYMMETRIC ON PURPOSE — 40/60, never 50/50, which is invariant under
   * inversion and so proves nothing about which way round a share is stored.
   * `work_use_percent` holds WORK use, so 40 in the body must be 40 in the row.
   */
  it("stores the WORK share as given, never inverted", async () => {
    await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [{ ...EDIT, workUsePercent: 40 }],
    });
    expect(saveDispositions).toHaveBeenCalledWith([
      expect.objectContaining({ workUsePercent: 40 }),
    ]);
  });

  it("accepts a null category as 'not for the business', with the customer's own reason", async () => {
    const res = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [{ ...EDIT, category: null, workUsePercent: 0 }],
    });
    expect(res.status).toBe(200);
    expect(saveDispositions).toHaveBeenCalledWith([
      expect.objectContaining({ category: null, exclusionReason: "declined" }),
    ]);
  });

  it("takes the merchant key from the GROUP and refuses a body that disagrees", async () => {
    const res = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [{ ...EDIT, merchantKey: "toolstation" }],
    });
    expect(res.status).toBe(400);
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  it("refuses two edits for the SAME line in one batch rather than silently last-winning", async () => {
    const res = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [EDIT, { ...EDIT, category: "materials" }],
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "duplicate_line" });
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  it("scopes every row to the batch the line was parsed from", async () => {
    await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [EDIT],
    });
    expect(saveDispositions).toHaveBeenCalledWith([
      expect.objectContaining({ batchId: "batch-1", merchantKey: "screwfix" }),
    ]);
  });

  it("404s while EXPENSE_TAXONOMY_SIGNED_OFF is false, on BOTH branches", async () => {
    flags.taxonomySignedOff = false;
    for (const ownership of [
      { kind: "token", token: LIVE_TOKEN },
      { kind: "session", leadId: "lead-1" },
    ]) {
      const res = await post({ ownership, edits: [EDIT] });
      expect(res.status).toBe(404);
    }
    // Refused before either proof is even read — the route must not confirm it
    // exists while the flow is dark.
    expect(requireCustomerApiSession).not.toHaveBeenCalled();
    expect(findLeadForUnexpiredToken).not.toHaveBeenCalled();
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  /**
   * ⛔ THE DASHBOARD FLAG GATES THE SESSION BRANCH ONLY. The campaign journey
   * ends on the token surface, so riding this flag there would take the token
   * ledger dark whenever the dashboard went dark.
   */
  it("404s the SESSION branch when the dashboard is dark, but not the TOKEN one", async () => {
    flags.customerDashboardEnabled = false;
    const session = await post({
      ownership: { kind: "session", leadId: "lead-1" },
      edits: [EDIT],
    });
    expect(session.status).toBe(404);
    const token = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [EDIT],
    });
    expect(token.status).toBe(200);
  });

  it("401s a signed-out session caller", async () => {
    state.profile = null;
    const res = await post({
      ownership: { kind: "session", leadId: "lead-1" },
      edits: [EDIT],
    });
    expect(res.status).toBe(401);
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  it("honours an MFA refusal", async () => {
    mfaGateRefuses.mockReturnValue(true);
    const res = await post({
      ownership: { kind: "session", leadId: "lead-1" },
      edits: [EDIT],
    });
    expect(res.status).toBe(403);
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  it("400s a body with no ownership discriminant, and never falls back to a leadId", async () => {
    const res = await post({ leadId: "lead-1", edits: [EDIT] });
    expect(res.status).toBe(400);
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  it("400s an empty edit list", async () => {
    const res = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [],
    });
    expect(res.status).toBe(400);
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  /**
   * ⚠️ NOT A 400. "We could not read this case's lines" must never be reported
   * as "that line is not yours" — the caller would be told their own correction
   * was illegitimate, when the right answer to our outage is a retry.
   */
  it("503s rather than 400s when the proposals read itself fails", async () => {
    state.proposalsKind = "unavailable";
    const res = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [EDIT],
    });
    expect(res.status).toBe(503);
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  it("409s while the statements have not become claims yet", async () => {
    state.proposalsKind = "awaiting_processing";
    const res = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [EDIT],
    });
    expect(res.status).toBe(409);
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  /**
   * ⚠️ REPORTED, NOT SWALLOWED — the opposite of the answers route's fan-out.
   * There the customer's answer is already safely saved and the rows are
   * repairable; here THIS request is the customer's decision, so reporting
   * success would leave their screen showing a correction the return lacks.
   */
  it("500s when the write fails, rather than reporting a correction that did not land", async () => {
    state.saveResult = false;
    const res = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [EDIT],
    });
    expect(res.status).toBe(500);
  });
});

/**
 * K1 — THE DEAD CONTROL BY CASE STATE, NOT BY OUTCOME KIND.
 *
 * ⛔ Every group below has `outcome.kind === "proposed"`, so the first version
 * of this route accepted all of them. `applyAnswers` `continue`s before its
 * disposition path for each, so the row would have been written and read by
 * nothing: the subbie changes the row, the figure does not move, which is the
 * exact complaint this whole feature exists to answer.
 */
describe("POST /api/dashboard/dispositions — groups whose claim ignores lines", () => {
  const postFuel = () =>
    post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [
        {
          lineKey: FUEL_KEYS[0],
          merchantKey: "shell",
          category: "materials",
          workUsePercent: 100,
        },
      ],
    });

  it("409s a group the customer DECLINED", async () => {
    state.answers = [confirm("screwfix", false)];
    const res = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [EDIT],
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "group_not_line_editable" });
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  it("409s motor spend already covered by a MILEAGE claim", async () => {
    state.proposals = [PROPOSED_FUEL];
    state.vehicles = [VAN];
    state.answers = [
      roster([VAN]),
      method(VAN.id, "mileage"),
      confirm("shell", true),
    ];
    const res = await postFuel();
    expect(res.status).toBe(409);
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  it("409s a group the use-of-home flat rate already covers", async () => {
    state.proposals = [PROPOSED_HOME];
    state.answers = [confirm("britishgas", true)];
    const res = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [
        {
          lineKey: HOME_KEYS[0],
          merchantKey: "britishgas",
          category: "materials",
          workUsePercent: 100,
        },
      ],
    });
    expect(res.status).toBe(409);
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  /**
   * ⛔ THE SUB-CASE THAT SURVIVED FIX ROUND 1, and the reason the test above is
   * not enough: it uses a NON-motor group, so nothing exercised the overlap.
   *
   * The unattributed guard sits ABOVE the decline exclusion, so a
   * declined-AND-unattributed motor group used to take the hold's "still
   * editable" branch and `continue` before the decline was considered. And
   * `questions.ts` gates `pushAttribution` on `accepted &&`, so a declined
   * group pushes NO question either: `outstanding` can be EMPTY, a figure IS on
   * screen, and the row would be written and read by nothing.
   */
  it("409s a DECLINED motor group even while its vehicle is unattributed", async () => {
    state.proposals = [PROPOSED_FUEL];
    state.vehicles = [VAN, CAR];
    state.answers = [
      roster([VAN, CAR]),
      method(VAN.id, "mileage"),
      method(CAR.id, "actuals"),
      // Unattributed (the two methods disagree and no vehicle is named for this
      // merchant) AND declined. Either alone is a different case.
      confirm("shell", false),
    ];
    const res = await postFuel();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "group_not_line_editable" });
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  /**
   * ⚠️ THE HOLD ITSELF IS STILL OFFERED, and that is what the decline above is
   * distinguished FROM. An accepted unattributed group is genuinely mid-journey:
   * `buildQuestions` pushes `vehicle_attribution`, so `applied.outstanding` is
   * non-empty and `caseFigureFrom` shows no figure at all. Nothing on screen can
   * appear not to move, and the row is read the moment the vehicle is named.
   */
  it("still ACCEPTS an ACCEPTED unattributed motor group, which is held rather than refused", async () => {
    state.proposals = [PROPOSED_FUEL];
    state.vehicles = [VAN, CAR];
    state.answers = [
      roster([VAN, CAR]),
      method(VAN.id, "mileage"),
      method(CAR.id, "actuals"),
      confirm("shell", true),
    ];
    const res = await postFuel();
    expect(res.status).toBe(200);
    expect(saveDispositions).toHaveBeenCalled();
  });

  /**
   * The same reasoning, one step earlier: on a FRESH case nothing is answered,
   * so declining on "no answer yet" would make the whole ledger read-only at
   * first contact.
   */
  it("ACCEPTS a group whose own question has not been answered yet", async () => {
    state.answers = [];
    const res = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [EDIT],
    });
    expect(res.status).toBe(200);
  });

  /**
   * ⛔ `listAnswers` SWALLOWS A FAILED READ AND RETURNS `[]`, and `[]` is the
   * one value that WIDENS this predicate: every group then looks unanswered and
   * comes back line-editable, so a Supabase blip turns a correctly-declined
   * control into an offered one. `listAnswerScopes` runs the same query over
   * the same table and returns one key per current answer row, so a non-empty
   * scopes map beside an empty answer list is a state a healthy pair of reads
   * cannot produce.
   */
  it("503s when the answers read silently returned [] while scopes still has rows", async () => {
    state.answers = [];
    state.answerScopes = new Map([
      [questionId("confirm_batch", "screwfix"), null],
    ]);
    const res = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [EDIT],
    });
    expect(res.status).toBe(503);
    expect(saveDispositions).not.toHaveBeenCalled();
  });

  // ⚠️ AND A LEAD THAT GENUINELY HAS NO ANSWERS STILL WORKS. Both reads come
  // back empty together, which is the honest shape of a fresh case; a guard
  // that refused it would make the ledger unusable at first contact.
  it("does NOT 503 a lead that genuinely has no answers at all", async () => {
    state.answers = [];
    state.answerScopes = new Map();
    const res = await post({
      ownership: { kind: "token", token: LIVE_TOKEN },
      edits: [EDIT],
    });
    expect(res.status).toBe(200);
  });

  // ⚠️ 503, NOT 409 OR 400. These reads decide which groups come back
  // line-editable, so defaulting either would refuse a legitimate edit or
  // accept one nothing reads.
  it("503s rather than guessing when the case-state reads fail", async () => {
    for (const broken of ["scopes", "dispositions"] as const) {
      state.answerScopes = broken === "scopes" ? null : new Map();
      state.dispositions = broken === "dispositions" ? null : new Map();
      const res = await post({
        ownership: { kind: "token", token: LIVE_TOKEN },
        edits: [EDIT],
      });
      expect(res.status).toBe(503);
    }
    expect(saveDispositions).not.toHaveBeenCalled();
  });
});

vi.mock("@/lib/upload/ai-review-completion", () => ({
  loadAiReviewCompletion: async () => state.reviewComplete,
}));

it("blocks a direct correction POST until all AI review finishes", async () => {
  state.reviewComplete = false;
  const result = await post({
    ownership: { kind: "token", token: LIVE_TOKEN },
    edits: [EDIT],
  });
  expect(result.status).toBe(409);
  expect(await result.json()).toEqual({ error: "ai_review_incomplete" });
});
