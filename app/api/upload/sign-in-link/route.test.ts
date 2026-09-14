import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `findLeadForUnexpiredToken` and `emailFor` are mocked, not exercised — their own
 * properties (revocation, no-distinguishing-null) are tested where they live
 * (lib/cis-documents/store.test.ts, lib/leads/store.ts). What this file owns is the
 * ROUTE's own contract: no enumeration, a masked-only address, and the rate limit
 * surfaced as its own signal rather than a generic failure — plus `maskEmail` as a
 * pure function.
 */
const h = vi.hoisted(() => ({
  env: { BASE_URL: "https://quibo.co.uk" } as Record<
    string,
    string | undefined
  >,
  anonConfig: { url: "https://project.supabase.co", anonKey: "anon-key" } as {
    url: string;
    anonKey: string;
  } | null,
  // The lead `findLeadForUnexpiredToken` resolves VALID_TOKEN to.
  lead: { email: "dave@example.com" as string | null },
  store: { findLeadForUnexpiredToken: vi.fn() },
  leadStore: {
    emailFor: vi.fn(),
    // The throttle pair. `lastSignInLinkSentAt` defaults to null — never sent — in
    // the reset below, so the existing cases keep exercising the send path; the
    // throttle has its own case.
    lastSignInLinkSentAt: vi.fn(),
    recordSignInLinkSent: vi.fn(),
  },
  auth: { signInWithOtp: vi.fn() },
}));

// Toggled per test with a getter (matches app/api/dashboard/authorize/route.test.ts's
// own CUSTOMER_DASHBOARD_ENABLED mock) rather than through `h.env`, because the real
// config/customer-dashboard.ts computes its export ONCE at module-import time — a later
// `h.env` mutation in a test wouldn't be re-read.
const flags = vi.hoisted(() => ({ dashboardEnabled: true }));

vi.mock("@/config/customer-dashboard", () => ({
  get CUSTOMER_DASHBOARD_ENABLED() {
    return flags.dashboardEnabled;
  },
}));

vi.mock("@/lib/env", () => ({
  readEnv: (key: string) => h.env[key],
}));

vi.mock("@/lib/supabase/auth-server", () => ({
  getSupabaseAnonConfig: () => h.anonConfig,
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: h.auth }),
}));

vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => h.store,
}));

vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => h.leadStore,
}));

import { maskEmail, POST, SIGN_IN_LINK_THROTTLE_MS } from "./route";

const VALID_TOKEN = "a-real-upload-token";

function jsonRequest(body: unknown): Request {
  return new Request("http://localhost/api/upload/sign-in-link", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  h.env.BASE_URL = "https://quibo.co.uk";
  h.anonConfig = { url: "https://project.supabase.co", anonKey: "anon-key" };
  h.lead.email = "dave@example.com";
  flags.dashboardEnabled = true;
  // Happy-path default: VALID_TOKEN resolves to a lead whose email comes from
  // `h.lead.email`, and the send succeeds — each test overrides just what it needs.
  h.store.findLeadForUnexpiredToken.mockResolvedValue("lead-1");
  h.leadStore.emailFor.mockImplementation(async () => h.lead.email);
  // Never sent before, so the throttle is open and every existing case still
  // exercises the send path it was written for.
  h.leadStore.lastSignInLinkSentAt.mockResolvedValue(null);
  h.leadStore.recordSignInLinkSent.mockResolvedValue(undefined);
  h.auth.signInWithOtp.mockResolvedValue({ error: null });
});

describe("POST /api/upload/sign-in-link", () => {
  it("returns only a MASKED address, never the full one", async () => {
    h.lead.email = "dave.smith@hotmail.co.uk";
    const res = await POST(jsonRequest({ token: VALID_TOKEN }));
    const body = await res.json();
    // The upload page exposes no PII by design. A mask is enough for the subbie to
    // spot a typo'd or stale address, without turning a forwardable link into an
    // address-disclosure oracle.
    expect(body.maskedEmail).toBe("d••••••••••@hotmail.co.uk");
    expect(JSON.stringify(body)).not.toContain("dave.smith@");
  });

  it("gives the same answer for an unknown token as for a known one", async () => {
    h.store.findLeadForUnexpiredToken.mockResolvedValue(null);
    const res = await POST(jsonRequest({ token: "nonsense" }));
    // No enumeration: a bogus token must not be distinguishable from a real one.
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, maskedEmail: null });
    // And it never reaches Supabase auth at all — nothing to send for a token this
    // route can't resolve to anyone.
    expect(h.auth.signInWithOtp).not.toHaveBeenCalled();
  });

  it("gives the same answer for a resolved lead with no email on file", async () => {
    // A lead can exist without an email column set. That must read exactly like an
    // unknown token — never a distinct "found the lead, nothing to send" signal.
    h.leadStore.emailFor.mockResolvedValue(null);
    const res = await POST(jsonRequest({ token: VALID_TOKEN }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, maskedEmail: null });
    expect(h.auth.signInWithOtp).not.toHaveBeenCalled();
  });

  it("reports the rate limit honestly rather than as a generic failure", async () => {
    h.auth.signInWithOtp.mockResolvedValue({ error: { status: 429 } });
    const res = await POST(jsonRequest({ token: VALID_TOKEN }));
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({
      ok: false,
      error: "rate_limited",
    });
  });

  it("also recognises GoTrue's named rate-limit code, not just the 429 status", async () => {
    h.auth.signInWithOtp.mockResolvedValue({
      error: { status: 400, code: "over_email_send_rate_limit" },
    });
    const res = await POST(jsonRequest({ token: VALID_TOKEN }));
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({
      ok: false,
      error: "rate_limited",
    });
  });

  it("reports a non-rate-limit send failure generically", async () => {
    h.auth.signInWithOtp.mockResolvedValue({
      error: { status: 500, message: "boom" },
    });
    const res = await POST(jsonRequest({ token: VALID_TOKEN }));
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ ok: false, error: "failed" });
  });

  it("never creates an account and redirects to /auth/callback on BASE_URL", async () => {
    await POST(jsonRequest({ token: VALID_TOKEN }));
    expect(h.auth.signInWithOtp).toHaveBeenCalledWith({
      email: "dave@example.com",
      options: {
        shouldCreateUser: false,
        emailRedirectTo: "https://quibo.co.uk/auth/callback",
      },
    });
  });

  it("rejects a missing or blank token as bad_request, before touching the store", async () => {
    const res = await POST(jsonRequest({ token: "   " }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ok: false, error: "bad_request" });
    expect(h.store.findLeadForUnexpiredToken).not.toHaveBeenCalled();
  });

  it("rejects an unparseable body as bad_request", async () => {
    const res = await POST(
      new Request("http://localhost/api/upload/sign-in-link", {
        method: "POST",
        body: "not json",
      }),
    );
    expect(res.status).toBe(400);
  });

  it("refuses loudly, not with a localhost fallback, when BASE_URL is unset", async () => {
    h.env.BASE_URL = undefined;
    const res = await POST(jsonRequest({ token: VALID_TOKEN }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, error: "not_configured" });
    expect(h.auth.signInWithOtp).not.toHaveBeenCalled();
  });

  it("refuses when Supabase auth isn't configured", async () => {
    h.anonConfig = null;
    const res = await POST(jsonRequest({ token: VALID_TOKEN }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, error: "not_configured" });
  });

  // The gate this route owns as of the fix round: with the customer dashboard
  // dark, /auth/callback and /dashboard both 404, so sending a genuine magic
  // link here would be an active promise to a destination that doesn't exist.
  // NextStepsPanel hides its button on the same flag, but that is a courtesy —
  // a direct POST must be refused here regardless of what any client rendered.
  it("refuses with the SAME not_configured shape when the customer dashboard is dark, before touching the store", async () => {
    flags.dashboardEnabled = false;
    const res = await POST(jsonRequest({ token: VALID_TOKEN }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, error: "not_configured" });
    // Fires before any per-token lookup, and never reaches Supabase auth.
    expect(h.store.findLeadForUnexpiredToken).not.toHaveBeenCalled();
    expect(h.auth.signInWithOtp).not.toHaveBeenCalled();
  });

  // No enumeration must survive the new gate: a caller probing with a bogus
  // token while the dashboard is dark gets the identical refusal a real token
  // would — proving the flag check really does fire ahead of the store lookup,
  // not just when a token happens to be valid.
  it("gives the dark-dashboard refusal identically for an unknown token", async () => {
    flags.dashboardEnabled = false;
    h.store.findLeadForUnexpiredToken.mockResolvedValue(null);
    const res = await POST(jsonRequest({ token: "nonsense" }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, error: "not_configured" });
  });
});

/**
 * The `leadId` credential and the per-lead throttle, both added for finding 14: the
 * calculator's done screen lost its sign-in button on reload because the upload token
 * is in-memory only, so the button is now keyed on the leadId and posts that instead.
 */
describe("POST /api/upload/sign-in-link — leadId credential", () => {
  it("accepts a leadId in place of a token and sends to that lead", async () => {
    const res = await POST(jsonRequest({ leadId: "lead-1" }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      maskedEmail: "d••••@example.com",
    });
    expect(h.auth.signInWithOtp).toHaveBeenCalledTimes(1);
    // The token path is not consulted at all when a leadId is supplied.
    expect(h.store.findLeadForUnexpiredToken).not.toHaveBeenCalled();
  });

  it("prefers the token when both are supplied", async () => {
    h.store.findLeadForUnexpiredToken.mockResolvedValue("lead-from-token");

    await POST(jsonRequest({ token: VALID_TOKEN, leadId: "lead-from-body" }));

    // The token is the stronger claim — it proves the holder was given a link — and
    // it is the pre-existing contract, so it wins rather than the body's leadId.
    expect(h.leadStore.emailFor).toHaveBeenCalledWith("lead-from-token");
  });

  it("refuses a request carrying neither credential", async () => {
    const res = await POST(jsonRequest({}));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ok: false, error: "bad_request" });
  });

  it("gives an UNKNOWN leadId the same answer as an unknown token", async () => {
    // The no-enumeration property, extended to the new credential. An unknown lead
    // has no email, so it collapses into the identical branch — which is why adding
    // this credential could not introduce an oracle for probing which leads exist.
    h.leadStore.emailFor.mockResolvedValue(null);

    const viaLead = await POST(jsonRequest({ leadId: "no-such-lead" }));
    h.store.findLeadForUnexpiredToken.mockResolvedValue(null);
    const viaToken = await POST(jsonRequest({ token: "nonsense" }));

    expect(viaLead.status).toBe(viaToken.status);
    expect(await viaLead.json()).toEqual(await viaToken.json());
    expect(h.auth.signInWithOtp).not.toHaveBeenCalled();
  });
});

describe("POST /api/upload/sign-in-link — per-lead throttle", () => {
  it("does not send again inside the window, and says so as a SUCCESS", async () => {
    h.leadStore.lastSignInLinkSentAt.mockResolvedValue(
      new Date(Date.now() - 60_000).toISOString(),
    );

    const res = await POST(jsonRequest({ leadId: "lead-1" }));

    // Shaped exactly like a real send on purpose. A distinct "throttled" reply would
    // be an enumeration oracle — a throttled lead would answer differently from an
    // unknown one — and it would also be a lie in the other direction: a link WAS
    // sent within the window and Supabase magic links live about an hour, so the one
    // in the subbie's inbox still works.
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      maskedEmail: "d••••@example.com",
    });
    expect(h.auth.signInWithOtp).not.toHaveBeenCalled();
  });

  it("sends again once the window has passed", async () => {
    h.leadStore.lastSignInLinkSentAt.mockResolvedValue(
      new Date(Date.now() - SIGN_IN_LINK_THROTTLE_MS - 1_000).toISOString(),
    );

    const res = await POST(jsonRequest({ leadId: "lead-1" }));

    expect(res.status).toBe(200);
    expect(h.auth.signInWithOtp).toHaveBeenCalledTimes(1);
  });

  it("stamps the send only AFTER it succeeded", async () => {
    await POST(jsonRequest({ leadId: "lead-1" }));
    expect(h.leadStore.recordSignInLinkSent).toHaveBeenCalledWith("lead-1");
  });

  it("does NOT stamp when the send failed, so a retry is not silently swallowed", async () => {
    // The whole reason the stamp is written after the send rather than claimed
    // before it. Stamping a failed send would consume the window, and the next press
    // would take the throttle branch above and report success for mail that never
    // left — the route telling a subbie their link is coming when nothing was sent.
    h.auth.signInWithOtp.mockResolvedValue({
      error: { status: 500, message: "boom" },
    });

    const res = await POST(jsonRequest({ leadId: "lead-1" }));

    expect(res.status).toBe(502);
    expect(h.leadStore.recordSignInLinkSent).not.toHaveBeenCalled();
  });

  it("does NOT stamp when the send was rate limited", async () => {
    h.auth.signInWithOtp.mockResolvedValue({ error: { status: 429 } });

    const res = await POST(jsonRequest({ leadId: "lead-1" }));

    expect(res.status).toBe(429);
    expect(h.leadStore.recordSignInLinkSent).not.toHaveBeenCalled();
  });
});

describe("maskEmail", () => {
  it("keeps the first character and the whole domain", () => {
    expect(maskEmail("dave.smith@hotmail.co.uk")).toBe(
      "d••••••••••@hotmail.co.uk",
    );
  });

  it("masks a single-character local part with one bullet", () => {
    expect(maskEmail("a@example.com")).toBe("a•@example.com");
  });

  it("falls back to a fixed mask for an address with no @", () => {
    expect(maskEmail("not-an-email")).toBe("•••");
  });

  it("falls back to a fixed mask for an empty local part", () => {
    expect(maskEmail("@example.com")).toBe("•••");
  });
});
