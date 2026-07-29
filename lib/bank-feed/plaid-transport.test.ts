import { afterEach, describe, expect, it, vi } from "vitest";
import { isTransactionsNotReady } from "./errors";
import {
  createHostedLink,
  exchangePublicToken,
  fetchAccounts,
  fetchPublicToken,
  fetchTransactions,
  removeItem,
} from "./plaid-transport";

const CREDS = { clientId: "cid", clientSecret: "super-secret", sandbox: true };
const WINDOW = { from: new Date("2024-06-01"), to: new Date("2026-06-01") };

/** Queue responses; each fetch call takes the next one and records the request. */
function stubFetch(responses: Array<{ status?: number; body: unknown }>): {
  calls: Array<{ url: string; body: Record<string, unknown> }>;
} {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  let i = 0;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(init.body as string) });
    const next = responses[Math.min(i, responses.length - 1)];
    i += 1;
    return {
      ok: (next.status ?? 200) < 400,
      status: next.status ?? 200,
      json: async () => next.body,
    } as Response;
  });
  return { calls };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createHostedLink", () => {
  it("returns the hosted URL and the link token that recovers the session", async () => {
    stubFetch([
      {
        body: {
          hosted_link_url: "https://secure.plaid.com/link/abc",
          link_token: "link-1",
        },
      },
    ]);
    await expect(
      createHostedLink({
        ...CREDS,
        clientUserId: "n",
        redirectUri: "https://q/cb",
        state: "n",
      }),
    ).resolves.toEqual({
      url: "https://secure.plaid.com/link/abc",
      linkToken: "link-1",
    });
  });

  it("targets the sandbox host when sandbox is true", async () => {
    const { calls } = stubFetch([
      { body: { hosted_link_url: "u", link_token: "t" } },
    ]);
    await createHostedLink({
      ...CREDS,
      clientUserId: "n",
      redirectUri: "https://q/cb",
      state: "n",
    });
    expect(calls[0].url).toBe("https://sandbox.plaid.com/link/token/create");
  });

  it("targets production only when sandbox is false", async () => {
    const { calls } = stubFetch([
      { body: { hosted_link_url: "u", link_token: "t" } },
    ]);
    await createHostedLink({
      ...CREDS,
      sandbox: false,
      clientUserId: "n",
      redirectUri: "https://q/cb",
      state: "n",
    });
    expect(calls[0].url).toBe("https://production.plaid.com/link/token/create");
  });

  it("throws when Plaid returns no hosted link", async () => {
    stubFetch([{ body: { link_token: "t" } }]);
    await expect(
      createHostedLink({
        ...CREDS,
        clientUserId: "n",
        redirectUri: "https://q/cb",
        state: "n",
      }),
    ).rejects.toThrow(/hosted link/i);
  });
});

describe("fetchPublicToken", () => {
  it("reads the public token out of a finished session", async () => {
    stubFetch([
      {
        body: {
          link_sessions: [
            { results: { item_add_results: [{ public_token: "public-1" }] } },
          ],
        },
      },
    ]);
    await expect(
      fetchPublicToken({ ...CREDS, linkToken: "link-1" }),
    ).resolves.toBe("public-1");
  });

  it("throws when the customer abandoned the hosted flow", async () => {
    // No item_add_results => nothing was linked. Must not resolve to undefined and
    // proceed into a token exchange with a blank token.
    stubFetch([{ body: { link_sessions: [{ results: {} }] } }]);
    await expect(
      fetchPublicToken({ ...CREDS, linkToken: "link-1" }),
    ).rejects.toThrow(/did not complete/i);
  });
});

describe("exchangePublicToken", () => {
  it("returns the access token", async () => {
    stubFetch([{ body: { access_token: "access-1" } }]);
    await expect(
      exchangePublicToken({ ...CREDS, publicToken: "public-1" }),
    ).resolves.toEqual({ accessToken: "access-1", expiresInSeconds: 0 });
  });
});

describe("fetchAccounts", () => {
  it("maps accounts and attaches the institution name", async () => {
    stubFetch([
      {
        body: {
          accounts: [
            {
              account_id: "acc-1",
              name: "Current",
              balances: { iso_currency_code: "GBP" },
            },
          ],
          item: { institution_name: "Starling" },
        },
      },
    ]);
    const accounts = await fetchAccounts(true, "cid", "sec", "access-1");
    expect(accounts).toEqual([
      {
        id: "acc-1",
        displayName: "Current",
        currency: "GBP",
        providerName: "Starling",
      },
    ]);
  });
});

describe("fetchTransactions", () => {
  const page = (ids: string[], total: number) => ({
    body: {
      transactions: ids.map((id) => ({
        transaction_id: id,
        amount: 10,
        iso_currency_code: "GBP",
        date: "2025-06-01",
        name: "SCREWFIX",
      })),
      total_transactions: total,
    },
  });

  it("pages until every transaction is read", async () => {
    // Never capped: dropping transactions would understate the expenses a tax
    // return is built on.
    const { calls } = stubFetch([page(["a", "b"], 3), page(["c"], 3)]);
    const txns = await fetchTransactions(
      true,
      "cid",
      "sec",
      "tok",
      "acc-1",
      WINDOW,
    );
    expect(txns.map((t) => t.id)).toEqual(["a", "b", "c"]);
    expect((calls[1].body.options as { offset: number }).offset).toBe(2);
  });

  it("stops when a page comes back empty, even if the total disagrees", async () => {
    // Guards against spinning forever on a provider that reports a total it never serves.
    stubFetch([page([], 99)]);
    await expect(
      fetchTransactions(true, "cid", "sec", "tok", "acc-1", WINDOW),
    ).resolves.toEqual([]);
  });

  it("waits out PRODUCT_NOT_READY and succeeds on a later attempt", async () => {
    stubFetch([
      { status: 400, body: { error_code: "PRODUCT_NOT_READY" } },
      { status: 400, body: { error_code: "PRODUCT_NOT_READY" } },
      page(["a"], 1),
    ]);
    const txns = await fetchTransactions(
      true,
      "cid",
      "sec",
      "tok",
      "acc-1",
      WINDOW,
      { maxAttempts: 5, delayMs: 0 },
    );
    expect(txns.map((t) => t.id)).toEqual(["a"]);
  });

  it("raises TransactionsNotReadyError once the wait is exhausted", async () => {
    stubFetch([{ status: 400, body: { error_code: "PRODUCT_NOT_READY" } }]);
    const error = await fetchTransactions(
      true,
      "cid",
      "sec",
      "tok",
      "acc-1",
      WINDOW,
      { maxAttempts: 3, delayMs: 0 },
    ).catch((e) => e);
    // Distinct from a generic failure so the callback records
    // `transactions_not_ready` and ops re-mint a link instead of debugging.
    expect(isTransactionsNotReady(error)).toBe(true);
  });

  it("does NOT retry a genuine error", async () => {
    stubFetch([{ status: 400, body: { error_code: "INVALID_ACCESS_TOKEN" } }]);
    const error = await fetchTransactions(
      true,
      "cid",
      "sec",
      "tok",
      "acc-1",
      WINDOW,
      { maxAttempts: 3, delayMs: 0 },
    ).catch((e) => e);
    expect(isTransactionsNotReady(error)).toBe(false);
    expect((error as Error).message).toContain("INVALID_ACCESS_TOKEN");
  });

  it("inverts the sign end to end, so spend lands negative", async () => {
    stubFetch([page(["a"], 1)]);
    const txns = await fetchTransactions(
      true,
      "cid",
      "sec",
      "tok",
      "acc-1",
      WINDOW,
    );
    expect(txns[0].amount).toBe(-10);
  });
});

describe("removeItem", () => {
  it("calls /item/remove so the consent does not outlive the pull", async () => {
    const { calls } = stubFetch([{ body: { removed: true } }]);
    await removeItem(true, "cid", "sec", "access-1");
    expect(calls[0].url).toBe("https://sandbox.plaid.com/item/remove");
  });
});

describe("error reporting", () => {
  it("never leaks the secret or the response body into a thrown message", async () => {
    stubFetch([
      {
        status: 400,
        body: {
          error_code: "INVALID_ACCESS_TOKEN",
          // The kind of thing that must not reach a log or an error string.
          display_message: "Account ending 4471 belonging to A. Subbie",
        },
      },
    ]);
    const thrown = await fetchAccounts(true, "cid", "super-secret", "tok").then(
      () => null,
      (e: Error) => e,
    );
    const message = thrown?.message ?? "";
    expect(message).toContain("INVALID_ACCESS_TOKEN");
    expect(message).not.toContain("super-secret");
    expect(message).not.toContain("4471");
    expect(message).not.toContain("Subbie");
  });
});
