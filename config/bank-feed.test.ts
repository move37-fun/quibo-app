import { describe, expect, it } from "vitest";
import {
  BANK_FEED_ENABLED,
  isBankFeedEnabled,
  isSandbox,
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

describe("isSandbox", () => {
  it('treats only an explicit "live" as production', () => {
    expect(isSandbox("live")).toBe(false);
  });

  it("defaults to sandbox when unset, so a misconfiguration cannot reach real bank data", () => {
    expect(isSandbox(undefined)).toBe(true);
    expect(isSandbox(null)).toBe(true);
    expect(isSandbox("")).toBe(true);
  });

  it("treats an unrecognised value as sandbox rather than guessing", () => {
    expect(isSandbox("production")).toBe(true);
    expect(isSandbox("LIVE")).toBe(true);
  });
});

describe("TRANSACTION_LOOKBACK_MONTHS", () => {
  it("covers a late-filed claim — Jan 2027 for tax year 2025/26 needs ~21 months", () => {
    expect(TRANSACTION_LOOKBACK_MONTHS).toBeGreaterThanOrEqual(21);
  });
});
