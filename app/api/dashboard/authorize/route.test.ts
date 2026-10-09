import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asProposal } from "@/lib/expense-categorize/types";
import { lineKeys, scopeDigest } from "@/lib/expense-form/scope";
import { hashAuthorizeCode } from "@/lib/upload/authorize-code";

const consent = vi.hoisted(() => ({ recorded: true }));
const revisionBinding = vi.hoisted(() => ({ enabled: false, succeeds: true }));
const bindPaymentAuthorization = vi.hoisted(() =>
  vi.fn(async () => revisionBinding.succeeds),
);
const saveAuthorizationRecord = vi.hoisted(() =>
  vi.fn(async () => ({ id: "exact-original" })),
);
vi.mock("@/config/return-revisions", () => ({
  get RETURN_REVISIONS_ENABLED() {
    return revisionBinding.enabled;
  },
}));
vi.mock("@/lib/return-revisions/purchase", () => ({
  resolvePaidPurchase: async () => ({ kind: "error", code: "unavailable" }),
}));
vi.mock("@/lib/declarations/store", () => ({
  getDeclarationStore: () => ({
    hasCurrentForLead: async () => consent.recorded,
  }),
}));

const flags = vi.hoisted(() => ({
  customerDashboardEnabled: true,
  taxonomySignedOff: true,
  /**
   * `TOKEN_JOURNEY_STEPPED`, which gates the TOKEN branch and nothing else.
   * Defaults TRUE so every pre-existing token test in this file keeps testing
   * what it was written to test; the gate's own tests turn it off by name.
   */
  tokenJourneyStepped: true,
}));

/**
 * Billing, mocked as a faithful pair rather than stubbed to a constant.
 *
 * `isBillingEligible` closes over `BILLING_ENABLED`, a module-level const
 * resolved at import, so it cannot be flipped per test — hence a stand-in that
 * applies the same rule (billing on AND the cohort is one we price) against
 * hoisted state. `enabled` defaults FALSE, which is the unset-env state every
 * pre-existing test in this file was written under: no cohort is chargeable, so
 * the card guard never fires and nothing here changes meaning.
 */
const billing = vi.hoisted(() => ({
  enabled: false,
  chargeable: ["test-2", "first-20"] as string[],
  cohort: "test-2" as string | null,
}));
vi.mock("@/config/billing", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/billing")>();
  return {
    ...actual,
    isBillingEligible: (cohort: unknown) =>
      billing.enabled &&
      typeof cohort === "string" &&
      billing.chargeable.includes(cohort),
    isFreeFilingCohort: (cohort: string | null) =>
      cohort === "internal" ||
      cohort === "first-20-free" ||
      (!billing.enabled &&
        cohort !== null &&
        billing.chargeable.includes(cohort)),
  };
});
const resolveCohortForLead = vi.hoisted(() =>
  vi.fn(async (_leadId: string): Promise<string | null> => null),
);
vi.mock("@/lib/billing/cohort", () => ({
  resolveCohortForLead: (leadId: string) => resolveCohortForLead(leadId),
}));
vi.mock("@/config/token-journey", () => ({
  get TOKEN_JOURNEY_STEPPED() {
    return flags.tokenJourneyStepped;
  },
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
// FALSE is the production default. Every pre-existing token test in this
// suite authorises without a code, so arming this file-wide would make them
// all fail for the wrong reason; the ONE test that needs the gate armed
// re-imports the route via vi.doMock + vi.resetModules instead.
vi.mock("@/config/authorize-code", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/config/authorize-code")>()),
  AUTHORIZE_CODE_REQUIRED: false,
}));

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
  mandate: null as {
    id: string;
    amountPence: number | null;
    status?: string;
  } | null,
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
  saveResult: true as boolean | "stale_documents",
}));

/**
 * The token surface's own fixtures, deliberately NOT folded into `state` above:
 * the session block's defaults and the token block's must not be able to drift
 * into one another, since the whole point of the branch is that the two proofs
 * resolve a lead by different means.
 */
const tokenState = vi.hoisted(() => ({
  /**
   * What `findLeadForUnexpiredToken` resolves the token to. Null is the store's
   * documented collapse of unknown / expired / revoked into one answer.
   */
  leadFromToken: "lead-from-token" as string | null,
  /**
   * What the lead store holds for that lead. Null means the row could not be
   * read at all (unknown lead, or a failed query) — never "rest of UK".
   */
  taxContext: { taxYear: "2025/26", taxRegion: null } as {
    taxYear: string | null;
    taxRegion: string | null;
  } | null,
}));

const findLeadForUnexpiredToken = vi.fn(
  async (_token: string) => tokenState.leadFromToken,
);
vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    findLeadForUnexpiredToken: (token: string) =>
      findLeadForUnexpiredToken(token),
  }),
}));

const taxContextFor = vi.fn(async (_leadId: string) => tokenState.taxContext);
/** Null (no outstanding code) is the default for every pre-existing test. */
const authorizeCodeFor = vi.fn(
  async (
    _leadId: string,
  ): Promise<{
    hash: string | null;
    expiresAt: string | null;
    attempts: number | null;
  } | null> => null,
);
const countAuthorizeCodeAttempt = vi.fn(
  async (_leadId: string, _from: number) => true,
);
const burnAuthorizeCode = vi.fn(async (_leadId: string) => {});
vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({
    taxContextFor: (id: string) => taxContextFor(id),
    authorizeCodeFor: (id: string) => authorizeCodeFor(id),
    countAuthorizeCodeAttempt: (id: string, from: number) =>
      countAuthorizeCodeAttempt(id, from),
    burnAuthorizeCode: (id: string) => burnAuthorizeCode(id),
  }),
}));

/**
 * How many times the route reached for a session. The token branch must never
 * touch it: requiring one there would reintroduce the email round-trip the
 * whole token surface exists to remove.
 */
const sessionGate = vi.hoisted(() => ({ calls: 0 }));

vi.mock("@/lib/recompute/second-check", () => ({
  runSecondCheck: () => state.secondCheckFlags,
}));

vi.mock("@/lib/auth/customer-session", async () => {
  const { NextResponse } = await import("next/server");
  return {
    requireCustomerApiSession: async () => {
      sessionGate.calls += 1;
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
// Spy rather than a bare stub: this is one of the THREE reads that decide the
// FIGURE (alongside listAnswers/listAnswerScopes below), and must be proven
// to run against the lead resolved from ownership — token or session — never
// a lead id a caller merely named in the body.
const loadCaseProposals = vi.fn(async (_leadId: string) => state.proposals);
vi.mock("@/lib/live-questions/case-proposals", () => ({
  loadCaseProposals: (leadId: string) => loadCaseProposals(leadId),
}));
// Spies rather than bare stubs: WHICH owner these two are scoped to is the
// difference between reading this subbie's vehicles and a stranger's, and a
// token proves the case, never the person.
const listMethodLocks = vi.fn(
  async (_owner: unknown): Promise<unknown[]> => [],
);
const listVehicles = vi.fn(async (_owner: unknown): Promise<unknown[]> => []);
// Spies, like loadCaseProposals above: these two, plus it, are the reads
// that decide the FIGURE a customer authorises. A mutation that passed the
// body's `claimedLeadId` to any of them instead of the lead resolved from
// ownership would previously have been invisible to this file's mocks.
const listAnswers = vi.fn(
  async (_leadId: string): Promise<unknown[]> => state.answers,
);
const listAnswerScopes = vi.fn(
  async (_leadId: string): Promise<ReadonlyMap<string, string | null> | null> =>
    state.answerScopes,
);
vi.mock("@/lib/live-questions/store", () => ({
  getLiveQuestionStore: () => ({
    listAnswers: (leadId: string) => listAnswers(leadId),
    listMethodLocks: (owner: unknown) => listMethodLocks(owner),
    listVehicles: (owner: unknown) => listVehicles(owner),
    // The route reads this to drop any answer a later upload has outgrown
    // BEFORE applyAnswers — it used to skip the read entirely, which is why
    // this mock did not have the method at all.
    listAnswerScopes: (leadId: string) => listAnswerScopes(leadId),
  }),
}));

const saveAuthorization = vi.fn(async (_i: unknown) => state.saveResult);
/** Null = this lead has never authorised, which is every pre-existing test. */
const latestForLead = vi.fn(async (_leadId: string): Promise<unknown> => null);
const authorizationStatus = vi.fn(
  async (_leadId: string): Promise<"present" | "absent" | "unavailable"> =>
    latestForLead(_leadId).then((row) => (row ? "present" : "absent")),
);
const documentRemovalRevision = vi.fn(async (_leadId: string) => 0);
vi.mock("@/lib/recompute/authorization-store", () => ({
  getAuthorizationStore: () => ({
    saveAuthorizationRecord,
    saveAuthorization: (i: unknown) => saveAuthorization(i),
    latestForLead: (id: string) => latestForLead(id),
    authorizationStatus: (id: string) => authorizationStatus(id),
    documentRemovalRevision: (id: string) => documentRemovalRevision(id),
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

const sendAuthorizeReceipt = vi.fn(
  async (_input: { leadId: string; amountPence: number | null }) => {},
);

const latestMandateForLead = vi.fn(
  async (
    _leadId: string,
  ): Promise<{ id: string; amountPence: number | null } | null> =>
    state.mandate,
);
vi.mock("@/lib/billing/store", () => ({
  getPaymentStore: () => ({
    bindPaymentAuthorization,
    get: async (id: string) => ({
      id,
      leadId: id === "confirmed-older" ? "lead-from-token" : "another-lead",
      cohort: "test-2",
      status: "mandate_pending",
      stripeCustomerId: "cus_confirmed",
      stripeSetupIntentId: "seti_confirmed",
      amountPence: 9900,
    }),
    attachPaymentMethod: async () => ({ ok: true }),
    latestMandateForLead: async (id: string) => {
      const mandate = await latestMandateForLead(id);
      return mandate
        ? { status: "mandate_saved", leadId: id, ...mandate }
        : null;
    },
  }),
}));

const preflight = vi.hoisted(() =>
  vi.fn(
    async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
  ),
);
vi.mock("@/app/api/prepared-return/route", () => ({ POST: preflight }));
const digestPolicy = vi.hoisted(() => ({ real: false }));
vi.mock("@/lib/filing/prepared-artifact-digest", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/lib/filing/prepared-artifact-digest")
    >();
  return {
    preparedArtifactDigest: async (
      input: Parameters<typeof actual.preparedArtifactDigest>[0],
    ) =>
      digestPolicy.real
        ? actual.preparedArtifactDigest(input)
        : "figure-digest",
  };
});
const artifactStore = vi.hoisted(() => ({
  markReady: vi.fn(async () => true),
  readyById: vi.fn(
    async (): Promise<{ id: string } | null> => ({ id: "artifact-1" }),
  ),
}));
vi.mock("@/lib/filing/prepared-artifact-store", () => ({
  getPreparedArtifactStore: () => artifactStore,
}));

const profileValid = vi.hoisted(() =>
  vi.fn<
    typeof import("@/lib/pdf-rendering/profile-store").assertPreparedArtifactProfile
  >(async () => true),
);
vi.mock("@/lib/pdf-rendering/profile-store", () => ({
  assertPreparedArtifactProfile: profileValid,
}));
beforeEach(() => profileValid.mockReset().mockResolvedValue(true));

import { POST } from "./route";

function post(body: unknown): Request {
  const payload =
    body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  return new Request("http://localhost/api/dashboard/authorize", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(
      (payload.ownership &&
        ["token", "session"].includes(
          (payload.ownership as { kind?: string }).kind ?? "",
        )) ||
        typeof payload.leadId === "string"
        ? { filingDetails: { personal: { fullName: "Test" } }, ...payload }
        : body,
    ),
  });
}

it.each(["session", "token"])(
  "refuses authorization and payment without recorded consent for %s",
  async (kind) => {
    consent.recorded = false;
    const response = await POST(
      post({
        ownership:
          kind === "session"
            ? { kind, leadId: "lead-1" }
            : { kind, token: "valid-token" },
      }),
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: "declaration_required",
    });
    expect(chargeFilingFee).not.toHaveBeenCalled();
    expect(preflight).not.toHaveBeenCalled();
  },
);

beforeEach(() => {
  revisionBinding.enabled = false;
  revisionBinding.succeeds = true;
  bindPaymentAuthorization.mockClear();
  saveAuthorizationRecord.mockClear();
  digestPolicy.real = false;
  consent.recorded = true;
  preflight.mockReset();
  preflight.mockImplementation(
    async () =>
      new Response(
        JSON.stringify({
          ok: true,
          artifactId: "artifact-1",
          figureDigest: "figure-digest",
        }),
        { status: 200 },
      ),
  );
  artifactStore.markReady.mockClear();
  artifactStore.readyById.mockClear();
  flags.customerDashboardEnabled = true;
  flags.taxonomySignedOff = true;
  flags.tokenJourneyStepped = true;
  billing.enabled = false;
  billing.cohort = "test-2";
  resolveCohortForLead.mockClear();
  resolveCohortForLead.mockImplementation(async () => billing.cohort);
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
  saveAuthorization.mockClear();
  chargeFilingFee.mockClear();
  sendAuthorizeReceipt.mockClear();
  latestMandateForLead.mockClear();
  latestForLead.mockClear();
  latestForLead.mockResolvedValue(null);
  authorizationStatus.mockClear();
  documentRemovalRevision.mockReset();
  documentRemovalRevision.mockResolvedValue(0);
  tokenState.leadFromToken = "lead-from-token";
  tokenState.taxContext = { taxYear: "2025/26", taxRegion: null };
  findLeadForUnexpiredToken.mockClear();
  taxContextFor.mockClear();
  authorizeCodeFor.mockClear();
  authorizeCodeFor.mockResolvedValue(null);
  countAuthorizeCodeAttempt.mockClear();
  burnAuthorizeCode.mockClear();
  listMethodLocks.mockClear();
  listVehicles.mockClear();
  listAnswers.mockClear();
  listAnswerScopes.mockClear();
  loadCaseProposals.mockClear();
  sessionGate.calls = 0;
});

it.each(["token", "session"])(
  "saves server detail rather than posted detail for %s",
  async (kind) => {
    const response = await POST(
      post({
        ownership:
          kind === "token"
            ? { kind, token: "valid-token" }
            : { kind, leadId: "lead-1" },
        calculationBreakdown: { version: 1, rows: [{ label: "Forged" }] },
      }),
    );
    expect(response.status).toBe(201);
    const saved = saveAuthorization.mock
      .calls[0]?.[0] as import("@/lib/recompute/authorization-store").SaveAuthorizationInput;
    expect(
      saved.calculationBreakdown?.rows.find((row) => row.box === "9")?.result,
    ).toBe("£30,000");
    expect(
      saved.calculationBreakdown?.rows.some((row) => row.label === "Forged"),
    ).toBe(false);
  },
);

it("refuses a real fingerprint mismatch caused only by changed explanation", async () => {
  digestPolicy.real = true;
  const { loadCaseFigure } = await import("@/lib/recompute/load-case-figure");
  const { snapshotFromCaseFigure } = await import(
    "@/lib/filing/snapshot-from-case-figure"
  );
  const { preparedArtifactDigest } = await vi.importActual<
    typeof import("@/lib/filing/prepared-artifact-digest")
  >("@/lib/filing/prepared-artifact-digest");
  const snapshot = snapshotFromCaseFigure(
    await loadCaseFigure({ kind: "lead", leadId: "lead-from-token" }),
  );
  if (!snapshot?.calculationBreakdown)
    throw new Error("Missing preflight detail");
  snapshot.calculationBreakdown.rows[0].formula =
    "Changed explanation, same money";
  const differentDigest = await preparedArtifactDigest(snapshot);
  preflight.mockImplementationOnce(
    async () =>
      new Response(
        JSON.stringify({
          ok: true,
          artifactId: "artifact-1",
          figureDigest: differentDigest,
        }),
      ),
  );
  const response = await POST(
    post({ ownership: { kind: "token", token: "valid-token" } }),
  );
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ error: "figure_changed" });
  expect(saveAuthorization).not.toHaveBeenCalled();
  expect(chargeFilingFee).not.toHaveBeenCalled();
});

it("authorizes when the real preflight includes the identical saved explanation", async () => {
  digestPolicy.real = true;
  const { loadCaseFigure } = await import("@/lib/recompute/load-case-figure");
  const { snapshotFromCaseFigure } = await import(
    "@/lib/filing/snapshot-from-case-figure"
  );
  const { preparedArtifactDigest } = await vi.importActual<
    typeof import("@/lib/filing/prepared-artifact-digest")
  >("@/lib/filing/prepared-artifact-digest");
  const snapshot = snapshotFromCaseFigure(
    await loadCaseFigure({ kind: "lead", leadId: "lead-from-token" }),
  );
  if (!snapshot) throw new Error("Missing preflight figure");
  const digest = await preparedArtifactDigest(snapshot);
  preflight.mockImplementationOnce(
    async () =>
      new Response(
        JSON.stringify({
          ok: true,
          artifactId: "artifact-1",
          figureDigest: digest,
        }),
      ),
  );
  const response = await POST(
    post({ ownership: { kind: "token", token: "valid-token" } }),
  );
  expect(response.status).toBe(201);
  const saved = saveAuthorization.mock
    .calls[0]?.[0] as import("@/lib/recompute/authorization-store").SaveAuthorizationInput;
  expect(saved.calculationBreakdown).toEqual(snapshot.calculationBreakdown);
});

it("prepares a PDF without client filing details for a signed-in case before authorisation", async () => {
  const missing = await POST(
    new Request("http://localhost/api/dashboard/authorize", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ownership: { kind: "session", leadId: "lead-1" },
      }),
    }),
  );
  expect(missing.status).toBe(201);
  expect(preflight).toHaveBeenCalled();
  const call = preflight.mock.calls[0] as unknown as [Request];
  const sent = await call[0].json();
  expect(sent).toEqual({ ownership: { kind: "session", leadId: "lead-1" } });
  expect(saveAuthorization).toHaveBeenCalled();
});

describe("POST /api/dashboard/authorize — one authorisation per lead", () => {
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
    // lived only in AuthorizationFlow's client state, so a reload re-offered the
    // authorise button with nothing saying the customer had already paid. A
    // second POST used to mint a second append-only row AND charge again —
    // `chargeFilingFee` reads the stored mandate and would create another
    // PaymentIntent quite happily.
    latestForLead.mockResolvedValue({ leadId: "lead-1" });
    state.mandate = { id: "pay-1", amountPence: 9900 };

    const res = await POST(post({ leadId: "lead-1" }));

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({
      error: "already_authorised",
    });
    // Both halves matter: no second row, and — the expensive one — no second charge.
    expect(saveAuthorization).not.toHaveBeenCalled();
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

  it("fails closed when authorization state cannot be read", async () => {
    authorizationStatus.mockResolvedValueOnce("unavailable");

    const res = await POST(post({ leadId: "lead-1" }));

    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toEqual({
      error: "authorization_unavailable",
    });
    expect(saveAuthorization).not.toHaveBeenCalled();
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });

  it("still authorises a lead that has never authorised", async () => {
    // The guard must not break the first, normal authorisation.
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(201);
    expect(saveAuthorization).toHaveBeenCalled();
  });
});

describe("POST /api/dashboard/authorize — the charge at handover", () => {
  it("binds the exact saved original before charging when revisions are enabled", async () => {
    revisionBinding.enabled = true;
    state.mandate = { id: "pay_exact", amountPence: 9900 };
    const response = await POST(post({ leadId: "lead-1" }));
    expect(response.status).toBe(201);
    expect(bindPaymentAuthorization).toHaveBeenCalledWith(
      "pay_exact",
      "exact-original",
      "lead-1",
    );
    expect(bindPaymentAuthorization.mock.invocationCallOrder[0]).toBeLessThan(
      chargeFilingFee.mock.invocationCallOrder[0],
    );
  });
  it("takes no payment if the original binding cannot be saved", async () => {
    revisionBinding.enabled = true;
    revisionBinding.succeeds = false;
    state.mandate = { id: "pay_exact", amountPence: 9900 };
    const response = await POST(post({ leadId: "lead-1" }));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      error: "purchase_unavailable",
    });
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });
  it("charges nothing when the customer has no saved card", async () => {
    // The common path, and the free cohort's path: no mandate, no charge, and the
    // authorisation still succeeds.
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(201);
    await expect(res.json()).resolves.toMatchObject({ charge: "none" });
    expect(saveAuthorization).toHaveBeenCalled();
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });

  it("rejects a body-selected mandate that does not belong to the verified lead", async () => {
    billing.enabled = true;
    state.mandate = { id: "pay_real", amountPence: 9900 };
    const res = await POST(
      post({ leadId: "lead-1", paymentId: "pay_someone_else" }),
    );
    expect(res.status).toBe(409);
    expect(saveAuthorization).not.toHaveBeenCalled();
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });

  it("records the authorisation even when the card is declined", async () => {
    // The customer authorised — that is a fact, and losing it because a card
    // failed would be the worse outcome. The decline is reported, not thrown.
    state.mandate = { id: "pay_1", amountPence: 9900 };
    chargeFilingFee.mockResolvedValueOnce({
      status: "failed" as const,
      paymentIntentId: "pi_declined",
    });
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(201);
    await expect(res.json()).resolves.toMatchObject({ charge: "failed" });
    expect(saveAuthorization).toHaveBeenCalled();
  });

  it("reports the fee from the PAYMENT ROW, so the receipt names what was charged", async () => {
    // The amount is persisted at mandate time and `chargeFilingFee` charges that
    // stored value. Reporting anything re-derived from config here would let the
    // receipt quote a price the customer never authorised — and the introductory
    // £10 override means config and the row genuinely can differ.
    state.mandate = { id: "pay_1", amountPence: 9900 };
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(201);
    await expect(res.json()).resolves.toMatchObject({
      charge: "succeeded",
      feePence: 9900,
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
    state.mandate = { id: "pay_1", amountPence: 9900 };
    state.saveResult = false;
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(500);
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });

  it("refuses and does not charge when a document changed during recompute", async () => {
    state.mandate = { id: "pay_1", amountPence: 9900 };
    documentRemovalRevision.mockResolvedValue(2);
    state.saveResult = "stale_documents";
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({
      error: "documents_changed",
    });
    expect(saveAuthorization).toHaveBeenCalledWith(
      expect.objectContaining({ documentRemovalRevision: 2 }),
    );
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });
});

describe("POST /api/dashboard/authorize", () => {
  it("404s while the dashboard is dark, before reading the session", async () => {
    flags.customerDashboardEnabled = false;
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(404);
    expect(saveAuthorization).not.toHaveBeenCalled();
  });

  it("rejects a lead the session does not own, and writes nothing", async () => {
    const res = await POST(post({ leadId: "someone-elses-lead" }));
    expect(res.status).toBe(404);
    expect(saveAuthorization).not.toHaveBeenCalled();
  });

  it("STORES THE FIGURE IT COMPUTED, never one from the request body", async () => {
    // The property this route exists to hold. A client-supplied box 20 would
    // let anyone authorise any number against their own case, and it would
    // render perfectly on every later screen because nothing re-derives it.
    const res = await POST(
      post({ leadId: "lead-1", box20: 999_999, turnoverPence: 1 }),
    );
    expect(res.status).toBe(201);
    const saved = saveAuthorization.mock.calls[0]?.[0] as {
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
    expect(saveAuthorization).not.toHaveBeenCalled();
  });

  it("returns 409 without saving or charging when an added van cost no longer fits the vehicle answers", async () => {
    state.answers = [
      ...DEFAULT_ANSWERS,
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
            workPence: 12_000,
          },
        ],
      },
    ];
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("manual_van_cost_needs_correction");
    expect(saveAuthorization).not.toHaveBeenCalled();
    expect(chargeFilingFee).not.toHaveBeenCalled();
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
    expect(saveAuthorization).not.toHaveBeenCalled();
  });

  it("still authorises a subbie who never uploaded statements", async () => {
    // Labour-only: no statements, no bank-derived expenses, and nothing wrong
    // with that. Blocking here would strand them with no route forward.
    state.proposals = { kind: "none" };
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(201);
    expect(saveAuthorization).toHaveBeenCalled();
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
    expect(saveAuthorization).not.toHaveBeenCalled();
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
    expect(saveAuthorization).not.toHaveBeenCalled();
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
    expect(saveAuthorization).toHaveBeenCalledTimes(1);
  });

  it("RECORDS what was acknowledged, because a confirmation nobody stored is not evidence", async () => {
    state.secondCheckFlags = [
      { code: "expense_ratio_high", message: "m", merchantKey: null },
      {
        code: "single_claim_large",
        message: "Check the work cost you added.",
        merchantKey: null,
      },
    ];
    await POST(
      post({
        leadId: "lead-1",
        acknowledgedFlagCodes: ["single_claim_large", "expense_ratio_high"],
      }),
    );
    const input = saveAuthorization.mock.calls[0]?.[0] as {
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
    expect(saveAuthorization).not.toHaveBeenCalled();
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
    expect(saveAuthorization).not.toHaveBeenCalled();
  });

  it("ignores a non-array acknowledgement rather than trusting it", async () => {
    state.secondCheckFlags = [
      { code: "expense_ratio_high", message: "m", merchantKey: null },
    ];
    for (const bogus of [true, "expense_ratio_high", 1, {}, null]) {
      saveAuthorization.mockClear();
      const res = await POST(
        post({ leadId: "lead-1", acknowledgedFlagCodes: bogus }),
      );
      expect(res.status, JSON.stringify(bogus)).toBe(409);
      expect(saveAuthorization).not.toHaveBeenCalled();
    }
  });

  it("records an EMPTY acknowledgement list when nothing fired", async () => {
    // The ordinary path. The column distinguishes "no check fired" from "a warning
    // was accepted", so an unflagged authorisation must not claim the latter.
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(201);
    const input = saveAuthorization.mock.calls[0]?.[0] as {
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
 * ⚠️ THE SNAPSHOT IS WHY THIS MATTERS. `return_authorizations` records the
 * figures at the moment of authorisation, so an answer a later upload has
 * outgrown does not merely mis-render a screen here — it commits a wider claim
 * than the customer ever saw, out of figures that are every one of them real.
 *
 * This route read `listAnswers` and never `listAnswerScopes`: the scope filter
 * lived inside `buildExpenseForm`, which this route does not call at all. The
 * mock in this file did not even have the method, which is how the gap stayed
 * invisible.
 */
describe("POST /api/dashboard/authorize — answers a later upload has outgrown", () => {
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
    expect(saveAuthorization).not.toHaveBeenCalled();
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
    const input = saveAuthorization.mock.calls[0]?.[0] as {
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
    expect(saveAuthorization).not.toHaveBeenCalled();
    state.answers = saved;
  });
});

/**
 * ⛔ THE HIGHEST-CONSEQUENCE BRANCH IN THE PRODUCT. A subbie who never signs in
 * authorises their figure from the upload link, and the same request snapshots
 * `return_authorizations` and takes the filing fee. Getting the lead wrong here
 * files one person's return and charges another's card, and both rows would
 * reconcile perfectly against everything else.
 *
 * Every test below is written against the plausible WRONG implementation, not
 * just the right one — see the file-level note in CLAUDE.md about tests whose
 * name carries the requirement and whose body does not.
 */
describe("POST /api/dashboard/authorize — token ownership", () => {
  const TOKEN = { kind: "token", token: "tok_live" } as const;

  it("refuses failed PDF preparation before authorization or charge", async () => {
    preflight.mockImplementationOnce(
      async () =>
        new Response(
          JSON.stringify({ error: "This answer needs another HMRC page." }),
          { status: 400 },
        ),
    );
    const response = await POST(post({ ownership: TOKEN }));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe("pdf_unavailable");
    expect(saveAuthorization).not.toHaveBeenCalled();
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });

  it("refuses a prepared PDF for stale figures before authorization or charge", async () => {
    preflight.mockImplementationOnce(
      async () =>
        new Response(
          JSON.stringify({
            ok: true,
            artifactId: "artifact-1",
            figureDigest: "stale-figure",
          }),
          { status: 200 },
        ),
    );
    const response = await POST(post({ ownership: TOKEN }));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe("figure_changed");
    expect(saveAuthorization).not.toHaveBeenCalled();
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });

  it("refuses to charge when the prepared PDF cannot be retrieved", async () => {
    artifactStore.readyById.mockResolvedValueOnce(null);
    const response = await POST(post({ ownership: TOKEN }));
    expect(response.status).toBe(503);
    expect((await response.json()).error).toBe("pdf_unavailable");
    expect(saveAuthorization).not.toHaveBeenCalled();
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });

  // The two "armed" tests below re-import the route under a `vi.doMock`
  // override of `AUTHORIZE_CODE_REQUIRED`. Cleaning up in `afterEach` rather
  // than at the tail of each test body means the unmock still runs if an
  // assertion above it throws — leaving the mock live would silently arm the
  // gate for every later test in this file, not just the ones that meant to.
  afterEach(() => {
    vi.doUnmock("@/config/authorize-code");
    vi.resetModules();
  });

  it("resolves the lead from the TOKEN, never from a lead id in the body", async () => {
    // The attack in one line: a caller who holds their own link naming somebody
    // else's case alongside it. `parseCaseOwnership` carries no lead id on the
    // token member and the route must not reach past it into the body.
    const res = await POST(
      post({ ownership: TOKEN, leadId: "lead-belonging-to-someone-else" }),
    );

    expect(res.status).toBe(201);
    expect(findLeadForUnexpiredToken).toHaveBeenCalledWith("tok_live");
    expect(taxContextFor).toHaveBeenCalledWith("lead-from-token");
    const saved = saveAuthorization.mock.calls[0]?.[0] as { leadId: string };
    // The snapshot is written against the token's lead...
    expect(saved.leadId).toBe("lead-from-token");
    // ...and so are the two reads that decide the money: the already-authorised
    // guard and the mandate the charge is taken against.
    expect(latestForLead).toHaveBeenCalledWith("lead-from-token");
    expect(latestMandateForLead).toHaveBeenCalledWith("lead-from-token");
  });

  it("reads the FIGURE-deciding data (answers, proposals, scopes) for the token's lead, never a rival leadId in the body", async () => {
    // The three reads that decide the FIGURE itself, as distinct from the
    // reads above that decide the CHARGE. A rival id in the body makes the
    // assertion meaningful: without one, a mutation reading `claimedLeadId`
    // instead of the token's resolved lead would still satisfy an assertion
    // against "lead-from-token", since nothing in the fixture disagrees.
    const res = await POST(
      post({ ownership: TOKEN, leadId: "lead-belonging-to-someone-else" }),
    );

    expect(res.status).toBe(201);
    expect(listAnswers).toHaveBeenCalledWith("lead-from-token");
    expect(loadCaseProposals).toHaveBeenCalledWith("lead-from-token");
    expect(listAnswerScopes).toHaveBeenCalledWith("lead-from-token");
    // And never once against the rival id from the body.
    expect(listAnswers).not.toHaveBeenCalledWith(
      "lead-belonging-to-someone-else",
    );
    expect(loadCaseProposals).not.toHaveBeenCalledWith(
      "lead-belonging-to-someone-else",
    );
    expect(listAnswerScopes).not.toHaveBeenCalledWith(
      "lead-belonging-to-someone-else",
    );
  });

  it("attributes the authorisation to NOBODY: profile_id is null", async () => {
    // NULL means "authorised by the holder of the upload token for this lead".
    // A token proves the CASE, never the PERSON, so naming a profile here would
    // put a real person's id against an assertion they never made — and
    // `return_authorizations` is append-only, so it could not be corrected.
    const res = await POST(post({ ownership: TOKEN }));

    expect(res.status).toBe(201);
    const saved = saveAuthorization.mock.calls[0]?.[0] as {
      profileId: unknown;
    };
    // Strictly null, not merely falsy: `undefined` would be a column the store
    // never writes rather than one it writes as NULL.
    expect(saved.profileId).toBeNull();
  });

  it("needs no session at all, and authorises while signed out", async () => {
    // Requiring one would reintroduce the email round-trip the token surface
    // exists to remove.
    state.profile = null;

    const res = await POST(post({ ownership: TOKEN }));

    expect(res.status).toBe(201);
    expect(sessionGate.calls).toBe(0);
  });

  it("gives an unknown token, an expired one and an unreadable lead the SAME 404", async () => {
    // Non-enumeration. `findLeadForUnexpiredToken` already collapses unknown,
    // expired and revoked into one null; the third probe is the case that could
    // otherwise leak, since reaching the lead store at all proves the token was
    // real. Nothing in the response may tell the three apart.
    const statuses: number[] = [];
    const bodies: unknown[] = [];

    for (const token of ["tok_never_existed", "tok_expired_yesterday"]) {
      tokenState.leadFromToken = null;
      const res = await POST(post({ ownership: { kind: "token", token } }));
      statuses.push(res.status);
      bodies.push(await res.json());
    }

    // A live token whose lead we cannot read a tax context for.
    tokenState.leadFromToken = "lead-from-token";
    tokenState.taxContext = null;
    const res = await POST(post({ ownership: TOKEN }));
    statuses.push(res.status);
    bodies.push(await res.json());

    expect(statuses).toEqual([404, 404, 404]);
    // Deep equality, so an extra field on any one of them fails: a `reason` or a
    // `leadId` added later to "help the client" would be the leak.
    expect(bodies).toEqual([
      { error: "not_found" },
      { error: "not_found" },
      { error: "not_found" },
    ]);
    expect(saveAuthorization).not.toHaveBeenCalled();
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });

  it("gives an unknown token, an expired one and a lead with no tax year the SAME 404 body", async () => {
    // ⚠️ A missing tax year on the token branch must NOT fall through to the
    // session branch's `lead_missing_tax_year` 400: that split would be an
    // oracle for "that token was real" — reachable today only because
    // `leads.tax_year` is NOT NULL, a constraint in a different file this
    // route should not depend on. Asserted with toEqual on the parsed body,
    // not a status-code check alone, so an extra field on any one of them
    // (a `reason`, a `leadId`) would fail this test even if the status matched.
    const statuses: number[] = [];
    const bodies: unknown[] = [];

    for (const token of ["tok_never_existed", "tok_expired_yesterday"]) {
      tokenState.leadFromToken = null;
      const res = await POST(post({ ownership: { kind: "token", token } }));
      statuses.push(res.status);
      bodies.push(await res.json());
    }

    // A live token whose lead resolves, but carries no tax year.
    tokenState.leadFromToken = "lead-from-token";
    tokenState.taxContext = { taxYear: null, taxRegion: null };
    const res = await POST(post({ ownership: TOKEN }));
    statuses.push(res.status);
    bodies.push(await res.json());

    expect(statuses).toEqual([404, 404, 404]);
    expect(bodies).toEqual([
      { error: "not_found" },
      { error: "not_found" },
      { error: "not_found" },
    ]);
    expect(saveAuthorization).not.toHaveBeenCalled();
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });

  it("authorises with the dashboard DARK: the token branch rides the taxonomy flag alone", async () => {
    // ⛔ The standing rule the token questions page already follows. Riding
    // CUSTOMER_DASHBOARD_ENABLED would take the campaign's own journey dark
    // whenever the dashboard went dark, which is a different product decision
    // wearing the same flag.
    flags.customerDashboardEnabled = false;
    flags.taxonomySignedOff = true;

    const res = await POST(post({ ownership: TOKEN }));

    expect(res.status).toBe(201);
    expect(saveAuthorization).toHaveBeenCalledTimes(1);
  });

  it("404s the token branch while the taxonomy is unsigned", async () => {
    // The other direction of "rides the taxonomy flag alone" — without it the
    // test above is satisfied by a route with no gate on this branch at all.
    flags.taxonomySignedOff = false;

    const res = await POST(post({ ownership: TOKEN }));

    expect(res.status).toBe(404);
    expect(findLeadForUnexpiredToken).not.toHaveBeenCalled();
    expect(saveAuthorization).not.toHaveBeenCalled();
  });

  it("refuses a token authorisation while any question is still outstanding", async () => {
    // Everything after the ownership switch is shared, and this is the guard
    // that proves it: a provisional total is a silent under-claim whichever
    // proof the caller offered.
    state.answers = [
      {
        questionId: "turnover_declared",
        kind: "turnover_declared",
        turnoverPence: 3_000_000,
        cisDeductedPence: 600_000,
      },
    ];

    const res = await POST(post({ ownership: TOKEN }));

    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("questions_outstanding");
    expect(saveAuthorization).not.toHaveBeenCalled();
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });

  it("refuses a second token authorisation and takes NO second fee", async () => {
    // The double-charge path, reachable from the link as well as the dashboard:
    // the token stays live for 90 days and nothing on the page remembers that
    // the customer already pressed the button.
    latestForLead.mockResolvedValue({ leadId: "lead-from-token" });
    state.mandate = { id: "pay-1", amountPence: 9900 };

    const res = await POST(post({ ownership: TOKEN }));

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({
      error: "already_authorised",
    });
    expect(saveAuthorization).not.toHaveBeenCalled();
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });

  it("refuses a region we hold no signed-off bands for, on the token branch too", async () => {
    // The region has to travel with the lead, not be defaulted: a route that
    // dropped it would hand a Scottish subbie rest-of-UK bands and a figure
    // reconciling against every other box on the form, while the calculator
    // refuses to estimate for them at all.
    tokenState.taxContext = { taxYear: "2025/26", taxRegion: "scotland" };

    const res = await POST(post({ ownership: TOKEN }));

    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("unsupported_tax_region");
    expect(saveAuthorization).not.toHaveBeenCalled();
  });

  it("reads per-person artefacts as the LEAD's, never a profile's", async () => {
    // A token proves the case, so vehicles and method locks are lead-scoped
    // until a verified session adopts them. Scoping them to a profile here
    // would need a profile id nobody proved.
    await POST(post({ ownership: TOKEN }));

    expect(listMethodLocks).toHaveBeenCalledWith({
      kind: "lead",
      leadId: "lead-from-token",
    });
    expect(listVehicles).toHaveBeenCalledWith({
      kind: "lead",
      leadId: "lead-from-token",
    });
  });

  it("still reads them as the PROFILE's on the session branch", async () => {
    // The direction guard: an implementation that made every caller lead-scoped
    // would pass the test above and strand every signed-in customer's promoted
    // vehicles.
    await POST(post({ ownership: { kind: "session", leadId: "lead-1" } }));

    expect(listMethodLocks).toHaveBeenCalledWith({
      kind: "profile",
      profileId: "profile-1",
    });
    expect(listVehicles).toHaveBeenCalledWith({
      kind: "profile",
      profileId: "profile-1",
    });
  });

  it("reads an explicit session ownership exactly like the legacy leadId body", async () => {
    // The new shape has to cover the old one, or the dashboard has to be
    // migrated in the same breath.
    const res = await POST(
      post({ ownership: { kind: "session", leadId: "lead-1" } }),
    );

    expect(res.status).toBe(201);
    const saved = saveAuthorization.mock.calls[0]?.[0] as {
      leadId: string;
      profileId: unknown;
    };
    expect(saved.leadId).toBe("lead-1");
    expect(saved.profileId).toBe("profile-1");
  });

  it("400s a body offering no proof at all", async () => {
    const res = await POST(post({ acknowledgedFlagCodes: [] }));

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: "bad_request" });
    expect(saveAuthorization).not.toHaveBeenCalled();
  });

  it("refuses a token authorise with no code when the gate is armed", async () => {
    // The ONE test that arms the gate, and it re-imports the route so the
    // module-scope const is re-evaluated. Everything else in this suite runs
    // with the production-default false mock above, so no pre-existing test
    // changes behaviour.
    vi.resetModules();
    vi.doMock("@/config/authorize-code", async (importOriginal) => ({
      ...(await importOriginal<typeof import("@/config/authorize-code")>()),
      AUTHORIZE_CODE_REQUIRED: true,
    }));
    const { POST: armed } = await import("./route");

    const res = await armed(post({ ownership: { kind: "token", token: "t" } }));

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({
      error: "code_required",
    });
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });

  it("refuses a wrong code and names the attempts left", async () => {
    authorizeCodeFor.mockResolvedValue({
      hash: await hashAuthorizeCode("lead-from-token", "111111"),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      attempts: 1,
    });

    const res = await POST(post({ ownership: TOKEN, code: "222222" }));

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({
      error: "code_invalid",
      attemptsRemaining: 3,
    });
    expect(chargeFilingFee).not.toHaveBeenCalled();
    // This asserts the VALUE the increment is called with (the PRE-guess
    // count, 1) — the number that must be compared to bound a concurrent
    // guesser. It does NOT prove the increment fires BEFORE the hash
    // comparison; that ordering is what "refuses a guess that loses the
    // concurrent attempt slot" below proves, using a CORRECT code that must
    // never reach the comparison at all.
    expect(countAuthorizeCodeAttempt).toHaveBeenCalledWith(
      "lead-from-token",
      1,
    );
  });

  it("does not count an attempt against an already-expired code", async () => {
    // A none/expired/burned code was never guessable, so refusing on it must
    // not cost the customer a try. `codeUsability` is checked BEFORE the CAS
    // increment for exactly this: proving it means proving the increment
    // never fires here, not just that the response is a 409.
    authorizeCodeFor.mockResolvedValue({
      hash: await hashAuthorizeCode("lead-from-token", "111111"),
      expiresAt: new Date(Date.now() - 1_000).toISOString(),
      attempts: 0,
    });

    const res = await POST(post({ ownership: TOKEN, code: "111111" }));

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({ error: "code_expired" });
    expect(countAuthorizeCodeAttempt).not.toHaveBeenCalled();
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });

  it("refuses a code already at the attempt limit before this guess, without charging", async () => {
    // Attempts already AT the cap (5), hash still present, expiry still in
    // the future: nothing here is missing or expired, only the attempt count
    // disqualifies it. This is the exact boundary the pre-CAS `codeUsability`
    // check exists to catch BEFORE any attempt is counted or hash compared —
    // a regression here would let an already-burned code authorise a charge.
    authorizeCodeFor.mockResolvedValue({
      hash: await hashAuthorizeCode("lead-from-token", "111111"),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      attempts: 5,
    });

    const res = await POST(post({ ownership: TOKEN, code: "111111" }));

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({ error: "code_expired" });
    expect(countAuthorizeCodeAttempt).not.toHaveBeenCalled();
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });

  it("refuses a guess that loses the concurrent attempt slot, without comparing the hash", async () => {
    // Two requests race on the same stored `attempts`. The one that loses the
    // optimistic-concurrency increment must never reach a hash comparison at
    // all — a stale `attemptsRemaining` computed from a count that has
    // already moved past it would be a lie, so the route reports 0 instead of
    // trusting `stored.attempts`.
    authorizeCodeFor.mockResolvedValue({
      hash: await hashAuthorizeCode("lead-from-token", "111111"),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      attempts: 2,
    });
    countAuthorizeCodeAttempt.mockResolvedValueOnce(false);

    const res = await POST(post({ ownership: TOKEN, code: "222222" }));

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({
      error: "code_invalid",
      attemptsRemaining: 0,
    });
    expect(burnAuthorizeCode).not.toHaveBeenCalled();
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });

  it("refuses a guess that loses the concurrent attempt slot even when the code is CORRECT", async () => {
    // Sharper than the wrong-code version above: presenting the code that
    // actually matches the stored hash and still losing the CAS race must
    // still refuse. A wrong-code CAS-loss test alone cannot distinguish "CAS
    // is checked before the hash" from "CAS is checked after, but this guess
    // would have failed anyway" — only a CORRECT guess losing the race proves
    // the short-circuit happens before any comparison, since a hash
    // comparison reached here would otherwise authorise the request.
    authorizeCodeFor.mockResolvedValue({
      hash: await hashAuthorizeCode("lead-from-token", "111111"),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      attempts: 2,
    });
    countAuthorizeCodeAttempt.mockResolvedValueOnce(false);

    const res = await POST(post({ ownership: TOKEN, code: "111111" }));

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({
      error: "code_invalid",
      attemptsRemaining: 0,
    });
    expect(burnAuthorizeCode).not.toHaveBeenCalled();
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });

  it("refuses a code check the store cannot read, without charging", async () => {
    // `authorizeCodeFor` resolving null is a read failure, not "no code
    // outstanding" (that reads as an empty object elsewhere) — waving an
    // authorise through because the credential could not be read is the one
    // direction that must never happen.
    authorizeCodeFor.mockResolvedValue(null);

    const res = await POST(post({ ownership: TOKEN, code: "111111" }));

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({ error: "code_expired" });
    expect(countAuthorizeCodeAttempt).not.toHaveBeenCalled();
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });

  it("burns the code on the last allowed attempt", async () => {
    authorizeCodeFor.mockResolvedValue({
      hash: await hashAuthorizeCode("lead-from-token", "111111"),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      attempts: 4,
    });

    await POST(post({ ownership: TOKEN, code: "222222" }));

    expect(burnAuthorizeCode).toHaveBeenCalledWith("lead-from-token");
  });

  it("lets a correct code through to the existing flow", async () => {
    authorizeCodeFor.mockResolvedValue({
      hash: await hashAuthorizeCode("lead-from-token", "111111"),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      attempts: 0,
    });

    const res = await POST(post({ ownership: TOKEN, code: "111111" }));

    expect(res.status).toBe(201);
  });

  it("leaves the SESSION branch untouched by the code gate", async () => {
    // Arm the gate here too: with AUTHORIZE_CODE_REQUIRED false (this
    // suite's default) a session request with no code would pass whether
    // or not the gate leaked onto this branch, so that alone proves
    // nothing. Arming it means the ONLY thing standing between this
    // request and a 409 is the gate living inside `case "token":` and
    // nowhere else — a gate moved below the switch would 409 this too.
    vi.resetModules();
    vi.doMock("@/config/authorize-code", async (importOriginal) => ({
      ...(await importOriginal<typeof import("@/config/authorize-code")>()),
      AUTHORIZE_CODE_REQUIRED: true,
    }));
    const { POST: armed } = await import("./route");

    const res = await armed(
      post({ ownership: { kind: "session", leadId: "lead-1" } }),
    );

    expect(res.status).toBe(201);
    expect(authorizeCodeFor).not.toHaveBeenCalled();
  });
});

/**
 * ⛔ THE TOKEN BRANCH IS GATED ON THE JOURNEY FLAG (16 Sep 2026).
 *
 * The only screen that offers a token holder this route is
 * `/upload/<token>/return`, which 404s unless `TOKEN_JOURNEY_STEPPED` is on —
 * and that flag is deliberately absent from production's `wrangler.jsonc`.
 * Without the gate the page was dark there while the route stayed live, so a
 * holder of ANY production upload link could authorise a return and be charged
 * for it, with no page and no sign-in.
 */
describe("POST /api/dashboard/authorize — the stepped-journey gate", () => {
  const TOKEN = { kind: "token", token: "tok_live" } as const;

  it("refuses a token EXACTLY as it refuses an unknown one, and before reading it", async () => {
    // ⛔ NON-ENUMERATION IS THE REQUIREMENT, so the two answers are compared
    // rather than just checked for 404: a distinguishable refusal ("flag off")
    // would tell a prober which tokens are real.
    //
    // ⚠️ The flag-off probe uses a token that RESOLVES (the default fixture), so
    // removing the gate makes this 201 rather than 404. A bogus token here would
    // 404 either way and the test would pass against no gate at all.
    flags.tokenJourneyStepped = false;
    const gated = await POST(post({ ownership: TOKEN }));
    const gatedBody = await gated.json();

    flags.tokenJourneyStepped = true;
    tokenState.leadFromToken = null;
    const unknown = await POST(
      post({ ownership: { kind: "token", token: "tok_never_existed" } }),
    );
    const unknownBody = await unknown.json();

    expect(gated.status).toBe(unknown.status);
    expect(gated.status).toBe(404);
    // Deep equality, so a `reason` field added later to "help the client" fails.
    expect(gatedBody).toEqual(unknownBody);
    expect(gatedBody).toEqual({ error: "not_found" });
  });

  it("never reads the token, saves an authorisation or charges while the flag is off", async () => {
    flags.tokenJourneyStepped = false;

    const res = await POST(post({ ownership: TOKEN }));

    expect(res.status).toBe(404);
    expect(findLeadForUnexpiredToken).not.toHaveBeenCalled();
    expect(saveAuthorization).not.toHaveBeenCalled();
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });

  it("⛔ leaves the SESSION branch working with the flag off, so the live dashboard cannot go dark", async () => {
    // The whole reason the gate is inside the token branch rather than at the
    // top of the route. Production has this flag unset and a live dashboard.
    flags.tokenJourneyStepped = false;

    const legacy = await POST(post({ leadId: "lead-1" }));
    expect(legacy.status).toBe(201);

    saveAuthorization.mockClear();
    latestForLead.mockResolvedValue(null);
    const explicit = await POST(
      post({ ownership: { kind: "session", leadId: "lead-1" } }),
    );
    expect(explicit.status).toBe(201);
    expect(saveAuthorization).toHaveBeenCalledTimes(1);
  });
});

/**
 * ⛔ A CHARGEABLE CASE MUST HOLD A MANDATE BEFORE IT CAN AUTHORISE (16 Sep 2026).
 *
 * The card step existed only as a client branch in `AuthorizationFlow`, so a
 * caller who skipped the form and POSTed here got an authorisation with
 * `charge: "none"` — and then the clean, unstamped pack from
 * `/api/prepared-return`, for free.
 */
describe("POST /api/dashboard/authorize — the saved-card requirement", () => {
  const TOKEN = { kind: "token", token: "tok_live" } as const;

  it("409s a chargeable cohort with no mandate, and writes and charges NOTHING", async () => {
    billing.enabled = true;
    billing.cohort = "test-2";
    state.mandate = null;

    const res = await POST(post({ ownership: TOKEN }));

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({ error: "card_required" });
    // ⛔ The refusal is worthless if the row was already written: this is the
    // assertion that would survive a guard placed after `saveAuthorization`.
    expect(saveAuthorization).not.toHaveBeenCalled();
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });

  it("409s on the SESSION branch too, because the hole is not token-specific", async () => {
    billing.enabled = true;
    billing.cohort = "test-2";
    state.mandate = null;

    const res = await POST(post({ leadId: "lead-1" }));

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({ error: "card_required" });
    expect(saveAuthorization).not.toHaveBeenCalled();
  });

  it("⚠️ still authorises a NON-CHARGEABLE cohort holding no card", async () => {
    // The case the guard must NOT catch, and the reason it mirrors the page's
    // `isBillingEligible(cohort) && mandate === null` rather than a bare "no
    // mandate". `first-20-free` and `internal` are unpriced, so those customers
    // are never asked for a card and must not be blocked by one.
    billing.enabled = true;
    billing.cohort = "first-20-free";
    state.mandate = null;

    const res = await POST(post({ leadId: "lead-1" }));

    expect(res.status).toBe(201);
    expect(saveAuthorization).toHaveBeenCalledTimes(1);
    // No mandate means no charge, exactly as before.
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });

  it("stops when the price cannot be determined, before writing an authorization", async () => {
    // `resolveCohortForLead` fails closed to null on a read outage. That must
    // not become a wall in front of an authorisation.
    billing.enabled = true;
    billing.cohort = null;
    state.mandate = null;

    const res = await POST(post({ leadId: "lead-1" }));

    expect(res.status).toBe(409);
    expect(saveAuthorization).not.toHaveBeenCalled();
  });

  it("refuses an unrecognised cohort before authorization or payment", async () => {
    billing.enabled = true;
    billing.cohort = "unknown";
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(409);
    expect(saveAuthorization).not.toHaveBeenCalled();
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });

  it("authorises and charges a chargeable cohort that DOES hold a mandate", async () => {
    // The other direction: the guard must be about the missing card, not about
    // being chargeable.
    billing.enabled = true;
    billing.cohort = "test-2";
    state.mandate = { id: "pay-1", amountPence: 9900 };

    const res = await POST(post({ ownership: TOKEN }));

    expect(res.status).toBe(201);
    expect(saveAuthorization).toHaveBeenCalledTimes(1);
    expect(chargeFilingFee).toHaveBeenCalledWith({ paymentId: "pay-1" });
  });

  it("reads the mandate ONCE, so the guard and the charge cannot disagree", async () => {
    // Two reads would let the row that admitted this request and the row that
    // is actually billed be different rows for the same person in the same
    // request.
    billing.enabled = true;
    billing.cohort = "test-2";
    state.mandate = { id: "pay-1", amountPence: 9900 };

    await POST(post({ leadId: "lead-1" }));

    expect(latestMandateForLead).toHaveBeenCalledTimes(1);
  });

  it("prices the lead the SERVER resolved, never one named in the body", async () => {
    billing.enabled = true;
    billing.cohort = "test-2";
    state.mandate = { id: "pay-1", amountPence: 9900 };

    await POST(
      post({ ownership: TOKEN, leadId: "lead-belonging-to-someone-else" }),
    );

    expect(resolveCohortForLead).toHaveBeenCalledWith("lead-from-token");
    expect(resolveCohortForLead).not.toHaveBeenCalledWith(
      "lead-belonging-to-someone-else",
    );
  });

  it("does NOT price a case whose questions are still outstanding", async () => {
    // `resolveCohortForLead` WRITES a cohort on first call, so reaching it
    // before the figure gate would price a subbie whose figure is not finished
    // — the invariant `/upload/[token]/return` states on its own `ready` branch.
    billing.enabled = true;
    state.answers = [];

    const res = await POST(post({ ownership: TOKEN }));

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({
      error: "questions_outstanding",
    });
    expect(resolveCohortForLead).not.toHaveBeenCalled();
  });
});

it("requires a new £99 mandate before a discounted unpaid purchase can charge", async () => {
  billing.enabled = true;
  state.mandate = { id: "old-price", amountPence: 1000 };
  const response = await POST(post({ leadId: "lead-1" }));
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ error: "new_card_required" });
  expect(chargeFilingFee).not.toHaveBeenCalled();
  expect(saveAuthorization).not.toHaveBeenCalled();
});

it("can authorize the confirmed setup even when an unused setup was inserted later", async () => {
  billing.enabled = true;
  state.mandate = {
    id: "unused-newer",
    amountPence: 9900,
    status: "mandate_pending",
  };
  const response = await POST(
    post({
      ownership: { kind: "token", token: "tok_live" },
      paymentId: "confirmed-older",
    }),
  );
  expect(response.status).toBe(201);
  expect(chargeFilingFee).toHaveBeenCalledWith({
    paymentId: "confirmed-older",
  });
});

vi.mock("@/lib/stripe/server", () => ({
  getStripe: () => ({
    setupIntents: {
      retrieve: async () => ({
        status: "succeeded",
        customer: "cus_confirmed",
        payment_method: "pm_confirmed",
        metadata: { leadId: "lead-from-token" },
      }),
    },
  }),
}));

it("refuses a setup record belonging to another lead before authorization or charging", async () => {
  billing.enabled = true;
  const response = await POST(
    post({
      ownership: { kind: "token", token: "tok_live" },
      paymentId: "someone-elses-payment",
    }),
  );
  expect(response.status).toBe(409);
  expect(saveAuthorization).not.toHaveBeenCalled();
  expect(chargeFilingFee).not.toHaveBeenCalled();
});

it.each(["session", "token"])(
  "profile_persistence_failure_blocks_authorization for %s",
  async (kind) => {
    profileValid.mockResolvedValue(false);
    const response = await POST(
      post({
        ownership:
          kind === "token"
            ? { kind, token: "valid-token" }
            : { kind, leadId: "lead-1" },
      }),
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: "pdf_unavailable" });
    expect(saveAuthorization).not.toHaveBeenCalled();
    expect(chargeFilingFee).not.toHaveBeenCalled();
    expect(artifactStore.markReady).not.toHaveBeenCalled();
  },
);
it.each(["session", "token"] as const)(
  "flag_toggle_keeps_preflight_binding for %s",
  async (kind) => {
    const actual = await vi.importActual<
      typeof import("@/lib/pdf-rendering/profile-store")
    >("@/lib/pdf-rendering/profile-store");
    profileValid.mockImplementation(actual.assertPreparedArtifactProfile);
    const { newPreparationProfile } = await import("@/config/pdf-rendering");
    const artifactId = crypto.randomUUID();
    const leadId = kind === "session" ? "lead-1" : "lead-from-token";
    const lookup = vi.spyOn(actual.memoryRenderingProfiles, "lookup");
    vi.stubEnv("GOTENBERG_PDF_PAGES_ENABLED", "true");
    expect(newPreparationProfile()).toBe("gotenberg-v1");
    preflight.mockImplementationOnce(async () => {
      actual.memoryRenderingProfiles.record({
        artifactId,
        leadId,
        figureDigest: "figure-digest",
        profile: newPreparationProfile(),
      });
      // Roll back new preparations after staging but before the payment boundary.
      vi.stubEnv("GOTENBERG_PDF_PAGES_ENABLED", "false");
      return new Response(
        JSON.stringify({
          ok: true,
          artifactId,
          figureDigest: "figure-digest",
        }),
      );
    });
    artifactStore.readyById.mockResolvedValueOnce({ id: artifactId });
    try {
      const response = await POST(
        post({
          ownership:
            kind === "session"
              ? { kind, leadId }
              : { kind, token: "valid-token" },
        }),
      );
      expect(response.status).toBe(201);
      expect(newPreparationProfile()).toBe("legacy-v1");
      expect(lookup).toHaveBeenCalledWith(artifactId, leadId, "figure-digest");
      expect(await lookup.mock.results[0].value).toMatchObject({
        kind: "bound",
        binding: { artifactId, profile: "gotenberg-v1" },
      });
      expect(artifactStore.markReady).toHaveBeenCalledWith(
        artifactId,
        leadId,
        "figure-digest",
      );
      expect(saveAuthorization).toHaveBeenCalledWith(
        expect.objectContaining({ preparedArtifactId: artifactId }),
      );
    } finally {
      lookup.mockRestore();
      vi.unstubAllEnvs();
    }
  },
);
