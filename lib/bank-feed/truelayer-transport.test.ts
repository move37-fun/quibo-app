/**
 * Transport tests — the HTTP layer with `fetch` stubbed.
 *
 * These cover what the sandbox probe cannot assert on its own (error paths, and
 * that the secret never leaks into a thrown message), and what the probe would
 * only catch by making a real request (form encoding, bearer header, window
 * query parameters).
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  exchangeAuthorizationCode,
  fetchAccounts,
  fetchTransactions,
} from "./truelayer-transport";

/**
 * Stub global fetch with a canned response and capture the calls.
 *
 * The parameters are declared (rather than `async () => …`) so `mock.calls` is
 * typed as [url, init] and the assertions below need no casts.
 */
function stubFetch(status: number, body: unknown) {
  const spy = vi.fn(async (_url: string, _init?: RequestInit) =>
    Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    } as Response),
  );
  vi.stubGlobal("fetch", spy);
  return spy;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const CREDS = {
  sandbox: true as const,
  clientId: "sandbox-quibo-000000",
  clientSecret: "super-secret",
  code: "auth-code-123",
  redirectUri: "http://localhost:3000/api/bank-feed/callback",
};

describe("exchangeAuthorizationCode", () => {
  it("posts form-encoded credentials to the sandbox token endpoint", async () => {
    const spy = stubFetch(200, { access_token: "tok", expires_in: 3600 });

    const tokens = await exchangeAuthorizationCode(CREDS);

    expect(tokens).toEqual({
      accessToken: "tok",
      expiresInSeconds: 3600,
      refreshToken: undefined,
    });

    const [url, init] = spy.mock.calls[0];
    expect(url).toBe("https://auth.truelayer-sandbox.com/connect/token");
    expect(init?.method).toBe("POST");
    const body = new URLSearchParams(init?.body as string);
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("client_secret")).toBe("super-secret");
    // Must match the consent link byte-for-byte or TrueLayer rejects it.
    expect(body.get("redirect_uri")).toBe(CREDS.redirectUri);
  });

  it("defaults expiry to 0 rather than NaN when the provider omits expires_in", async () => {
    stubFetch(200, { access_token: "tok" });
    await expect(exchangeAuthorizationCode(CREDS)).resolves.toMatchObject({
      expiresInSeconds: 0,
    });
  });

  it("throws with the status and TrueLayer's error code — and never the secret", async () => {
    stubFetch(400, { error: "invalid_grant" });

    await expect(exchangeAuthorizationCode(CREDS)).rejects.toThrow(
      /400: invalid_grant/,
    );
    await expect(exchangeAuthorizationCode(CREDS)).rejects.not.toThrow(
      /super-secret/,
    );
  });

  it("throws when the response is 200 but carries no access token", async () => {
    stubFetch(200, { token_type: "Bearer" });
    await expect(exchangeAuthorizationCode(CREDS)).rejects.toThrow(
      /token exchange failed/,
    );
  });
});

describe("fetchAccounts", () => {
  it("sends the bearer token and maps the envelope", async () => {
    const spy = stubFetch(200, {
      results: [
        {
          account_id: "acc-1",
          display_name: "Current Account",
          currency: "GBP",
          provider: { display_name: "Mock Bank" },
        },
      ],
    });

    const accounts = await fetchAccounts(true, "tok");

    expect(accounts).toEqual([
      {
        id: "acc-1",
        displayName: "Current Account",
        currency: "GBP",
        providerName: "Mock Bank",
      },
    ]);

    const [url, init] = spy.mock.calls[0];
    expect(url).toBe("https://api.truelayer-sandbox.com/data/v1/accounts");
    const headers = init?.headers as Record<string, string> | undefined;
    expect(headers?.Authorization).toBe("Bearer tok");
  });

  it("surfaces a 403 (the shape of a missing `accounts` scope) as an error", async () => {
    stubFetch(403, { error: "access_denied" });
    await expect(fetchAccounts(true, "tok")).rejects.toThrow(
      /403: access_denied/,
    );
  });
});

describe("fetchTransactions", () => {
  it("passes the window as ISO timestamps and tags rows with the account id", async () => {
    const spy = stubFetch(200, {
      results: [
        {
          transaction_id: "tx-1",
          timestamp: "2026-01-02T00:00:00Z",
          description: "SCREWFIX",
          amount: -42.5,
          currency: "GBP",
        },
      ],
    });

    const txs = await fetchTransactions(true, "tok", "acc-1", {
      from: new Date("2024-08-01T00:00:00Z"),
      to: new Date("2026-08-01T00:00:00Z"),
    });

    expect(txs).toHaveLength(1);
    expect(txs[0]).toMatchObject({
      id: "tx-1",
      accountId: "acc-1",
      amount: -42.5,
    });

    const url = new URL(spy.mock.calls[0][0]);
    expect(url.pathname).toBe("/data/v1/accounts/acc-1/transactions");
    expect(url.searchParams.get("from")).toBe("2024-08-01T00:00:00.000Z");
    expect(url.searchParams.get("to")).toBe("2026-08-01T00:00:00.000Z");
  });
});
