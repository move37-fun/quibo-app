import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// See app/api/upload/resume-target/route.test.ts for why this is vi.hoisted rather than
// a plain top-level const: importing "./route" below loads the mocked module before a
// plain const would have been assigned, and a bare reference in the factory hits a TDZ
// ReferenceError.
const { resolveResumeTarget } = vi.hoisted(() => ({
  resolveResumeTarget: vi.fn(),
}));
vi.mock("@/lib/upload/resume-target", () => ({ resolveResumeTarget }));

// Mutable per-test so one case can drop the qb_sid cookie without a second mock setup.
const cookieJar = vi.hoisted(() => ({
  get: (_name: string) => ({ value: "sid-1" }) as { value: string } | undefined,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => cookieJar.get(name) }),
}));

import { POST } from "./route";

const post = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  return POST(
    new Request("https://example.test/upload/resume", {
      method: "POST",
      body: form,
    }),
  );
};

describe("POST /upload/resume", () => {
  const LEAD_ID = "lead-1";

  beforeEach(() => {
    // Without this, toHaveBeenCalledWith below would match against the CUMULATIVE call
    // history rather than this test's own call, and a wrongly-sourced sessionId in an
    // earlier test would make a later, correct-looking assertion pass regardless of
    // what the route under test actually did this time.
    resolveResumeTarget.mockClear();
  });

  afterEach(() => {
    // Restore the default present-cookie behaviour after the "no cookie" test below.
    cookieJar.get = () => ({ value: "sid-1" });
  });

  it("redirects to the upload page with 303, not 307", async () => {
    resolveResumeTarget.mockResolvedValue("tok_abc");
    const res = await post({ leadId: "lead-1" });
    // 303 converts the POST to a GET. A 307 would re-POST to the token page.
    expect(res.status).toBe(303);
    // Exact match, not toContain: a `to` ternary inverted to default on "questions"
    // would still produce a location that CONTAINS "/upload/tok_abc" (as a prefix of
    // ".../questions"), so a substring check here would not catch that inversion.
    expect(res.headers.get("location")).toBe(
      "https://example.test/upload/tok_abc",
    );
  });

  it("redirects to the questions page when asked", async () => {
    resolveResumeTarget.mockResolvedValue("tok_abc");
    const res = await post({ leadId: "lead-1", to: "questions" });
    expect(res.headers.get("location")).toBe(
      "https://example.test/upload/tok_abc/questions",
    );
  });

  it("ignores a destination outside the enum", async () => {
    // An open redirect would be the whole ballgame here. Exact match for the same
    // reason as the first test: the destination must be the base page, not merely
    // contain its path.
    resolveResumeTarget.mockResolvedValue("tok_abc");
    const res = await post({ leadId: "lead-1", to: "https://evil.test" });
    expect(res.headers.get("location")).toBe(
      "https://example.test/upload/tok_abc",
    );
    expect(res.headers.get("location")).not.toContain("evil.test");
  });

  it("sends an unresolvable browser to the home page, disclosing nothing", async () => {
    resolveResumeTarget.mockResolvedValue(null);
    const res = await post({ leadId: "lead-1" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://example.test/");
  });

  it("calls the resolver with the form's leadId and the qb_sid cookie value, never the client's own sessionId", async () => {
    // The pair proof is the whole security model: sessionId must come from the cookie
    // jar, never from anything the client sent in the form. A mock that only checks
    // the redirect destination would pass even if the route read sessionId off the
    // form body, which would let a forged form impersonate any session.
    resolveResumeTarget.mockResolvedValue("tok_abc");
    await post({ leadId: "lead-1", sessionId: "attacker-supplied" });
    expect(resolveResumeTarget).toHaveBeenCalledWith({
      leadId: "lead-1",
      sessionId: "sid-1",
    });
  });

  it("forwards sessionId: null, not undefined, when the qb_sid cookie is absent", async () => {
    // The resolver treats a missing session as no proof; "omitted" and "null" must
    // not be allowed to drift apart, since an omitted field could later be given a
    // default that isn't null.
    cookieJar.get = () => undefined;
    resolveResumeTarget.mockResolvedValue(null);
    await post({ leadId: "lead-1" });
    expect(resolveResumeTarget).toHaveBeenCalledWith({
      leadId: "lead-1",
      sessionId: null,
    });
  });

  it("sends to=bank to the bank statements page", async () => {
    resolveResumeTarget.mockResolvedValue("tok-1");
    const body = new FormData();
    body.set("leadId", LEAD_ID);
    body.set("to", "bank");
    const response = await POST(
      new Request("https://quibo.co.uk/upload/resume", {
        method: "POST",
        body,
      }),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toContain("/upload/tok-1/bank");
  });

  // An ALLOW-LIST, not a pass-through. A client-supplied destination would be an
  // open redirect, so anything unrecognised must land on the default page rather
  // than anywhere it asked for.
  it("falls back to the upload page for an unrecognised destination", async () => {
    resolveResumeTarget.mockResolvedValue("tok-1");
    const body = new FormData();
    body.set("leadId", LEAD_ID);
    body.set("to", "https://evil.example/steal");
    const response = await POST(
      new Request("https://quibo.co.uk/upload/resume", {
        method: "POST",
        body,
      }),
    );
    expect(response.status).toBe(303);
    const location = response.headers.get("location") ?? "";
    expect(location).toContain("/upload/tok-1");
    expect(location).not.toContain("evil.example");
    expect(location).not.toContain("/bank");
  });
});
