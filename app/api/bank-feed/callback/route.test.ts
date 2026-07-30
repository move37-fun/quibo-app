import { afterEach, describe, expect, it, vi } from "vitest";

// Provider and env are mocked via getters over hoisted state; the STORE stays real (the
// in-memory stub) so the replay guard is exercised for real rather than asserted against a
// fake. `calls` records what the provider was asked to do, which is how we assert that a
// rejected callback never reaches the token exchange.
const state = vi.hoisted(() => ({
  provider: null as unknown,
  calls: [] as string[],
  failExchange: false,
}));

vi.mock("@/lib/bank-feed/provider", () => ({
  getBankFeedProviderForRoutes: () => state.provider,
}));

vi.mock("@/lib/env", () => ({
  readEnv: (key: string) =>
    key === "BASE_URL" ? "http://localhost:3000" : undefined,
}));

import { memoryBankFeedStore } from "@/lib/bank-feed/store";
import { GET } from "./route";

/** A provider that records what it was asked and returns one account + one transaction. */
const fakeProvider = {
  id: "truelayer",
  beginAuth: async () => ({ url: "https://auth.truelayer-sandbox.com/" }),
  // Mirrors the real TrueLayer provider: it REQUIRES a `code` and throws without
  // one. The route no longer checks that itself (Plaid's callback carries no code),
  // so the "no credential ⇒ no connection" guarantee now lives here — and the fake
  // has to enforce it or the test below would prove nothing.
  completeAuth: async ({ code }: { code?: string }) => {
    state.calls.push("completeAuth");
    if (!code) throw new Error("no authorization code");
    if (state.failExchange) throw new Error("boom: token bad");
    return { accessToken: "tl-access-token", expiresInSeconds: 3600 };
  },
  teardown: async () => {
    state.calls.push("teardown");
  },
  listAccounts: async () => {
    state.calls.push("listAccounts");
    return [{ id: "acc-1", displayName: "Current", currency: "GBP" }];
  },
  listTransactions: async () => {
    state.calls.push("listTransactions");
    return [
      {
        id: "t-1",
        accountId: "acc-1",
        timestamp: "2025-06-01T09:00:00Z",
        description: "SCREWFIX",
        amount: -42.5,
        currency: "GBP",
      },
    ];
  },
};

/** Mint a link and start a connection, returning the freshly issued OAuth state. */
async function issuedState(): Promise<string> {
  const link = await memoryBankFeedStore.createConnectLink(
    crypto.randomUUID(),
    "truelayer",
  );
  const token = (link.link as string).split("/connect/")[1];
  const started = await memoryBankFeedStore.startConnection(token);
  return started.state as string;
}

const callback = (qs: string) =>
  GET(new Request(`http://localhost:3000/api/bank-feed/callback?${qs}`));

/** The `status` a redirect Location carries. */
function redirectStatus(res: Response): string | null {
  const location = res.headers.get("location");
  return location ? new URL(location).searchParams.get("status") : null;
}

afterEach(() => {
  state.provider = null;
  state.calls = [];
  state.failExchange = false;
});

describe("GET /api/bank-feed/callback — the gate", () => {
  it("404s while the bank feed is off", async () => {
    state.provider = null;
    const res = await callback("code=c&state=s");
    expect(res.status).toBe(404);
  });
});

describe("GET /api/bank-feed/callback — happy path", () => {
  it("exchanges, pulls and redirects to status=connected", async () => {
    state.provider = fakeProvider;
    const res = await callback(`code=the-code&state=${await issuedState()}`);
    expect(res.status).toBe(302);
    expect(redirectStatus(res)).toBe("connected");
    // teardown runs last, on the success path too — Plaid's Item stays live and
    // billable until it is removed, so the pull is not finished without it.
    expect(state.calls).toEqual([
      "completeAuth",
      "listAccounts",
      "listTransactions",
      "teardown",
    ]);
  });
});

describe("GET /api/bank-feed/callback — the replay guard", () => {
  it("rejects a replayed state and never re-exchanges the code", async () => {
    state.provider = fakeProvider;
    const s = await issuedState();

    const first = await callback(`code=the-code&state=${s}`);
    expect(redirectStatus(first)).toBe("connected");

    state.calls = [];
    const replay = await callback(`code=the-code&state=${s}`);
    expect(redirectStatus(replay)).toBe("failed");
    // The whole point: a replay must not reach the provider at all.
    expect(state.calls).toEqual([]);
  });

  it("rejects a forged state without touching the provider", async () => {
    state.provider = fakeProvider;
    const res = await callback("code=the-code&state=forged");
    expect(redirectStatus(res)).toBe("failed");
    expect(state.calls).toEqual([]);
  });
});

describe("GET /api/bank-feed/callback — malformed and declined", () => {
  it("fails closed when the state is missing", async () => {
    state.provider = fakeProvider;
    expect(redirectStatus(await callback("code=the-code"))).toBe("failed");
    expect(state.calls).toEqual([]);
  });

  it("fails closed when a code-based provider gets no code", async () => {
    state.provider = fakeProvider;
    const res = await callback(`state=${await issuedState()}`);
    expect(redirectStatus(res)).toBe("failed");
    // The route DOES now reach the provider — it cannot know whether this provider
    // needs a code (Plaid does not). completeAuth refuses, and no token is ever
    // produced, so the connection still cannot complete. The guarantee is intact;
    // only the place that enforces it moved.
    expect(state.calls).toEqual(["completeAuth"]);
  });

  it("completes for a provider that returns no code, using the stored session ref", async () => {
    // Plaid's Hosted Link comes back with only our own `state`. If the route still
    // required a `code`, the whole Plaid flow would fail closed at the last step.
    state.provider = {
      ...fakeProvider,
      id: "plaid",
      completeAuth: async ({ sessionRef }: { sessionRef?: string }) => {
        state.calls.push("completeAuth");
        if (!sessionRef) throw new Error("no session ref");
        return { accessToken: "plaid-access-token", expiresInSeconds: 3600 };
      },
    };

    const link = await memoryBankFeedStore.createConnectLink(
      crypto.randomUUID(),
      "plaid",
    );
    const token = (link.link as string).split("/connect/")[1];
    const started = await memoryBankFeedStore.startConnection(token);
    await memoryBankFeedStore.attachProviderSession(
      started.state as string,
      "link-sandbox-abc",
    );

    const res = await callback(`state=${started.state}`);
    expect(redirectStatus(res)).toBe("connected");
    expect(state.calls).toEqual([
      "completeAuth",
      "listAccounts",
      "listTransactions",
      "teardown",
    ]);
  });

  it("handles the customer declining at their bank (provider error param)", async () => {
    state.provider = fakeProvider;
    const res = await callback("error=access_denied");
    expect(redirectStatus(res)).toBe("failed");
    expect(state.calls).toEqual([]);
  });

  it("does not consume the state when the provider reported an error", async () => {
    // A declined attempt must leave the link usable, so a retry needs no new link.
    state.provider = fakeProvider;
    const s = await issuedState();
    await callback("error=access_denied");
    expect(redirectStatus(await callback(`code=c&state=${s}`))).toBe(
      "connected",
    );
  });
});

describe("GET /api/bank-feed/callback — provider failure", () => {
  it("redirects to status=failed when the token exchange throws", async () => {
    state.provider = fakeProvider;
    state.failExchange = true;
    const res = await callback(`code=the-code&state=${await issuedState()}`);
    expect(redirectStatus(res)).toBe("failed");
  });

  it("never leaks the provider's message into the redirect", async () => {
    state.provider = fakeProvider;
    state.failExchange = true;
    const res = await callback(`code=the-code&state=${await issuedState()}`);
    expect(res.headers.get("location")).not.toContain("boom");
  });
});

describe("GET /api/bank-feed/callback — logging hygiene", () => {
  it("never logs the access token or the authorization code", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    state.provider = fakeProvider;
    await callback(`code=super-secret-code&state=${await issuedState()}`);

    const logged = JSON.stringify([
      ...info.mock.calls,
      ...warn.mock.calls,
      ...error.mock.calls,
    ]);
    expect(logged).not.toContain("tl-access-token");
    expect(logged).not.toContain("super-secret-code");
    expect(logged).not.toContain("SCREWFIX");

    info.mockRestore();
    warn.mockRestore();
    error.mockRestore();
  });
});
