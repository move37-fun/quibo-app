import { beforeEach, describe, expect, it, vi } from "vitest";
import { asProposal, type Proposal } from "@/lib/expense-categorize/types";
import { dispositionKeys } from "@/lib/expense-form/scope";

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
vi.mock("@/lib/dispositions/store", () => ({
  getDispositionStore: () => ({
    saveDispositions: (inputs: readonly unknown[]) => saveDispositions(inputs),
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
  mfaGateRefuses.mockReturnValue(false);
  saveDispositions.mockClear();
  requireCustomerApiSession.mockClear();
  findLeadForUnexpiredToken.mockClear();
});

describe("POST /api/dashboard/dispositions", () => {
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
