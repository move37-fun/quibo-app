import { beforeEach, expect, it, vi } from "vitest";

const consent = vi.hoisted(() => ({ recorded: true }));
const savedFigures = vi.hoisted(() => ({
  taxYear: "2025/26",
  taxRegion: "rest_of_uk" as const,
  box9: 30000,
  box10: 0,
  box20: 3000,
  box25: null,
  box24_1: null,
  box38: 6000,
}));
const revisions = vi.hoisted(() => ({ enabled: false, available: true }));
const boundOriginal = vi.hoisted(() =>
  vi.fn(async () =>
    revisions.available
      ? {
          id: "original-authorization",
          figures: savedFigures,
          artifactId: "artifact-1",
        }
      : { kind: "error", code: "purchase_unavailable" },
  ),
);
vi.mock("@/config/return-revisions", () => ({
  get RETURN_REVISIONS_ENABLED() {
    return revisions.enabled;
  },
}));
vi.mock("@/lib/return-revisions/purchase", () => ({
  bindAuthorizationForCharge: boundOriginal,
  resolvePaidPurchase: async () => ({ kind: "error", code: "unavailable" }),
}));
vi.mock("@/lib/declarations/store", () => ({
  getDeclarationStore: () => ({
    hasCurrentForLead: async () => consent.recorded,
  }),
}));

const state = vi.hoisted(() => ({
  sessionEmail: "owned@example.com" as string | null,
  sessionCases: [{ leadId: "lead-1" }] as { leadId: string }[],
  tokenLead: "lead-1" as string | null,
  authorization: "present" as "present" | "absent" | "unavailable",
  cohort: "paid" as string | null,
  previousSuccess: false,
  pending: false,
  frozenFigures: savedFigures as Record<string, unknown>,
  mandate: { id: "pay-2", status: "mandate_saved", amountPence: 9900 } as {
    id: string;
    status: string;
    amountPence: number;
  } | null,
}));
vi.mock("@/config/customer-dashboard", () => ({
  CUSTOMER_DASHBOARD_ENABLED: true,
}));
vi.mock("@/config/paper-post", () => ({ PAPER_POST_FLOW_ENABLED: true }));
vi.mock("@/lib/auth/customer-session", () => ({
  requireCustomerApiSession: async () =>
    state.sessionEmail
      ? { status: "ok", profile: { email: state.sessionEmail } }
      : { status: "signed-out" },
}));
vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: async () => state.sessionCases,
}));
const charge = vi.hoisted(() => vi.fn(async () => ({ status: "succeeded" })));
vi.mock("@/config/token-journey", () => ({ TOKEN_JOURNEY_STEPPED: true }));
vi.mock("@/config/billing", () => ({
  QUIBO_FEE_AMOUNT: 9900,
  isBillingEligible: (cohort: string | null) => cohort === "paid",
}));
vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => ({
    findLeadForUnexpiredToken: async () => state.tokenLead,
  }),
}));
vi.mock("@/lib/recompute/authorization-store", () => ({
  getAuthorizationStore: () => ({
    authorizationStatus: async () => state.authorization,
    latestForLead: async () => state.frozenFigures,
    latestPreparedArtifactId: async () => "artifact-1",
  }),
}));
vi.mock("@/lib/filing/prepared-artifact-digest", () => ({
  preparedArtifactDigest: async () => "figure-digest",
}));
const artifact = vi.hoisted(() => ({ ready: true }));
vi.mock("@/lib/filing/prepared-artifact-store", () => ({
  getPreparedArtifactStore: () => ({
    latestReady: async () => (artifact.ready ? { id: "artifact-1" } : null),
    readyById: async () => (artifact.ready ? { id: "artifact-1" } : null),
  }),
}));
vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({ cohortFor: async () => state.cohort }),
}));
vi.mock("@/lib/billing/store", () => ({
  getPaymentStore: () => ({
    pendingPaymentForLead: async () =>
      state.pending
        ? {
            id: "pay-older",
            status: "charge_pending",
            stripePaymentIntentId: "pi_older",
          }
        : null,
    get: async (id: string) => ({
      id,
      leadId: id === "replacement-confirmed" ? "lead-1" : "another-lead",
      cohort: "paid",
      status: "mandate_pending",
      stripeCustomerId: "cus",
      stripeSetupIntentId: "seti",
      amountPence: 9900,
    }),
    attachPaymentMethod: async () => ({ ok: true }),
    latestMandateForLead: async () =>
      state.mandate ? { ...state.mandate, leadId: "lead-1" } : null,
    successfulPaymentForLead: async () =>
      state.previousSuccess ? { id: "pay-1", status: "succeeded" } : null,
  }),
}));
vi.mock("@/lib/billing/charge", () => ({ chargeFilingFee: charge }));

const preflight = vi.hoisted(() => vi.fn());
vi.mock("@/app/api/prepared-return/route", () => ({ POST: preflight }));

import { POST } from "./route";

const request = () =>
  new Request("http://localhost/api/billing/retry", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: "tok_live" }),
  });

beforeEach(() => {
  savedFigures.taxYear = "2025/26";
  revisions.enabled = false;
  revisions.available = true;
  boundOriginal.mockClear();
  consent.recorded = true;
  state.sessionEmail = "owned@example.com";
  state.sessionCases = [{ leadId: "lead-1" }];
  state.tokenLead = "lead-1";
  state.authorization = "present";
  state.cohort = "paid";
  state.previousSuccess = false;
  state.pending = false;
  state.frozenFigures = savedFigures;
  state.mandate = { id: "pay-2", status: "mandate_saved", amountPence: 9900 };
  artifact.ready = true;
  charge.mockClear();
  preflight.mockReset();
  preflight.mockResolvedValue(
    new Response(JSON.stringify({ error: "pdf_unavailable" }), { status: 503 }),
  );
});

it("requires the bound original for a retry and stops before charging if unavailable", async () => {
  revisions.enabled = true;
  revisions.available = false;
  const response = await POST(request());
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({
    error: "purchase_unavailable",
  });
  expect(charge).not.toHaveBeenCalled();
});
it("uses the payment's exact original authorization during a replacement retry", async () => {
  revisions.enabled = true;
  const response = await POST(request());
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(
    200,
  );
  expect(boundOriginal).toHaveBeenCalledWith("pay-2", "lead-1");
  expect(boundOriginal.mock.invocationCallOrder[0]).toBeLessThan(
    charge.mock.invocationCallOrder[0],
  );
});

it("does not charge an existing saved card without recorded consent", async () => {
  consent.recorded = false;
  expect((await POST(request())).status).toBe(409);
  expect(charge).not.toHaveBeenCalled();
});

it("retries an owned dashboard case without an upload token", async () => {
  const response = await POST(
    new Request("http://localhost/api/billing/retry", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ownership: { kind: "session", leadId: "lead-1" },
      }),
    }),
  );
  expect(response.status).toBe(200);
  expect(charge).toHaveBeenCalledExactlyOnceWith({ paymentId: "pay-2" });
});

it("refuses a dashboard case outside the session", async () => {
  const response = await POST(
    new Request("http://localhost/api/billing/retry", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ownership: { kind: "session", leadId: "theirs" },
      }),
    }),
  );
  expect(response.status).toBe(404);
  expect(charge).not.toHaveBeenCalled();
});

it("retries a charge without requiring the prepared PDF", async () => {
  artifact.ready = false;
  expect((await POST(request())).status).toBe(200);
  expect(preflight).not.toHaveBeenCalled();
  expect(charge).toHaveBeenCalledExactlyOnceWith({ paymentId: "pay-2" });
});

it("refuses an unsupported saved guide before charging", async () => {
  savedFigures.taxYear = "2022/23";
  const response = await POST(request());
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ error: "guide_unavailable" });
  expect(charge).not.toHaveBeenCalled();
});

it("retries a loss purchase using its frozen online guide without a PDF", async () => {
  state.frozenFigures = {
    taxYear: "2025/26",
    taxRegion: "rest_of_uk",
    box9: 10,
    box10: 0,
    box20: 20,
    box25: null,
    box24_1: null,
    box38: 2,
    taxDuePence: 0,
    overpaidPence: 200,
  };
  artifact.ready = false;
  const response = await POST(request());
  expect(response.status).toBe(200);
  expect(charge).toHaveBeenCalledExactlyOnceWith({ paymentId: "pay-2" });
  expect(preflight).not.toHaveBeenCalled();
});

it("never charges another card after any prior successful payment", async () => {
  state.previousSuccess = true;
  expect((await POST(request())).status).toBe(409);
  expect(charge).not.toHaveBeenCalled();
});

it("charges a newly saved card against the token's authorized case", async () => {
  const result = await POST(request());
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ ok: true, charge: "succeeded" });
  expect(charge).toHaveBeenCalledExactlyOnceWith({ paymentId: "pay-2" });
});

it.each(["charge_pending", "succeeded", "failed", "mandate_pending"])(
  "never retries a %s mandate",
  async (status) => {
    state.mandate = { id: "pay-2", status, amountPence: 9900 };
    expect((await POST(request())).status).toBe(409);
    expect(charge).not.toHaveBeenCalled();
  },
);

it("refuses an unknown token or missing authorization before charging", async () => {
  state.tokenLead = null;
  expect((await POST(request())).status).toBe(404);
  state.tokenLead = "lead-1";
  state.authorization = "absent";
  expect((await POST(request())).status).toBe(409);
  expect(charge).not.toHaveBeenCalled();
});

it("uses saved figures when a PDF artifact has expired", async () => {
  artifact.ready = false;
  const response = await POST(request());
  expect(response.status).toBe(200);
  expect(preflight).not.toHaveBeenCalled();
  expect(charge).toHaveBeenCalledExactlyOnceWith({ paymentId: "pay-2" });
});
it("requires a new mandate for an old unpaid price", async () => {
  state.mandate = { id: "old", status: "mandate_saved", amountPence: 4900 };
  const response = await POST(request());
  expect(response.status).toBe(409);
  expect(charge).not.toHaveBeenCalled();
  expect(await response.json()).toMatchObject({ error: "new_card_required" });
});

it("blocks a replacement mandate when an older charge is still pending", async () => {
  state.pending = true;
  const response = await POST(request());
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "payment_pending" });
  expect(charge).not.toHaveBeenCalled();
  expect(preflight).not.toHaveBeenCalled();
});

vi.mock("@/lib/stripe/server", () => ({
  getStripe: () => ({
    setupIntents: {
      retrieve: async () => ({
        status: "succeeded",
        customer: "cus",
        payment_method: "pm",
        metadata: { leadId: "lead-1" },
      }),
    },
  }),
}));
it.each(["replacement-confirmed", "another-payment"])(
  "verifies ownership before retrying selected setup %s",
  async (paymentId) => {
    state.mandate = {
      id: "unused-newer",
      status: "mandate_pending",
      amountPence: 9900,
    };
    const response = await POST(
      new Request("http://localhost/api/billing/retry", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: "tok_live", paymentId }),
      }),
    );
    if (paymentId === "replacement-confirmed") {
      expect(response.status).toBe(200);
      expect(charge).toHaveBeenCalledExactlyOnceWith({ paymentId });
    } else {
      expect(response.status).toBe(409);
      expect(charge).not.toHaveBeenCalled();
    }
  },
);
