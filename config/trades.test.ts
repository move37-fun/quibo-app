import { describe, expect, it } from "vitest";
import { CATCH_ALL_TRADE, getTradeById, TRADES } from "./trades";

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
