import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  tokenLead: "lead-1" as string | null,
  authorization: "present" as "present" | "absent" | "unavailable",
  cohort: "paid" as string | null,
  previousSuccess: false,
  mandate: { id: "pay-2", status: "mandate_saved" } as {
    id: string;
    status: string;
  } | null,
}));
const charge = vi.hoisted(() => vi.fn(async () => ({ status: "succeeded" })));
vi.mock("@/config/token-journey", () => ({ TOKEN_JOURNEY_STEPPED: true }));
vi.mock("@/config/billing", () => ({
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
    latestForLead: async () => ({ taxYear: "2025/26" }),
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
    latestMandateForLead: async () => state.mandate,
    successfulPaymentForLead: async () =>
      state.previousSuccess ? { id: "pay-1", status: "succeeded" } : null,
  }),
}));
vi.mock("@/lib/billing/charge", () => ({ chargeFilingFee: charge }));

import { POST } from "./route";

const request = () =>
  new Request("http://localhost/api/billing/retry", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: "tok_live" }),
  });

beforeEach(() => {
  state.tokenLead = "lead-1";
  state.authorization = "present";
  state.cohort = "paid";
  state.previousSuccess = false;
  state.mandate = { id: "pay-2", status: "mandate_saved" };
  artifact.ready = true;
  charge.mockClear();
});

it("refuses a retry when the prepared PDF has disappeared", async () => {
  artifact.ready = false;
  expect((await POST(request())).status).toBe(409);
  expect(charge).not.toHaveBeenCalled();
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
    state.mandate = { id: "pay-2", status };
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
