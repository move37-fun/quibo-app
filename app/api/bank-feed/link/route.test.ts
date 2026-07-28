import { afterEach, describe, expect, it, vi } from "vitest";

// The route's behaviour hinges on two things: whether a provider is configured (the
// BANK_FEED_ENABLED gate) and the ops bearer secret. Both are mocked via getters over
// hoisted state so the route — which reads the live import binding at call time — sees the
// current test's values without a module re-import. The store stays REAL (the in-memory
// stub), so this exercises the route's gating and auth, not the already-tested store.
const state = vi.hoisted(() => ({
  provider: null as unknown,
  opsToken: undefined as string | undefined,
}));

vi.mock("@/lib/bank-feed/provider", () => ({
  getBankFeedProviderForRoutes: () => state.provider,
}));

vi.mock("@/lib/env", () => ({
  readEnv: (key: string) =>
    key === "CIS_OPS_TOKEN" ? state.opsToken : undefined,
}));

import { POST } from "./route";

/** A stand-in provider — the link route never calls it, it only checks it exists. */
const fakeProvider = { id: "truelayer" };

function post(body: unknown, authorization?: string): Request {
  return new Request("http://localhost/api/bank-feed/link", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(authorization ? { authorization } : {}),
    },
    body: JSON.stringify(body),
  });
}

afterEach(() => {
  state.provider = null;
  state.opsToken = undefined;
});

describe("POST /api/bank-feed/link — the gate", () => {
  it("404s while the bank feed is off, even with a correct bearer", async () => {
    state.provider = null;
    state.opsToken = "s3cret";
    const res = await POST(post({ lead_id: "lead-1" }, "Bearer s3cret"));
    // 404 not 401: while gated off the endpoint should look absent, not merely locked.
    expect(res.status).toBe(404);
  });
});

describe("POST /api/bank-feed/link — the ops guard", () => {
  it("401s when no bearer is presented", async () => {
    state.provider = fakeProvider;
    state.opsToken = "s3cret";
    expect((await POST(post({ lead_id: "lead-1" }))).status).toBe(401);
  });

  it("401s on a wrong bearer", async () => {
    state.provider = fakeProvider;
    state.opsToken = "s3cret";
    const res = await POST(post({ lead_id: "lead-1" }, "Bearer wrong!"));
    expect(res.status).toBe(401);
  });

  it("401s when CIS_OPS_TOKEN is unset — unset means LOCKED, not open", async () => {
    state.provider = fakeProvider;
    state.opsToken = undefined;
    const res = await POST(post({ lead_id: "lead-1" }, "Bearer anything"));
    expect(res.status).toBe(401);
  });

  it("does not mint a link on an unauthorised call", async () => {
    state.provider = fakeProvider;
    state.opsToken = "s3cret";
    const res = await POST(post({ lead_id: "lead-1" }, "Bearer wrong!"));
    const json = (await res.json()) as { link?: string };
    expect(json.link).toBeUndefined();
  });
});

describe("POST /api/bank-feed/link — validation", () => {
  it("400s on a missing lead_id", async () => {
    state.provider = fakeProvider;
    state.opsToken = "s3cret";
    expect((await POST(post({}, "Bearer s3cret"))).status).toBe(400);
  });

  it("400s on a blank lead_id", async () => {
    state.provider = fakeProvider;
    state.opsToken = "s3cret";
    const res = await POST(post({ lead_id: "   " }, "Bearer s3cret"));
    expect(res.status).toBe(400);
  });

  it("400s on a malformed body", async () => {
    state.provider = fakeProvider;
    state.opsToken = "s3cret";
    const res = await POST(
      new Request("http://localhost/api/bank-feed/link", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          authorization: "Bearer s3cret",
        },
        body: "not json",
      }),
    );
    expect(res.status).toBe(400);
  });
});

describe("POST /api/bank-feed/link — happy path", () => {
  it("201s with a /connect/<token> link for a valid authorised call", async () => {
    state.provider = fakeProvider;
    state.opsToken = "s3cret";
    const res = await POST(post({ lead_id: "lead-1" }, "Bearer s3cret"));
    expect(res.status).toBe(201);
    const json = (await res.json()) as { ok: boolean; link: string };
    expect(json.ok).toBe(true);
    expect(json.link).toContain("/connect/");
  });
});
