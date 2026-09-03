import { describe, expect, it } from "vitest";
import { UPLOAD_TOKEN_TTL_HOURS } from "@/config/uploads";
import {
  areBankFeedRoutesEnabled,
  BANK_FEED_ENABLED,
  CONNECT_LINK_TTL_HOURS,
  isBankFeedEnabled,
  isSandbox,
  OAUTH_STATE_TTL_MINUTES,
  TRANSACTION_LOOKBACK_MONTHS,
} from "./bank-feed";

describe("BANK_FEED_ENABLED", () => {
  it("is OFF until TrueLayer confirms the data-recipient model and per-bank history depth", () => {
    // Guards the go-live gate the same way config/billing.test.ts guards
    // BILLING_ENABLED: flipping this must be deliberate, never incidental.
    expect(BANK_FEED_ENABLED).toBe(false);
  });
});

describe("isBankFeedEnabled", () => {
  it("is closed while the flag is off, even with credentials configured", () => {
    expect(isBankFeedEnabled(true)).toBe(false);
  });

  it("is closed when credentials are missing", () => {
    expect(isBankFeedEnabled(false)).toBe(false);
  });
});

describe("areBankFeedRoutesEnabled", () => {
  const base = { hasCredentials: true, sandbox: true, provingOverride: true };

  it("opens the routes for sandbox proving while the product gate is still off", () => {
    // Without this the whole flow is unprovable: every /api/bank-feed/* route
    // gates on BANK_FEED_ENABLED, which stays false pending TrueLayer sign-off.
    expect(areBankFeedRoutesEnabled(base)).toBe(true);
  });

  it("stays closed without credentials, whatever else is set", () => {
    expect(areBankFeedRoutesEnabled({ ...base, hasCredentials: false })).toBe(
      false,
    );
  });

  it("stays closed when the override is not set", () => {
    expect(areBankFeedRoutesEnabled({ ...base, provingOverride: false })).toBe(
      false,
    );
  });

  it("IGNORES the override against live TrueLayer — it must never reach real bank data", () => {
    expect(areBankFeedRoutesEnabled({ ...base, sandbox: false })).toBe(false);
  });

  it("is closed on a live environment with no override, i.e. production today", () => {
    expect(
      areBankFeedRoutesEnabled({
        hasCredentials: true,
        sandbox: false,
        provingOverride: false,
      }),
    ).toBe(false);
  });
});

describe("isSandbox", () => {
  it("accepts BOTH providers' words for the real environment", () => {
    // TrueLayer says "live", Plaid says "production". Recognising only one would
    // make PLAID_ENVIRONMENT="production" resolve to sandbox — safe, but it
    // presents as "my live credentials are rejected" and wastes an afternoon.
    expect(isSandbox("live")).toBe(false);
    expect(isSandbox("production")).toBe(false);
  });

  it("defaults to sandbox when unset, so a misconfiguration cannot reach real bank data", () => {
    expect(isSandbox(undefined)).toBe(true);
    expect(isSandbox(null)).toBe(true);
    expect(isSandbox("")).toBe(true);
  });

  it("treats an unrecognised value as sandbox rather than guessing", () => {
    // Case-sensitive on purpose: an exact match is the only opt-out, so a typo
    // fails towards the sandbox instead of towards real customer bank data.
    expect(isSandbox("LIVE")).toBe(true);
    expect(isSandbox("Production")).toBe(true);
    expect(isSandbox("prod")).toBe(true);
    expect(isSandbox("staging")).toBe(true);
  });
});

describe("TRANSACTION_LOOKBACK_MONTHS", () => {
  it("covers a late-filed claim — Jan 2027 for tax year 2025/26 needs ~21 months", () => {
    expect(TRANSACTION_LOOKBACK_MONTHS).toBeGreaterThanOrEqual(21);
  });
});

describe("token lifetimes", () => {
  it("keeps the OAuth state far shorter-lived than the connect link", () => {
    // The two are different secrets with different jobs. Reusing the days-long link
    // token as the OAuth nonce would leave a replayable callback open for days.
    expect(OAUTH_STATE_TTL_MINUTES).toBeLessThan(CONNECT_LINK_TTL_HOURS * 60);
  });

  it("keeps the OAuth state to minutes — it only spans one consent round-trip", () => {
    expect(OAUTH_STATE_TTL_MINUTES).toBeLessThanOrEqual(30);
  });

  it("gives the connect link days, so a slow WhatsApp reply doesn't waste it", () => {
    expect(CONNECT_LINK_TTL_HOURS).toBeGreaterThanOrEqual(24);
  });

  it("expires the connect link sooner than a CIS upload link — it grants bank access", () => {
    // Compares against the real constant, not a hardcoded copy of its value, so this
    // keeps enforcing the invariant even as UPLOAD_TOKEN_TTL_HOURS changes (336 → 2160
    // on 2026-08-28) instead of silently degrading into a check against a stale number.
    expect(CONNECT_LINK_TTL_HOURS).toBeLessThan(UPLOAD_TOKEN_TTL_HOURS);
  });
});
