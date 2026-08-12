import { beforeEach, describe, expect, it, vi } from "vitest";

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

const state = vi.hoisted(() => ({
  profile: { id: "profile-1", email: "subbie@example.com" } as {
    id: string;
    email: string | null;
  } | null,
  cases: [
    {
      leadId: "lead-1",
      taxYear: "2025/26",
      taxRegion: null as string | null,
      maskedName: "J**",
      capturedAt: "2026-01-01",
    },
  ],
  answers: [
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
  ] as unknown[],
  proposals: { kind: "none" } as { kind: string; proposals?: unknown[] },
  // Empty by default, which is what the real `runSecondCheck` returns while
  // SECOND_CHECK_SIGNED_OFF is false — so every other test here sees today's
  // behaviour, and only the blocking test opts into a flag.
  secondCheckFlags: [] as unknown[],
  saveResult: true,
}));

vi.mock("@/lib/recompute/second-check", () => ({
  runSecondCheck: () => state.secondCheckFlags,
}));

vi.mock("@/lib/admin/session", () => ({
  getCurrentProfile: async () => state.profile,
}));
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
  }),
}));

const saveAuthorisation = vi.fn(async (_i: unknown) => state.saveResult);
vi.mock("@/lib/recompute/authorisation-store", () => ({
  getAuthorisationStore: () => ({
    saveAuthorisation: (i: unknown) => saveAuthorisation(i),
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
  state.secondCheckFlags = [];
  state.saveResult = true;
  saveAuthorisation.mockClear();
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

  it("503s on a proposals read outage rather than authorising a partial figure", async () => {
    // Missing proposals would simply be absent from box 20 — an under-claim
    // that reconciles against everything else on the stored row.
    state.proposals = { kind: "unavailable" };
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(503);
    expect(saveAuthorisation).not.toHaveBeenCalled();
  });

  it("BLOCKS authorisation while a second-check flag stands, and writes nothing", async () => {
    // The gate is the point: a flagged total is one the rules think looks
    // aggressive, so it must not be committable in one click. The screen hides
    // the control, but the screen can be bypassed — this is the boundary.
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
