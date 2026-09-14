import { describe, expect, it, vi } from "vitest";

// See app/api/upload/resume-target/route.test.ts for why this is vi.hoisted rather than
// a plain top-level const: importing "./route" below loads the mocked module before a
// plain const would have been assigned, and a bare reference in the factory hits a TDZ
// ReferenceError.
const { resolveResumeTarget } = vi.hoisted(() => ({
  resolveResumeTarget: vi.fn(),
}));
vi.mock("@/lib/upload/resume-target", () => ({ resolveResumeTarget }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "sid-1" }) }),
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
});
