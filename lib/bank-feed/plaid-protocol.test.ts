import { describe, expect, it } from "vitest";
import { OAUTH_STATE_TTL_MINUTES } from "@/config/bank-feed";
import {
  completionRedirectUri,
  daysRequested,
  linkTokenRequest,
  mapAccounts,
  mapTransactions,
  PLAID_MAX_DAYS_REQUESTED,
  type PlaidTransaction,
  toPlaidDate,
} from "./plaid-protocol";

describe("daysRequested", () => {
  it("asks for the full 24-month lookback, in days", () => {
    // 24 months is what a late-filed claim needs; 730 is Plaid's ceiling. That the
    // requirement fits at all is the thing being pinned here.
    expect(daysRequested(24)).toBe(730);
  });

  it("never exceeds Plaid's ceiling, even if the lookback grows", () => {
    // Fixed at Item creation and not raisable, so an over-ask is harmless while an
    // over-the-limit request would be rejected outright.
    expect(daysRequested(36)).toBe(PLAID_MAX_DAYS_REQUESTED);
    expect(daysRequested(120)).toBe(PLAID_MAX_DAYS_REQUESTED);
  });
});

describe("completionRedirectUri", () => {
  it("carries our CSRF state back on the redirect", () => {
    const uri = completionRedirectUri(
      "https://quibo.co.uk/api/bank-feed/callback",
      "nonce-123",
    );
    expect(new URL(uri).searchParams.get("state")).toBe("nonce-123");
  });

  it("does not duplicate a state already on the URI", () => {
    const uri = completionRedirectUri(
      "https://quibo.co.uk/api/bank-feed/callback?state=stale",
      "fresh",
    );
    expect(new URL(uri).searchParams.getAll("state")).toEqual(["fresh"]);
  });
});

describe("linkTokenRequest", () => {
  const body = linkTokenRequest({
    clientId: "cid",
    clientSecret: "sec",
    clientUserId: "nonce-123",
    redirectUri: "https://quibo.co.uk/api/bank-feed/callback",
    state: "nonce-123",
  });

  it("requests UK transactions with the full history depth", () => {
    expect(body.country_codes).toEqual(["GB"]);
    expect(body.products).toEqual(["transactions"]);
    expect(body.transactions).toEqual({ days_requested: 730 });
  });

  it("expires the hosted URL with the OAuth state, not after it", () => {
    // A hosted URL outliving its state would let a customer finish consent only for
    // the callback to reject them — and leave a Plaid Item created for nothing.
    const hosted = body.hosted_link as { url_lifetime_seconds: number };
    expect(hosted.url_lifetime_seconds).toBe(OAUTH_STATE_TTL_MINUTES * 60);
  });
});

describe("toPlaidDate", () => {
  it("emits a bare YYYY-MM-DD, which is what Plaid accepts", () => {
    expect(toPlaidDate(new Date("2025-04-06T23:30:00Z"))).toBe("2025-04-06");
  });
});

describe("mapAccounts", () => {
  it("prefers the official name and attaches the institution", () => {
    expect(
      mapAccounts(
        [
          {
            account_id: "acc-1",
            name: "Current",
            official_name: "Everyday Current Account",
            balances: { iso_currency_code: "GBP" },
          },
        ],
        "Monzo",
      ),
    ).toEqual([
      {
        id: "acc-1",
        displayName: "Everyday Current Account",
        currency: "GBP",
        providerName: "Monzo",
      },
    ]);
  });

  it("drops an account with no id, which could never be addressed", () => {
    expect(mapAccounts([{ name: "Orphan" }])).toEqual([]);
  });

  it("survives a null payload", () => {
    expect(mapAccounts(null)).toEqual([]);
    expect(mapAccounts(undefined)).toEqual([]);
  });
});

describe("mapTransactions", () => {
  const txn = (over: Partial<PlaidTransaction> = {}): PlaidTransaction => ({
    transaction_id: "t-1",
    amount: 42.5,
    iso_currency_code: "GBP",
    date: "2025-06-01",
    name: "SCREWFIX",
    ...over,
  });

  it("INVERTS the sign: Plaid's positive spend becomes a negative amount", () => {
    // The single most dangerous mapping in this file. Plaid reports money out as
    // positive; this codebase reports money out as negative. Copying the field
    // through would turn every expense on a tax return into income.
    expect(mapTransactions([txn({ amount: 42.5 })], "acc-1")[0].amount).toBe(
      -42.5,
    );
  });

  it("INVERTS the sign for money in too", () => {
    expect(mapTransactions([txn({ amount: -1200 })], "acc-1")[0].amount).toBe(
      1200,
    );
  });

  it("drops pending transactions so a settled duplicate cannot double-count", () => {
    // Plaid re-issues a settled transaction under a DIFFERENT transaction_id, so the
    // (connection_id, provider_transaction_id) unique index would not catch the pair.
    const mapped = mapTransactions(
      [
        txn({ transaction_id: "settled", pending: false }),
        txn({ transaction_id: "pending", pending: true }),
      ],
      "acc-1",
    );
    expect(mapped.map((t) => t.id)).toEqual(["settled"]);
  });

  it("drops entries with no id or no amount rather than treating them as zero", () => {
    expect(
      mapTransactions(
        [
          txn({ transaction_id: undefined }),
          txn({ transaction_id: "t-2", amount: undefined }),
        ],
        "acc-1",
      ),
    ).toEqual([]);
  });

  it("prefers a full datetime, falling back to an explicit UTC instant", () => {
    expect(
      mapTransactions([txn({ datetime: "2025-06-01T09:30:00Z" })], "acc-1")[0]
        .timestamp,
    ).toBe("2025-06-01T09:30:00Z");
    // A bare day is made unambiguous here rather than left to be coerced downstream.
    expect(
      mapTransactions([txn({ datetime: null, date: "2025-06-01" })], "acc-1")[0]
        .timestamp,
    ).toBe("2025-06-01T00:00:00Z");
  });

  it("carries the category through as advisory only", () => {
    expect(
      mapTransactions(
        [txn({ personal_finance_category: { primary: "HOME_IMPROVEMENT" } })],
        "acc-1",
      )[0].providerCategory,
    ).toBe("HOME_IMPROVEMENT");
  });

  it("stamps the account id the caller asked for", () => {
    expect(mapTransactions([txn()], "acc-9")[0].accountId).toBe("acc-9");
  });

  it("falls back to GBP when Plaid reports no currency", () => {
    expect(
      mapTransactions(
        [txn({ iso_currency_code: null, unofficial_currency_code: null })],
        "acc-1",
      )[0].currency,
    ).toBe("GBP");
  });
});
