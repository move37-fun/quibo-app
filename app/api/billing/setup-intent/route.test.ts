/**
 * POST /api/billing/setup-intent — the session gate and the server-resolved email.
 *
 * THIS FILE DID NOT EXIST until 21 Aug 2026, which is a large part of how the
 * route shipped with no session check of any kind. Every assertion here is about
 * a caller NOT getting to name something the server should own.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  profile: null as { id: string; email: string | null } | null,
  cases: [] as { leadId: string }[],
}));

vi.mock("@/lib/admin/session", () => ({
  getCurrentProfile: async () => state.profile,
}));

const findAdoptableCases = vi.fn(async (_email: string) => state.cases);
vi.mock("@/lib/live-questions/adopt", () => ({
  findAdoptableCases: (email: string) => findAdoptableCases(email),
}));

const createMandate = vi.fn(async (_i: unknown) => ({
  ok: true as const,
  clientSecret: "seti_1_secret",
  customerId: "cus_1",
  paymentId: "pay_1",
  publishableKey: "pk_test_1",
  amountPence: 1_000,
}));
vi.mock("@/lib/billing/mandate", () => ({
  createMandate: (i: unknown) => createMandate(i),
}));

import { POST } from "./route";

function post(body: unknown): Request {
  return new Request("http://localhost/api/billing/setup-intent", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const VALID = { leadId: "lead-1", claimPence: 82_900 };

beforeEach(() => {
  state.profile = { id: "profile-1", email: "subbie@example.com" };
  state.cases = [{ leadId: "lead-1" }];
  createMandate.mockClear();
  findAdoptableCases.mockClear();
});

describe("POST /api/billing/setup-intent — the session gate", () => {
  it("401s with no session, and creates NOTHING", async () => {
    // The hole as it shipped: a lead id was the only thing between an anonymous
    // request and a Stripe Customer + SetupIntent + payments row on someone
    // else's case. Lead ids travel in `?case=` URLs, so they are not secret.
    state.profile = null;

    const res = await POST(post(VALID));

    expect(res.status).toBe(401);
    expect(createMandate).not.toHaveBeenCalled();
  });

  it("404s for a lead this session does not own", async () => {
    // 404, not 403: answering "forbidden" would confirm that someone else's lead
    // exists. Same answer the authorise route gives for the same reason.
    state.cases = [{ leadId: "someone-elses-lead" }];

    const res = await POST(post(VALID));

    expect(res.status).toBe(404);
    expect(createMandate).not.toHaveBeenCalled();
  });

  it("re-derives ownership from the VERIFIED session email, not the body", async () => {
    await POST(post({ ...VALID, email: "attacker@example.com" }));
    expect(findAdoptableCases).toHaveBeenCalledWith("subbie@example.com");
  });

  it("404s a session with no email at all rather than looking anything up", async () => {
    // A profile with a null email can own nothing, because adoption is BY email.
    state.profile = { id: "profile-1", email: null };

    const res = await POST(post(VALID));

    expect(res.status).toBe(404);
    expect(findAdoptableCases).not.toHaveBeenCalled();
    expect(createMandate).not.toHaveBeenCalled();
  });
});

describe("POST /api/billing/setup-intent — the email on the Stripe Customer", () => {
  it("sends the session's email", async () => {
    await POST(post(VALID));
    expect(createMandate).toHaveBeenCalledWith(
      expect.objectContaining({ email: "subbie@example.com" }),
    );
  });

  it("IGNORES an email in the body", async () => {
    // The whole point. Before this, the address on a live Stripe Customer was
    // whatever the client typed — and since nothing typed one, every customer was
    // created anonymous, which is how the gap was noticed at all.
    await POST(post({ ...VALID, email: "attacker@example.com" }));

    const [args] = createMandate.mock.calls[0] as [{ email?: string }];
    expect(args.email).toBe("subbie@example.com");
  });

  it("never lets the body name the lead that gets the mandate", async () => {
    // `leadId` is still read from the body — it has to be — but only after it has
    // been checked against this session's own lookup, so it can only ever be a
    // lead the caller already owns.
    await POST(post(VALID));
    expect(createMandate).toHaveBeenCalledWith(
      expect.objectContaining({ leadId: "lead-1" }),
    );
  });
});

describe("POST /api/billing/setup-intent — the profile", () => {
  it("passes the SESSION's profile id", async () => {
    await POST(post(VALID));
    expect(createMandate).toHaveBeenCalledWith(
      expect.objectContaining({ profileId: "profile-1" }),
    );
  });

  it("IGNORES a profileId in the body", async () => {
    // Same rule as cohort, campaign, consentMethod and email: a caller must not
    // name the value that decides whose Stripe Customer a card is attached to.
    await POST(post({ ...VALID, profileId: "someone-else" }));

    const [args] = createMandate.mock.calls[0] as [{ profileId?: string }];
    expect(args.profileId).toBe("profile-1");
  });
});

describe("POST /api/billing/setup-intent — validation still applies", () => {
  it("400s a missing leadId", async () => {
    const res = await POST(post({ claimPence: 1_000 }));
    expect(res.status).toBe(400);
  });

  it("400s a missing or malformed claim rather than pricing a guess", async () => {
    expect((await POST(post({ leadId: "lead-1" }))).status).toBe(400);
    expect(
      (await POST(post({ leadId: "lead-1", claimPence: -5 }))).status,
    ).toBe(400);
    expect(
      (await POST(post({ leadId: "lead-1", claimPence: 12.5 }))).status,
    ).toBe(400);
  });

  it("returns the client secret and the fee on the happy path", async () => {
    const res = await POST(post(VALID));
    // 201, not 200 — the request creates a Stripe Customer and a payments row.
    expect(res.status).toBe(201);
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      clientSecret: "seti_1_secret",
      amountPence: 1_000,
    });
  });
});
