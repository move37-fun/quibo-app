import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// vi.mock calls are hoisted above this file's own top-level statements, so importing
// "./route" below pulls in the mocked "@/lib/upload/resume-target" and runs this
// factory BEFORE a plain `const resolveResumeTarget = vi.fn()` on the next line would
// have executed (ESM evaluates a module's imports before its own body): that ordering
// throws a TDZ ReferenceError. vi.hoisted ties the declaration to the same hoist point
// as the vi.mock calls, so it is already initialised when the factory runs.
const { resolveResumeTarget } = vi.hoisted(() => ({
  resolveResumeTarget: vi.fn(),
}));
vi.mock("@/lib/upload/resume-target", () => ({ resolveResumeTarget }));

// Mutable per-test so one case can drop the qb_sid cookie without a second mock setup.
// Defaults to a present cookie; the "no cookie" test below swaps `get` to return
// undefined, matching Headers/RequestCookies' real "not present" shape.
const cookieJar = vi.hoisted(() => ({
  get: (_name: string) => ({ value: "sid-1" }) as { value: string } | undefined,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => cookieJar.get(name) }),
}));

import { POST } from "./route";

const post = (body: unknown) =>
  POST(
    new Request("https://example.test/api/upload/resume-target", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );

describe("POST /api/upload/resume-target", () => {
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

  it("answers hasToken true when a token resolves", async () => {
    resolveResumeTarget.mockResolvedValue("tok_abc");
    const res = await post({ leadId: "lead-1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ hasToken: true });
  });

  it("calls the resolver with the body's leadId and the qb_sid cookie value, never the client's own sessionId", async () => {
    // The pair proof is the whole security model: sessionId must come from the cookie
    // jar, never from anything the client sent in the body. A mock that only checks
    // the response would pass even if the route read sessionId off `body.sessionId`,
    // which would let a forged body impersonate any session.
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

  it("never puts the token in the body", async () => {
    resolveResumeTarget.mockResolvedValue("tok_abc");
    expect(
      JSON.stringify(await (await post({ leadId: "lead-1" })).json()),
    ).not.toContain("tok_abc");
  });

  it("answers hasToken false when nothing resolves", async () => {
    resolveResumeTarget.mockResolvedValue(null);
    expect(await (await post({ leadId: "lead-1" })).json()).toEqual({
      hasToken: false,
    });
  });

  it("answers hasToken false for an unparsable body, with the same 200", async () => {
    resolveResumeTarget.mockResolvedValue(null);
    const res = await POST(
      new Request("https://example.test/api/upload/resume-target", {
        method: "POST",
        body: "not json",
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ hasToken: false });
  });
});
