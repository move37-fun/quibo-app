/**
 * POST /api/billing/charge — the admin gate.
 *
 * Also new on 21 Aug 2026. This route took a `paymentId` and charged a saved card
 * with NO session check at all. A v4 UUID is not brute-forceable, so it was never
 * trivially exploitable — but it let a fee be taken outside the authorise flow,
 * and a charge with no authorisation behind it is the one thing the billing design
 * says must not happen.
 */

import { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  gate: { ok: true } as { ok: true } | { ok: false; response: NextResponse },
}));

vi.mock("@/lib/admin/api-guard", () => ({
  requireAdminApi: async () => state.gate,
}));

const chargeFilingFee = vi.fn(async (_i: unknown) => ({
  status: "succeeded" as const,
  paymentIntentId: "pi_1",
}));
vi.mock("@/lib/billing/charge", () => ({
  chargeFilingFee: (i: unknown) => chargeFilingFee(i),
}));

import { POST } from "./route";

function post(body: unknown, raw?: string): Request {
  return new Request("http://localhost/api/billing/charge", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: raw ?? JSON.stringify(body),
  });
}

beforeEach(() => {
  state.gate = { ok: true };
  chargeFilingFee.mockClear();
});

describe("POST /api/billing/charge — staff only", () => {
  it("relays the guard's refusal and charges NOTHING", async () => {
    state.gate = {
      ok: false,
      response: NextResponse.json({ error: "forbidden" }, { status: 403 }),
    };

    const res = await POST(post({ paymentId: "pay_1" }));

    expect(res.status).toBe(403);
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });

  it("gates BEFORE parsing the body", async () => {
    // Ordering matters on an endpoint that moves money: if the parse ran first, a
    // malformed anonymous request would come back 400, which reads as "rejected
    // on its merits" and hides that the caller was never authenticated at all.
    state.gate = {
      ok: false,
      response: NextResponse.json({ error: "forbidden" }, { status: 403 }),
    };

    const res = await POST(post(null, "{ not json"));

    expect(res.status).toBe(403);
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });

  it("charges for an admin with a valid paymentId", async () => {
    const res = await POST(post({ paymentId: "pay_1" }));

    expect(res.status).toBe(200);
    expect(chargeFilingFee).toHaveBeenCalledWith({ paymentId: "pay_1" });
  });

  it("400s an admin request with no paymentId", async () => {
    const res = await POST(post({}));
    expect(res.status).toBe(400);
    expect(chargeFilingFee).not.toHaveBeenCalled();
  });
});
