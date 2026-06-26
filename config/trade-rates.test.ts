import { describe, expect, it } from "vitest";
import {
  avgExpensePct,
  avgExpensePctFor,
  RATES_SIGNED_OFF,
  UNSIGNED_PLACEHOLDER,
} from "./trade-rates";
import { TRADES } from "./trades";

describe("trade-rates sign-off gate", () => {
  it("every trade in config/trades.ts has an avgExpensePct entry", () => {
    // Keys must stay in sync with the trade list so go-live can't miss a trade.
    for (const trade of TRADES) {
      expect(avgExpensePct).toHaveProperty(trade.id);
    }
  });

  it("returns undefined for every trade while the gate is closed", () => {
    // The hard rule: no live figure may leak before sign-off. While RATES_SIGNED_OFF
    // is false, avgExpensePctFor must never hand back a number to display.
    if (!RATES_SIGNED_OFF) {
      for (const trade of TRADES) {
        expect(avgExpensePctFor(trade.id)).toBeUndefined();
      }
    }
  });

  it("treats a still-placeholder value as not-filled-in even once signed off", () => {
    // Guards the go-live footgun: flipping the flag but forgetting to fill a
    // trade must fall back (undefined), never surface 0% as a real rate.
    if (RATES_SIGNED_OFF) {
      for (const trade of TRADES) {
        const pct = avgExpensePctFor(trade.id);
        // Either a real signed-off fraction, or undefined — never the placeholder.
        expect(pct === undefined || pct !== UNSIGNED_PLACEHOLDER).toBe(true);
        if (pct !== undefined) {
          expect(pct).toBeGreaterThan(0);
          expect(pct).toBeLessThan(1);
        }
      }
    }
  });

  it("unknown trades always return undefined", () => {
    expect(avgExpensePctFor("astronaut")).toBeUndefined();
  });
});
