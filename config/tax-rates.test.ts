/**
 * The monthly → annual gross-up behind the calculator's single question.
 *
 * Scoped deliberately to that one derivation rather than the whole rates file: the
 * bands and thresholds here are accountant-signed-off constants, and the engine's
 * own tests (lib/engine/calculator.test.ts) already exercise them against
 * hand-computed figures. What needs pinning is the arithmetic we introduced.
 */

import { describe, expect, it } from "vitest";
import {
  annualGrossFromMonthlyNet,
  DEFAULT_CIS_RATE,
  MONTHLY_GROSS_UP_FACTOR,
  VAT_REGISTRATION_THRESHOLD,
} from "@/config/tax-rates";

describe("annualGrossFromMonthlyNet", () => {
  it("turns Rich's worked example into the year before CIS", () => {
    // The example he gave on the 2026-09-02 call — "they'll put three grand".
    expect(annualGrossFromMonthlyNet(3000)).toBe(43200);
  });

  it("derives the factor from the signed-off CIS rate, not a literal", () => {
    // Both candidate readings are expressible from that one rate, so neither can
    // drift away from it. If DEFAULT_CIS_RATE ever moves, this moves with it.
    expect(MONTHLY_GROSS_UP_FACTOR).toBe(1 + DEFAULT_CIS_RATE);
  });

  it("stays on the conservative side of the exact inverse", () => {
    // ⚠️ THIS TEST EXISTS TO MAKE A DECISION VISIBLE, not because the other reading
    // is wrong. CIS is withheld as a percentage OF GROSS, so the algebraically exact
    // inverse is net / (1 − rate) — £45,000 a year on £3,000 a month, against our
    // £43,200. We ship the smaller figure because it under-promises, and the number
    // ends up in a paid advertisement.
    //
    // Aaron has been asked to confirm the choice. When he rules, this test is
    // SUPPOSED to fail if the answer is the exact inverse — that failure is the
    // prompt to read the comment on MONTHLY_GROSS_UP_FACTOR and change it knowingly,
    // rather than a flip nobody notices.
    const monthly = 3000;
    const exactInverse = (monthly * 12) / (1 - DEFAULT_CIS_RATE);
    expect(annualGrossFromMonthlyNet(monthly)).toBeLessThan(exactInverse);
  });

  it("rounds to whole pence", () => {
    // 3,333.33 × 12 × 1.2 is 47,999.952 in float arithmetic. Money must not carry a
    // third decimal into the engine or onto the screen.
    expect(annualGrossFromMonthlyNet(3333.33)).toBe(47999.95);
  });

  it("returns 0 for 0 rather than anything surprising", () => {
    // estimateFrom rejects a non-positive figure before calling this, so 0 should
    // never arrive — but the two analytics gate events pass `?? 0`, so it does.
    expect(annualGrossFromMonthlyNet(0)).toBe(0);
  });

  it("puts the VAT gate at £6,250 a month", () => {
    // The threshold is unchanged at £90,000 a YEAR; what moved is the monthly figure
    // that reaches it, because the subbie now types a month. Worth pinning because
    // the obvious arithmetic — £90,000 ÷ 12 = £7,500 — is wrong here, and a gate set
    // at £7,500 would quietly estimate for subbies who are out of scope.
    expect(annualGrossFromMonthlyNet(6250)).toBe(VAT_REGISTRATION_THRESHOLD);
    expect(annualGrossFromMonthlyNet(6249)).toBeLessThan(
      VAT_REGISTRATION_THRESHOLD,
    );
  });
});
