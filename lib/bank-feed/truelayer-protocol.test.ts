import { describe, expect, it } from "vitest";
import {
  accountsUrl,
  apiHost,
  authHost,
  BANK_FEED_CALLBACK_PATH,
  bankFeedRedirectUri,
  buildAuthUrl,
  lookbackWindow,
  mapAccounts,
  mapTransactions,
  providerFilter,
  TRUELAYER_SCOPES,
  tokenUrl,
  transactionsUrl,
} from "./truelayer-protocol";

describe("bankFeedRedirectUri", () => {
  it("appends the callback path to an origin", () => {
    expect(bankFeedRedirectUri("http://localhost:3000")).toBe(
      "http://localhost:3000/api/bank-feed/callback",
    );
  });

  it("does not double the slash when the origin has a trailing one", () => {
    expect(bankFeedRedirectUri("https://quibo.co.uk/")).toBe(
      "https://quibo.co.uk/api/bank-feed/callback",
    );
  });

  it("uses the shared path constant, so consent link and callback cannot drift", () => {
    expect(bankFeedRedirectUri("https://quibo.co.uk")).toContain(
      BANK_FEED_CALLBACK_PATH,
    );
  });
});

describe("hosts", () => {
  it("targets the sandbox hosts when sandbox is true", () => {
    expect(authHost(true)).toBe("https://auth.truelayer-sandbox.com");
    expect(apiHost(true)).toBe("https://api.truelayer-sandbox.com");
  });

  it("targets the live hosts when sandbox is false", () => {
    expect(authHost(false)).toBe("https://auth.truelayer.com");
    expect(apiHost(false)).toBe("https://api.truelayer.com");
  });
});

describe("TRUELAYER_SCOPES", () => {
  it("requests the two scopes the data calls need", () => {
    expect(TRUELAYER_SCOPES).toContain("accounts");
    expect(TRUELAYER_SCOPES).toContain("transactions");
  });

  it("does NOT request offline_access — Quibo does one attended pull, never background refresh", () => {
    expect(TRUELAYER_SCOPES).not.toContain("offline_access");
  });
});

describe("providerFilter", () => {
  it("uses the mock bank in sandbox", () => {
    expect(providerFilter(true)).toBe("uk-cs-mock");
  });

  it("requests both UK provider sets when live", () => {
    expect(providerFilter(false)).toContain("uk-ob-all");
    expect(providerFilter(false)).toContain("uk-oauth-all");
  });
});

describe("buildAuthUrl", () => {
  const params = {
    clientId: "quibo-test-id",
    redirectUri: "https://quibo.co.uk/api/bank-feed/callback",
    state: "state-abc-123",
    sandbox: true,
  };

  it("builds an authorization-code consent URL on the right host", () => {
    const url = new URL(buildAuthUrl(params));
    expect(url.origin).toBe("https://auth.truelayer-sandbox.com");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("client_id")).toBe("quibo-test-id");
  });

  it("round-trips the state so the callback can verify it (CSRF defence)", () => {
    const url = new URL(buildAuthUrl(params));
    expect(url.searchParams.get("state")).toBe("state-abc-123");
  });

  it("passes the redirect URI through unmangled once decoded", () => {
    const url = new URL(buildAuthUrl(params));
    expect(url.searchParams.get("redirect_uri")).toBe(
      "https://quibo.co.uk/api/bank-feed/callback",
    );
  });

  it("sends scopes space-separated, as OAuth requires", () => {
    const url = new URL(buildAuthUrl(params));
    expect(url.searchParams.get("scope")).toBe("info accounts transactions");
  });

  it("never leaks a client secret into the URL", () => {
    expect(buildAuthUrl(params)).not.toContain("secret");
  });
});

describe("endpoint builders", () => {
  it("points the token exchange at /connect/token", () => {
    expect(tokenUrl(true)).toBe(
      "https://auth.truelayer-sandbox.com/connect/token",
    );
  });

  it("uses the Data API v1 accounts path, not the Signup+ identity product", () => {
    expect(accountsUrl(false)).toBe(
      "https://api.truelayer.com/data/v1/accounts",
    );
    expect(accountsUrl(false)).not.toContain("signup-plus");
  });

  it("scopes transactions to the account and the window", () => {
    const url = new URL(
      transactionsUrl(false, "acc-1", {
        from: new Date("2025-04-06T00:00:00.000Z"),
        to: new Date("2026-04-05T00:00:00.000Z"),
      }),
    );
    expect(url.pathname).toBe("/data/v1/accounts/acc-1/transactions");
    expect(url.searchParams.get("from")).toBe("2025-04-06T00:00:00.000Z");
    expect(url.searchParams.get("to")).toBe("2026-04-05T00:00:00.000Z");
  });

  it("escapes an account id so it cannot break out of the path", () => {
    const url = transactionsUrl(false, "acc/../evil", {
      from: new Date("2025-01-01T00:00:00.000Z"),
      to: new Date("2025-02-01T00:00:00.000Z"),
    });
    expect(url).toContain("acc%2F..%2Fevil");
    expect(new URL(url).pathname).toBe(
      "/data/v1/accounts/acc%2F..%2Fevil/transactions",
    );
  });
});

describe("lookbackWindow", () => {
  it("spans the configured number of months back from now", () => {
    const now = new Date("2027-01-15T12:00:00.000Z");
    const { from, to } = lookbackWindow(now, 24);
    expect(to.toISOString()).toBe("2027-01-15T12:00:00.000Z");
    expect(from.toISOString()).toBe("2025-01-15T12:00:00.000Z");
  });

  it("reaches back past the start of tax year 2025/26 for a January 2027 filing", () => {
    const { from } = lookbackWindow(new Date("2027-01-31T00:00:00.000Z"), 24);
    // 6 April 2025 is the start of tax year 2025/26 — the window must precede it.
    expect(from.getTime()).toBeLessThan(
      new Date("2025-04-06T00:00:00.000Z").getTime(),
    );
  });

  it("clamps the day instead of rolling into the next month", () => {
    // 31 August minus 6 months is 28/29 February, which does not exist as "31".
    // Naive month arithmetic would roll forward into March.
    const { from } = lookbackWindow(new Date("2027-08-31T00:00:00.000Z"), 6);
    expect(from.getUTCMonth()).toBe(1); // February, not March
    expect(from.getUTCDate()).toBe(28);
  });

  it("handles a leap-year February when clamping", () => {
    const { from } = lookbackWindow(new Date("2028-08-31T00:00:00.000Z"), 6);
    expect(from.getUTCMonth()).toBe(1);
    expect(from.getUTCDate()).toBe(29);
  });

  it("does not mutate the date it was given", () => {
    const now = new Date("2027-01-15T12:00:00.000Z");
    lookbackWindow(now, 24);
    expect(now.toISOString()).toBe("2027-01-15T12:00:00.000Z");
  });
});

describe("mapAccounts", () => {
  it("maps the fields the domain needs", () => {
    const accounts = mapAccounts({
      results: [
        {
          account_id: "acc-1",
          display_name: "Current Account",
          currency: "GBP",
          provider: { display_name: "Monzo" },
        },
      ],
    });
    expect(accounts).toEqual([
      {
        id: "acc-1",
        displayName: "Current Account",
        currency: "GBP",
        providerName: "Monzo",
      },
    ]);
  });

  it("drops an account with no id — it cannot be addressed for transactions", () => {
    expect(mapAccounts({ results: [{ display_name: "Orphan" }] })).toEqual([]);
  });

  it("returns an empty list for a null or empty payload rather than throwing", () => {
    expect(mapAccounts(null)).toEqual([]);
    expect(mapAccounts({})).toEqual([]);
  });
});

describe("mapTransactions", () => {
  it("preserves the sign of an amount — negative is money out", () => {
    const [tx] = mapTransactions(
      {
        results: [
          {
            transaction_id: "t-1",
            timestamp: "2025-06-01T09:00:00Z",
            description: "SCREWFIX",
            amount: -42.5,
            currency: "GBP",
            merchant_name: "Screwfix",
            transaction_category: "SHOPPING",
          },
        ],
      },
      "acc-1",
    );
    expect(tx.amount).toBe(-42.5);
    expect(tx.accountId).toBe("acc-1");
    expect(tx.merchantName).toBe("Screwfix");
    expect(tx.providerCategory).toBe("SHOPPING");
  });

  it("keeps a zero amount — it is a real value, not a missing one", () => {
    const mapped = mapTransactions(
      { results: [{ transaction_id: "t-0", amount: 0 }] },
      "acc-1",
    );
    expect(mapped).toHaveLength(1);
    expect(mapped[0].amount).toBe(0);
  });

  it("drops a transaction with no amount rather than coercing it to 0", () => {
    // A silent 0 would understate expenses in a figure a tax return is built on.
    expect(
      mapTransactions(
        { results: [{ transaction_id: "t-2", description: "No amount" }] },
        "acc-1",
      ),
    ).toEqual([]);
  });

  it("drops a transaction with no id", () => {
    expect(mapTransactions({ results: [{ amount: 10 }] }, "acc-1")).toEqual([]);
  });

  it("returns an empty list for a null payload rather than throwing", () => {
    expect(mapTransactions(null, "acc-1")).toEqual([]);
  });
});
