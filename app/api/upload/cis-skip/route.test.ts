import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `recordCisSkip` is mocked, not exercised — its own properties (revocation,
 * first-stamp-wins, the earliest-across-tokens read) are tested where it lives
 * (lib/cis-documents/store.test.ts). What this file owns is the ROUTE's own
 * contract: non-enumeration and the token-only credential, mirroring
 * app/api/upload/sign-in-link/route.test.ts and app/api/upload/parse-status/route.test.ts.
 */
const h = vi.hoisted(() => ({
  store: { recordCisSkip: vi.fn() },
}));

vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => h.store,
}));

import { POST } from "./route";

function postJson(body: unknown): Request {
  return new Request("http://localhost/api/upload/cis-skip", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  // Happy-path default: the store resolves and records the skip.
  h.store.recordCisSkip.mockResolvedValue(true);
});

describe("POST /api/upload/cis-skip", () => {
  it("records the skip for a live token", async () => {
    const res = await POST(postJson({ token: "live" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(h.store.recordCisSkip).toHaveBeenCalledWith("live");
  });

  it("answers identically for an unknown token", async () => {
    h.store.recordCisSkip.mockResolvedValue(false);
    const res = await POST(postJson({ token: "nope" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("answers identically when the store write fails", async () => {
    h.store.recordCisSkip.mockResolvedValue(false);
    const res = await POST(postJson({ token: "live" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("400s on a body that is not JSON", async () => {
    const res = await POST(
      new Request("http://localhost/api/upload/cis-skip", {
        method: "POST",
        body: "{",
      }),
    );
    expect(res.status).toBe(400);
    // A malformed body never reaches the store at all.
    expect(h.store.recordCisSkip).not.toHaveBeenCalled();
  });

  it("never puts the token in the response body", async () => {
    const res = await POST(postJson({ token: "live" }));
    expect(JSON.stringify(await res.json())).not.toContain("live");
  });

  // The non-enumeration property extended to the missing-credential case: a
  // request naming no token at all must not be distinguishable from one naming
  // a token the store cannot resolve.
  it("answers identically for a request with no token, and never touches the store", async () => {
    const res = await POST(postJson({}));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(h.store.recordCisSkip).not.toHaveBeenCalled();
  });
});
