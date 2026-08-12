import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * What these tests are for: this route is the BOUNDARY that decides whether a
 * figure may be committed to a customer's name. The summary component's hidden
 * button is a courtesy; every refusal below has to hold even when the request
 * arrives without one.
 *
 * The pure pipeline (buildQuestions / applyAnswers / recompute / runSecondCheck)
 * is mocked rather than fed real fixtures — each piece has its own tests, and
 * what is under test here is the route's decision logic over their outcomes.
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
  cases: [{ leadId: "lead-1", taxYear: "2025/26" }] as {
    leadId: string;
    taxYear: string | null;
  }[],
  proposals: { kind: "ready", proposals: [], missingMerchantKeys: [] } as {
    kind: string;
    proposals?: unknown[];
    missingMerchantKeys?: string[];
  },
  questions: [] as unknown[],
  inputOk: true,
  recomputeOk: true,
  status: "final" as "final" | "provisional",
  secondCheckFlags: [] as unknown[],
  saveResult: true,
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
    listAnswers: async () => [],
    getMethodLock: async () => null,
  }),
}));
vi.mock("@/lib/live-questions/questions", () => ({
  buildQuestions: () => state.questions,
}));

const confirmed = [{ merchantKey: "screwfix" }];
vi.mock("@/lib/live-questions/apply", () => ({
  applyAnswers: () => ({ confirmed, excluded: [], outstanding: [] }),
}));
vi.mock("@/lib/recompute/from-answers", () => ({
  recomputeInputFromAnswers: () =>
    state.inputOk
      ? { ok: true, input: {} }
      : { ok: false, missing: "turnover_declared" },
}));
vi.mock("@/lib/recompute/recompute", () => ({
  recompute: () =>
    state.recomputeOk
      ? {
          ok: true,
          result: {
            status: state.status,
            outstandingCount: state.status === "final" ? 0 : 2,
            // The only figure that may ever reach the store.
            boxes: { box9: 30_000, box20: 5_000 },
          },
        }
      : { ok: false, refusal: "unsupported_tax_year" },
}));
vi.mock("@/lib/recompute/second-check", () => ({
  runSecondCheck: () => state.secondCheckFlags,
}));

const saveAuthorisation = vi.fn(async (_input: unknown) => state.saveResult);
vi.mock("@/lib/authorisations/store", () => ({
  getAuthorisationStore: () => ({ saveAuthorisation }),
}));

import { POST } from "./route";

/** A request body — `leadId` is the only field the route reads. */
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
  state.cases = [{ leadId: "lead-1", taxYear: "2025/26" }];
  state.proposals = { kind: "ready", proposals: [], missingMerchantKeys: [] };
  state.questions = [];
  state.inputOk = true;
  state.recomputeOk = true;
  state.status = "final";
  state.secondCheckFlags = [];
  state.saveResult = true;
  saveAuthorisation.mockClear();
});

describe("POST /api/dashboard/authorise", () => {
  it("404s while the customer dashboard is dark, before reading the session", async () => {
    flags.customerDashboardEnabled = false;
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(404);
    expect(saveAuthorisation).not.toHaveBeenCalled();
  });

  it("404s while the expense taxonomy is unsigned", async () => {
    flags.taxonomySignedOff = false;
    expect((await POST(post({ leadId: "lead-1" }))).status).toBe(404);
  });

  it("401s with no session", async () => {
    state.profile = null;
    expect((await POST(post({ leadId: "lead-1" }))).status).toBe(401);
  });

  it("404s a leadId this session does not own, without confirming it exists", async () => {
    const res = await POST(post({ leadId: "someone-elses-lead" }));
    // 404 and not 403: a 403 would confirm the lead is real.
    expect(res.status).toBe(404);
    expect(saveAuthorisation).not.toHaveBeenCalled();
  });

  it("REFUSES a lead with no tax year rather than guessing one", async () => {
    state.cases = [{ leadId: "lead-1", taxYear: null }];
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "lead_missing_tax_year" });
  });

  it("503s on a proposals read outage instead of authorising a partial total", async () => {
    state.proposals = { kind: "unavailable" };
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(503);
    expect(saveAuthorisation).not.toHaveBeenCalled();
  });

  it("REFUSES while any question is outstanding", async () => {
    state.questions = [{}, {}];
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "questions_outstanding" });
    expect(saveAuthorisation).not.toHaveBeenCalled();
  });

  it("REFUSES a provisional result even when no question was built", async () => {
    // buildQuestions and RecomputeResult.status derive "outstanding"
    // independently; the route must not let them disagree silently.
    state.status = "provisional";
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "questions_outstanding" });
    expect(saveAuthorisation).not.toHaveBeenCalled();
  });

  it("passes recompute's own refusal through rather than flattening it", async () => {
    state.recomputeOk = false;
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "unsupported_tax_year" });
  });

  it("REFUSES when turnover has not been declared", async () => {
    state.inputOk = false;
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "missing_turnover" });
  });

  it("BLOCKS authorisation when the second check flagged something", async () => {
    state.secondCheckFlags = [
      { code: "expense_ratio_high", message: "…", merchantKey: null },
    ];
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("second_check_flags");
    // The point of the gate: nothing is written.
    expect(saveAuthorisation).not.toHaveBeenCalled();
  });

  it("stores the SERVER-computed figure and ignores anything the client sent", async () => {
    // The body carries a figure the client would like recorded. The route reads
    // only `leadId`; box20 comes from recompute. This is the property the whole
    // evidence table depends on.
    const res = await POST(
      post({ leadId: "lead-1", box20Pounds: 999_999, result: { evil: true } }),
    );
    expect(res.status).toBe(201);
    expect(saveAuthorisation).toHaveBeenCalledTimes(1);
    const saved = saveAuthorisation.mock.calls[0][0] as {
      box20Pounds: number;
      leadId: string;
      profileId: string;
      taxYear: string;
      confirmed: unknown;
      secondCheckSignedOff: boolean;
    };
    expect(saved.box20Pounds).toBe(5_000);
    expect(saved.leadId).toBe("lead-1");
    expect(saved.profileId).toBe("profile-1");
    expect(saved.taxYear).toBe("2025/26");
    expect(saved.confirmed).toBe(confirmed);
    // Records whether the check was running, so an unscreened authorisation
    // stays visible once the gate opens.
    expect(saved.secondCheckSignedOff).toBe(false);
  });

  it("500s when the write fails, rather than reporting success", async () => {
    state.saveResult = false;
    const res = await POST(post({ leadId: "lead-1" }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "save_failed" });
  });

  it("400s on a malformed body", async () => {
    const bad = new Request("http://localhost/api/dashboard/authorise", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "not json",
    });
    expect((await POST(bad)).status).toBe(400);
  });
});
