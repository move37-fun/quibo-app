import { describe, expect, it } from "vitest";
import {
  BANK_FEED_CALLBACK_PATH,
  bankFeedRedirectUri,
  lookbackWindow,
} from "./protocol";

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
