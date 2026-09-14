import { describe, expect, it, vi } from "vitest";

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
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "sid-1" }) }),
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
  it("answers hasToken true when a token resolves", async () => {
    resolveResumeTarget.mockResolvedValue("tok_abc");
    const res = await post({ leadId: "lead-1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ hasToken: true });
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
