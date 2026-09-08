import { describe, expect, it } from "vitest";
import { CATCH_ALL_TRADE, getTradeById, TRADES, withArticle } from "./trades";

/**
 * Copy reads "as a {trade}" in three places, and a hard-coded "a" shipped
 * "a electrician average" on every electrician page. The last case is the one that
 * matters: it walks the real trade list, so adding a vowel-initial trade without
 * routing its copy through this helper fails here rather than on the live page.
 */
describe("withArticle", () => {
  it("uses 'an' before a vowel", () => {
    expect(withArticle("electrician")).toBe("an electrician");
  });

  it("uses 'a' before a consonant", () => {
    expect(withArticle("plumber")).toBe("a plumber");
  });

  it("picks the right article for every trade we actually ship", () => {
    for (const trade of TRADES) {
      const expected = /^[aeiou]/i.test(trade.name) ? "an" : "a";

      expect(withArticle(trade.name)).toBe(`${expected} ${trade.name}`);
    }
  });
});

/**
 * CATCH_ALL_TRADE exists because the landing page mounts the calculator without
 * asking for a trade, so that call site needs a non-optional `Trade`.
 *
 * The hazard is that it was FIRST added alongside the inline "other" entry it was
 * meant to replace, leaving the same trade defined twice — two objects, equal on
 * the day and free to drift after it. Nothing user-visible failed and the landing
 * page's own test still passed, because it only asserts the trade's `id`. These
 * assertions are on IDENTITY rather than equality, so a re-introduced duplicate
 * fails here even while every field still matches.
 */
describe("CATCH_ALL_TRADE", () => {
  it("is the same object the id lookup returns", () => {
    expect(getTradeById("other")).toBe(CATCH_ALL_TRADE);
  });

  it("appears in TRADES exactly once, and last", () => {
    const matches = TRADES.filter((t) => t.id === "other");

    expect(matches).toHaveLength(1);
    expect(TRADES.at(-1)).toBe(CATCH_ALL_TRADE);
  });

  it("has no per-trade expense average, so the engine default applies", async () => {
    // The catch-all is deliberately absent from TRADE_EXPENSE_RATES — that
    // absence is what routes it to DEFAULT_EXPENSE_RATE, and the landing page
    // estimate depends on it.
    const { TRADE_EXPENSE_RATES } = await import("./tax-rates");

    expect(TRADE_EXPENSE_RATES[CATCH_ALL_TRADE.id]).toBeUndefined();
  });
});
