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
  it("turns the worked example into the year before CIS", () => {
    // "They'll put three grand" — Rich's example on the 2026-09-02 call. It used to
    // gross up to £43,200; Aaron ruled for the exact inverse on 4 Sep 2026, so the
    // same £3,000 is now £45,000. See MONTHLY_GROSS_UP_FACTOR for why.
    expect(annualGrossFromMonthlyNet(3000)).toBe(45000);
  });

  it("derives the factor from the signed-off CIS rate, not a literal", () => {
    // Both candidate readings are expressible from that one rate, so neither can
    // drift away from it. If DEFAULT_CIS_RATE ever moves, this moves with it.
    expect(MONTHLY_GROSS_UP_FACTOR).toBe(1 / (1 - DEFAULT_CIS_RATE));
  });

  it("recovers gross as the algebraically exact inverse of the deduction", () => {
    // ⚠️ THIS TEST USED TO ASSERT THE OPPOSITE, and the flip was the point of it.
    // CIS is withheld as a percentage OF GROSS, so recovering gross from net is
    // net / (1 − rate). We shipped the smaller net × (1 + rate) deliberately, to
    // under-promise a number that lands in an advertisement, and this test asserted
    // that under-promise so the choice could not be flipped unnoticed. Aaron ruled
    // for the inverse on 4 Sep 2026 ("Divide by 0.8"), so the assertion inverts with
    // it — deliberately, not because the old reading was a bug.
    const monthly = 3000;
    expect(annualGrossFromMonthlyNet(monthly)).toBe(
      (monthly * 12) / (1 - DEFAULT_CIS_RATE),
    );
  });

  it("rounds to whole pence", () => {
    // 3,333.33 × 12 ÷ 0.8 is 49,999.949999999997 in float arithmetic. Money must not
    // carry a third decimal into the engine or onto the screen.
    expect(annualGrossFromMonthlyNet(3333.33)).toBe(49999.95);
  });

  it("returns 0 for 0 rather than anything surprising", () => {
    // estimateFrom rejects a non-positive figure before calling this, so 0 should
    // never arrive — but the two analytics gate events pass `?? 0`, so it does.
    expect(annualGrossFromMonthlyNet(0)).toBe(0);
  });

  it("puts the VAT gate at £6,000 a month", () => {
    // The threshold is unchanged at £90,000 a YEAR; what moves is the monthly figure
    // that reaches it, because the subbie types a month. Worth pinning because the
    // obvious arithmetic — £90,000 ÷ 12 = £7,500 — is wrong here, and a gate set at
    // £7,500 would quietly estimate for subbies who are out of scope.
    //
    // It was £6,250 until Aaron's 4 Sep 2026 ruling moved the gross-up to ÷ 0.8.
    // A subbie between £6,000 and £6,250 a month is now gated rather than estimated
    // for — the live consequence of that ruling, and the reason it is pinned twice.
    expect(annualGrossFromMonthlyNet(6000)).toBe(VAT_REGISTRATION_THRESHOLD);
    expect(annualGrossFromMonthlyNet(5999)).toBeLessThan(
      VAT_REGISTRATION_THRESHOLD,
    );
  });
});
