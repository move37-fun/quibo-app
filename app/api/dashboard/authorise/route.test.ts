import { beforeEach, describe, expect, it, vi } from "vitest";
import { asProposal } from "@/lib/expense-categorise/types";
import { lineKeys, scopeDigest } from "@/lib/expense-form/scope";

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
  const actual =
    await importOriginal<typeof import("@/config/expense-categories")>();
  return {
    ...actual,
    get EXPENSE_TAXONOMY_SIGNED_OFF() {
      return flags.taxonomySignedOff;
    },
  };
});

// Hoisted separately (rather than inlined in `state` below) so `beforeEach`
// can reset `state.answers` back to this exact reference — see the comment
// there for why the reset exists.
const DEFAULT_ANSWERS = vi.hoisted((): unknown[] => [
  {
    questionId: "turnover_declared",
    kind: "turnover_declared",
    turnoverPence: 3_000_000,
    cisDeductedPence: 600_000,
  },
  {
    questionId: "use_of_home_hours",
    kind: "use_of_home_hours",
    hoursPerMonth: 10,
  },
  // Unconditional too, and for a related reason: the CIS materials figure is
  // asked of everyone precisely so we can say we do not use it as a cost.
  // Zero is "my statements show no materials".
  {
    questionId: "cis_materials_declared",
    kind: "cis_materials_declared",
    materialsPence: 0,
  },
  // Unconditional since the cash-basis disposal question landed: nothing can
  // detect a sale, so it is asked of everyone and a case is not final until
  // it is answered. Zero is the "sold nothing" answer.
  {
    questionId: "disposal_proceeds",
    kind: "disposal_proceeds",
    proceedsPence: 0,
  },
  // Unconditional since 2026-08-25: the vehicle roster is asked of everyone
  // rather than only of a case with categorised motor spend, because no bank
  // line can reveal a vehicle bought or run in cash. An EMPTY roster is the
  // "I didn't use a vehicle" answer, and — like the zeroes above — a case is
  // not final until it is given, since an unanswered roster may be hiding a
  // mileage claim or a capital allowance.
  {
    questionId: "vehicle_roster",
    kind: "vehicle_roster",
    vehicles: [],
  },
]);

const state = vi.hoisted(() => ({
  /**
   * The lead's saved mandate, if any. Null is the common case: no card on file.
   * `amountPence` is the fee resolved and persisted at mandate time — the value
   * the route reports back, and the only defensible source for it.
   */
  mandate: null as { id: string; amountPence: number | null } | null,
  profile: { id: "profile-1", email: "subbie@example.com" } as {
    id: string;
    email: string | null;
  } | null,
  /**
   * Whether the MFA gate refuses this caller. The decision itself is covered
   * exhaustively in lib/auth/mfa-gate.test.ts and lib/auth/customer-session.
   * test.ts, so this route only needs to prove it HONOURS the refusal.
   */
  mfaRequired: false,
  cases: [
    {
      leadId: "lead-1",
      taxYear: "2025/26",
      taxRegion: null as string | null,
      maskedName: "J**",
      capturedAt: "2026-01-01",
    },
  ],
  answers: DEFAULT_ANSWERS,
  proposals: { kind: "none" } as { kind: string; proposals?: unknown[] },
  /**
   * What `listAnswerScopes` hands back — the recorded scope of each answer, or
   * `null` for a FAILED READ. An empty map is the default because every
   * fixture above is a case-level answer with no group to go stale against.
   */
  answerScopes: new Map<string, string | null>() as ReadonlyMap<
    string,
    string | null
  > | null,
  // Empty by default so every other test here exercises the unflagged path. Note
  // `runSecondCheck` is MOCKED in this file, so these are not the live thresholds —
  // the gate opening on 2026-08-19 does not change what these fixtures mean.
  secondCheckFlags: [] as unknown[],
  saveResult: true,
}));

vi.mock("@/lib/recompute/second-check", () => ({
  runSecondCheck: () => state.secondCheckFlags,
}));

vi.mock("@/lib/auth/customer-session", async () => {
  const { NextResponse } = await import("next/server");
  return {
    requireCustomerApiSession: async () => {
      if (!state.profile) return { status: "signed-out" };
      if (state.mfaRequired) {
        return {
          status: "mfa-required",
          response: NextResponse.json(
            { error: "mfa_required" },
            { status: 403 },
          ),
        };
      }
      return { status: "ok", profile: state.profile };
    },
  };
});
vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: async () => state.cases,
}));
vi.mock("@/lib/live-questions/case-proposals", () => ({
  loadCaseProposals: async () => state.proposals,
}));
vi.mock("@/lib/live-questions/store", () => ({
  getLiveQuestionStore: () => ({
    listAnswers: async () => state.answers,
    listMethodLocks: async () => [],
    listVehicles: async () => [],
    // The route reads this to drop any answer a later upload has outgrown
    // BEFORE applyAnswers — it used to skip the read entirely, which is why
    // this mock did not have the method at all.
    listAnswerScopes: async () => state.answerScopes,
  }),
}));

const saveAuthorisation = vi.fn(async (_i: unknown) => state.saveResult);
/** Null = this lead has never authorised, which is every pre-existing test. */
const latestForLead = vi.fn(async (_leadId: string): Promise<unknown> => null);
vi.mock("@/lib/recompute/authorisation-store", () => ({
  getAuthorisationStore: () => ({
    saveAuthorisation: (i: unknown) => saveAuthorisation(i),
    latestForLead: (id: string) => latestForLead(id),
  }),
}));

const chargeFilingFee = vi.fn(
  async (
    _i: unknown,
  ): Promise<{ status: string; paymentIntentId?: string }> => ({
    status: "succeeded",
    paymentIntentId: "pi_1",
  }),
);
vi.mock("@/lib/billing/charge", () => ({
  chargeFilingFee: (i: unknown) => chargeFilingFee(i),
}));

const latestMandateForLead = vi.fn(
  async (
    _leadId: string,
  ): Promise<{ id: string; amountPence: number | null } | null> =>
    state.mandate,
);
vi.mock("@/lib/billing/store", () => ({
  getPaymentStore: () => ({
    latestMandateForLead: (id: string) => latestMandateForLead(id),
  }),
}));

import { POST } from "./route";

function post(body: unknown): Request {
  return new Request("http://localhost/api/dashboard/authorise", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  flags.customerDashboardEnabled = true;
  flags.taxonomySignedOff = true;
  state.profile = { id: "profile-1", email: "subbie@example.com" };
  state.mfaRequired = false;
  state.cases = [
    {
      leadId: "lead-1",
      taxYear: "2025/26",
      taxRegion: null,
      maskedName: "J**",
      capturedAt: "2026-01-01",
    },
  ];
  state.proposals = { kind: "none" };
  // Reset alongside the rest of `state`: three tests below (the "answers a
  // later upload has outgrown" suite) overwrite this with
  // `answersWithConfirmedGroup()` and restore it manually AFTER their
  // assertions, so a failed assertion in any of them used to skip the restore
  // and leak a polluted answer set into every later test in the file.
  state.answers = DEFAULT_ANSWERS;
  state.answerScopes = new Map();
  state.secondCheckFlags = [];
  state.saveResult = true;
  state.mandate = null;
  saveAuthorisation.mockClear();
  chargeFilingFee.mockClear();
  latestMandateForLead.mockClear();
  latestForLead.mockClear();
  latestForLead.mockResolvedValue(null);
});

describe("POST /api/dashboard/authorise — one authorisation per lead", () => {
  // The sharpest place for the MFA gate to hold: this route authorises a real
  // tax return AND can charge a saved card, so a caller who owes a second
  // factor must be refused BEFORE any of that — and with a status, never a
  // redirect, since the dashboard calls it with fetch.
  it("403s a caller who owes a second factor, before authorising or charging", async () => {
    state.mfaRequired = true;
    const response = await POST(post({ leadId: "lead-1" }));
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: "mfa_required" });
  });

  it("refuses a second authorisation and takes NO second fee", async () => {
    // The double-charge path found on production, 21 Aug 2026: the "done" state
    // lived only in AuthorisationFlow's client state, so a reload re-offered the
    // authorise button with nothing saying the customer had already paid. A
    // second POST used to mint a second append-only row AND charge again —
    // `chargeFilingFee` reads the stored mandate and would create another
    // PaymentIntent quite happily.
    latestForLead.mockResolvedValue({ leadId: "lead-1" });
    state.mandate = { id: "pay-1", amountPence: 1000 };

    const res = await POST(post({ leadId: "lead-1" }));

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({
      error: "already_authorised",
    });
    // Both halves matter: no second row, and — the expensive one — no second charge.
    expect(saveAuthorisation).not.toHaveBeenCalled();
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });

  it("refuses BEFORE recompute, so a repeat cannot reach the card", async () => {
    // Asserted via the mandate lookup rather than by timing: reaching the charge
    // block at all requires that read, so never touching it proves the guard sits
    // upstream of everything expensive.
    latestForLead.mockResolvedValue({ leadId: "lead-1" });

    await POST(post({ leadId: "lead-1" }));

    expect(latestMandateForLead).not.toHaveBeenCalled();
  });

  it("still authorises a lead that has never authorised", async () => {
    // The guard must not break the first, normal authorisation.
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(201);
    expect(saveAuthorisation).toHaveBeenCalled();
  });
});

describe("POST /api/dashboard/authorise — the charge at handover", () => {
  it("charges nothing when the customer has no saved card", async () => {
    // The common path, and the free cohort's path: no mandate, no charge, and the
    // authorisation still succeeds.
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(201);
    await expect(res.json()).resolves.toMatchObject({ charge: "none" });
    expect(saveAuthorisation).toHaveBeenCalled();
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });

  it("charges the mandate found from the lead, never an id from the body", async () => {
    state.mandate = { id: "pay_real", amountPence: 1000 };
    // A caller trying to point the charge at someone else's mandate.
    const res = await POST(
      post({ leadId: "lead-1", paymentId: "pay_someone_else" }),
    );
    expect(res.status).toBe(201);
    expect(latestMandateForLead).toHaveBeenCalledWith("lead-1");
    expect(chargeFilingFee).toHaveBeenCalledWith({ paymentId: "pay_real" });
  });

  it("records the authorisation even when the card is declined", async () => {
    // The customer authorised — that is a fact, and losing it because a card
    // failed would be the worse outcome. The decline is reported, not thrown.
    state.mandate = { id: "pay_1", amountPence: 1000 };
    chargeFilingFee.mockResolvedValueOnce({
      status: "failed" as const,
      paymentIntentId: "pi_declined",
    });
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(201);
    await expect(res.json()).resolves.toMatchObject({ charge: "failed" });
    expect(saveAuthorisation).toHaveBeenCalled();
  });

  it("reports the fee from the PAYMENT ROW, so the receipt names what was charged", async () => {
    // The amount is persisted at mandate time and `chargeFilingFee` charges that
    // stored value. Reporting anything re-derived from config here would let the
    // receipt quote a price the customer never authorised — and the introductory
    // £10 override means config and the row genuinely can differ.
    state.mandate = { id: "pay_1", amountPence: 4900 };
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(201);
    await expect(res.json()).resolves.toMatchObject({
      charge: "succeeded",
      feePence: 4900,
    });
  });

  it("reports no fee at all when there is no mandate", async () => {
    // The free cohort's path. A number here would put a fee on a screen we
    // promised would cost nothing.
    const res = await POST(post({ leadId: "lead-1" }));
    await expect(res.json()).resolves.toMatchObject({
      charge: "none",
      feePence: null,
    });
  });

  it("does not charge when the authorisation could not be saved", async () => {
    // No handover, no charge — the order in the route is what guarantees this.
    state.mandate = { id: "pay_1", amountPence: 1000 };
    state.saveResult = false;
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(500);
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });
});

describe("POST /api/dashboard/authorise", () => {
  it("404s while the dashboard is dark, before reading the session", async () => {
    flags.customerDashboardEnabled = false;
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(404);
    expect(saveAuthorisation).not.toHaveBeenCalled();
  });

  it("rejects a lead the session does not own, and writes nothing", async () => {
    const res = await POST(post({ leadId: "someone-elses-lead" }));
    expect(res.status).toBe(404);
    expect(saveAuthorisation).not.toHaveBeenCalled();
  });

  it("STORES THE FIGURE IT COMPUTED, never one from the request body", async () => {
    // The property this route exists to hold. A client-supplied box 20 would
    // let anyone authorise any number against their own case, and it would
    // render perfectly on every later screen because nothing re-derives it.
    const res = await POST(
      post({ leadId: "lead-1", box20: 999_999, turnoverPence: 1 }),
    );
    expect(res.status).toBe(201);
    const saved = saveAuthorisation.mock.calls[0]?.[0] as {
      result: { boxes: { box9: number; box20: number } };
    };
    // £30,000 turnover and no confirmed claims — from the ANSWERS, not the body.
    expect(saved.result.boxes.box9).toBe(30_000);
    expect(saved.result.boxes.box20).toBe(0);
  });

  it("refuses while any question is still outstanding", async () => {
    // The server-side half of the screen's rule: a provisional total is a
    // silent under-claim, and the screen can be bypassed.
    state.answers = [
      {
        questionId: "turnover_declared",
        kind: "turnover_declared",
        turnoverPence: 3_000_000,
        cisDeductedPence: 600_000,
      },
    ];
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("questions_outstanding");
    // Restore for the remaining tests.
    state.answers = [
      {
        questionId: "turnover_declared",
        kind: "turnover_declared",
        turnoverPence: 3_000_000,
        cisDeductedPence: 600_000,
      },
      {
        questionId: "use_of_home_hours",
        kind: "use_of_home_hours",
        hoursPerMonth: 10,
      },
      {
        questionId: "cis_materials_declared",
        kind: "cis_materials_declared",
        materialsPence: 0,
      },
      {
        questionId: "disposal_proceeds",
        kind: "disposal_proceeds",
        proceedsPence: 0,
      },
      // The empty roster — "I didn't use a vehicle". Unconditional since
      // 2026-08-25, so a case is not final without it; see the shared fixture.
      {
        questionId: "vehicle_roster",
        kind: "vehicle_roster",
        vehicles: [],
      },
    ];
  });

  it("refuses a region we hold no signed-off bands for", async () => {
    state.cases = [
      {
        leadId: "lead-1",
        taxYear: "2025/26",
        taxRegion: "scotland",
        maskedName: "J**",
        capturedAt: "2026-01-01",
      },
    ];
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("unsupported_tax_region");
    expect(saveAuthorisation).not.toHaveBeenCalled();
  });

  it("refuses to authorise while uploaded statements are still unprocessed", async () => {
    // The statements exist and their expenses are missing from any figure
    // computed right now — authorising would charge for a return that
    // silently omits them.
    state.proposals = { kind: "awaiting_processing" };
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({
      error: "statements_awaiting_processing",
    });
    expect(saveAuthorisation).not.toHaveBeenCalled();
  });

  it("still authorises a subbie who never uploaded statements", async () => {
    // Labour-only: no statements, no bank-derived expenses, and nothing wrong
    // with that. Blocking here would strand them with no route forward.
    state.proposals = { kind: "none" };
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(201);
    expect(saveAuthorisation).toHaveBeenCalled();
  });

  it("refuses when the proposal read failed, rather than guessing", async () => {
    // Fail-closed: we cannot tell whether expenses are missing, and the cost
    // of being wrong is a customer paying for an understated return. Missing
    // proposals would simply be absent from box 20 — an under-claim that
    // reconciles against everything else on the stored row.
    state.proposals = { kind: "unavailable" };
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({
      error: "statements_awaiting_processing",
    });
    expect(saveAuthorisation).not.toHaveBeenCalled();
  });

  it("does not commit a flagged figure until the customer confirms it", async () => {
    // Aaron, 2026-08-18: "If one fires — yes, ask them to double-check and confirm
    // it." So the FIRST attempt still 409s — a flagged total must not be committable
    // in one click — but the refusal is now answerable rather than final.
    state.secondCheckFlags = [
      {
        code: "expense_ratio_high",
        message: "Your expenses are high compared with what you were paid.",
        merchantKey: null,
      },
    ];
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(409);

    const body = (await res.json()) as { error: string; flags: unknown[] };
    expect(body.error).toBe("second_check_flags");
    // Returned so the client can name the points to look at, rather than
    // showing a bare failure on the one screen that has to be trustworthy.
    expect(body.flags).toHaveLength(1);
    expect(saveAuthorisation).not.toHaveBeenCalled();
  });

  it("authorises once the acknowledgement names the flags that fired", async () => {
    state.secondCheckFlags = [
      {
        code: "expense_ratio_high",
        message: "Your expenses are high compared with what you were paid.",
        merchantKey: null,
      },
    ];
    const res = await POST(
      post({
        leadId: "lead-1",
        acknowledgedFlagCodes: ["expense_ratio_high"],
      }),
    );
    expect(res.status).toBe(201);
    expect(saveAuthorisation).toHaveBeenCalledTimes(1);
  });

  it("RECORDS what was acknowledged, because a confirmation nobody stored is not evidence", async () => {
    state.secondCheckFlags = [
      { code: "expense_ratio_high", message: "m", merchantKey: null },
      { code: "single_claim_large", message: "m", merchantKey: "screwfix" },
    ];
    await POST(
      post({
        leadId: "lead-1",
        acknowledgedFlagCodes: ["single_claim_large", "expense_ratio_high"],
      }),
    );
    const input = saveAuthorisation.mock.calls[0]?.[0] as {
      acknowledgedFlagCodes: readonly string[];
    };
    expect([...input.acknowledgedFlagCodes].sort()).toEqual([
      "expense_ratio_high",
      "single_claim_large",
    ]);
  });

  it("REFUSES an acknowledgement that does not name every flag now firing", async () => {
    // THE BYPASS THIS GUARD EXISTS FOR. Two flags fired and the body confirms one,
    // so what the customer confirmed is not what is about to be committed. A bare
    // `reconfirmed: true` would have the same shape as this and must fail the same
    // way — the check is worthless if a direct POST can wave it through.
    state.secondCheckFlags = [
      { code: "expense_ratio_high", message: "m", merchantKey: null },
      { code: "single_claim_large", message: "m", merchantKey: "screwfix" },
    ];
    const res = await POST(
      post({ leadId: "lead-1", acknowledgedFlagCodes: ["expense_ratio_high"] }),
    );
    expect(res.status).toBe(409);
    expect(saveAuthorisation).not.toHaveBeenCalled();
  });

  it("REFUSES an acknowledgement naming a flag that is NOT firing", async () => {
    // The stale direction: the customer confirmed a set from an earlier render and
    // the figures have since moved. Their confirmation was about different numbers.
    state.secondCheckFlags = [
      { code: "expense_ratio_high", message: "m", merchantKey: null },
    ];
    const res = await POST(
      post({
        leadId: "lead-1",
        acknowledgedFlagCodes: ["expense_ratio_high", "single_claim_large"],
      }),
    );
    expect(res.status).toBe(409);
    expect(saveAuthorisation).not.toHaveBeenCalled();
  });

  it("ignores a non-array acknowledgement rather than trusting it", async () => {
    state.secondCheckFlags = [
      { code: "expense_ratio_high", message: "m", merchantKey: null },
    ];
    for (const bogus of [true, "expense_ratio_high", 1, {}, null]) {
      saveAuthorisation.mockClear();
      const res = await POST(
        post({ leadId: "lead-1", acknowledgedFlagCodes: bogus }),
      );
      expect(res.status, JSON.stringify(bogus)).toBe(409);
      expect(saveAuthorisation).not.toHaveBeenCalled();
    }
  });

  it("records an EMPTY acknowledgement list when nothing fired", async () => {
    // The ordinary path. The column distinguishes "no check fired" from "a warning
    // was accepted", so an unflagged authorisation must not claim the latter.
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(201);
    const input = saveAuthorisation.mock.calls[0]?.[0] as {
      acknowledgedFlagCodes: readonly string[];
    };
    expect(input.acknowledgedFlagCodes).toEqual([]);
  });

  it("refuses a lead with no tax year rather than defaulting one", async () => {
    state.cases = [
      {
        leadId: "lead-1",
        taxYear: null as unknown as string,
        taxRegion: null,
        maskedName: "J**",
        capturedAt: "2026-01-01",
      },
    ];
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("lead_missing_tax_year");
  });
});

/**
 * ⚠️ THE SNAPSHOT IS WHY THIS MATTERS. `return_authorisations` records the
 * figures at the moment of authorisation, so an answer a later upload has
 * outgrown does not merely mis-render a screen here — it commits a wider claim
 * than the customer ever saw, out of figures that are every one of them real.
 *
 * This route read `listAnswers` and never `listAnswerScopes`: the scope filter
 * lived inside `buildExpenseForm`, which this route does not call at all. The
 * mock in this file did not even have the method, which is how the gap stayed
 * invisible.
 */
describe("POST /api/dashboard/authorise — answers a later upload has outgrown", () => {
  const ORIGINAL_LINES = [
    {
      date: "2025-04-10",
      description: "TRAVIS PERKINS",
      moneyOutPence: 10_000,
    },
  ];
  // The same group after a second statement upload added a £50 line.
  const CURRENT_LINES = [
    ...ORIGINAL_LINES,
    { date: "2025-05-12", description: "TRAVIS PERKINS", moneyOutPence: 5_000 },
  ];

  /** Every case-level answer the route needs, PLUS the group's confirmation. */
  function answersWithConfirmedGroup(): unknown[] {
    return [
      ...state.answers,
      {
        // `confirm_batch:` because the proposal below is HIGH confidence —
        // the id `buildQuestions` asks that group under.
        questionId: "confirm_batch:travis perkins",
        kind: "confirm_batch",
        accepted: true,
        category: "materials",
      },
    ];
  }

  function readyWithWidenedGroup() {
    state.proposals = {
      kind: "ready",
      proposals: [
        asProposal({
          group: {
            merchantKey: "travis perkins",
            exampleDescription: "TRAVIS PERKINS",
            lines: CURRENT_LINES,
            totalPence: 15_000,
          },
          outcome: {
            kind: "proposed",
            category: "materials",
            confidence: "high",
            reason: "Builders merchant.",
          },
        }),
      ],
    };
  }

  it("refuses rather than snapshotting a widened claim", async () => {
    const saved = state.answers;
    readyWithWidenedGroup();
    state.answers = answersWithConfirmedGroup();
    // The confirmation was recorded about the ORIGINAL single line.
    state.answerScopes = new Map([
      ["confirm_batch:travis perkins", scopeDigest(lineKeys(ORIGINAL_LINES))],
    ]);

    const res = await POST(post({ leadId: "lead-1" }));

    // Filtered out, so the group's confirm question is outstanding again and
    // the pre-existing outstanding guard refuses. Nothing is written and no
    // fee is taken; the customer answers the group as it stands now.
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("questions_outstanding");
    expect(saveAuthorisation).not.toHaveBeenCalled();
    state.answers = saved;
  });

  it("still authorises, and claims the group in full, when its scope is unchanged", async () => {
    // The direction guard: a filter that refused everything would pass the
    // test above and break every real authorisation. £150 of spend, £150 in
    // box 20 — the boxes are whole pounds.
    const saved = state.answers;
    readyWithWidenedGroup();
    state.answers = answersWithConfirmedGroup();
    state.answerScopes = new Map([
      ["confirm_batch:travis perkins", scopeDigest(lineKeys(CURRENT_LINES))],
    ]);

    const res = await POST(post({ leadId: "lead-1" }));

    expect(res.status).toBe(201);
    const input = saveAuthorisation.mock.calls[0]?.[0] as {
      result: { boxes: { box20: number } };
    };
    expect(input.result.boxes.box20).toBe(150);
    state.answers = saved;
  });

  it("503s when the scopes cannot be read, rather than applying every answer", async () => {
    // `null` is "we could not read what these answers were about", NOT "they
    // have no scope". Guessing the latter is precisely the widening this
    // mechanism prevents, and this request commits the figure.
    const saved = state.answers;
    readyWithWidenedGroup();
    state.answers = answersWithConfirmedGroup();
    state.answerScopes = null;

    const res = await POST(post({ leadId: "lead-1" }));

    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("answer_scopes_unavailable");
    expect(saveAuthorisation).not.toHaveBeenCalled();
    state.answers = saved;
  });
});
