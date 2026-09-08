import { describe, expect, it } from "vitest";
import { matchCardBillPayment } from "./card-bill-payment";
// The real normaliser, so `groupOf` builds the merchant key the pipeline would
// actually produce rather than a hand-written guess at it — matching the
// convention `categorise.test.ts` already uses for its deny-list fixtures.
import { normaliseNarrative } from "./merchant";
import type { MerchantGroup } from "./types";

/** Build the group a printed narrative would actually group into. */
function groupOf(description: string): MerchantGroup {
  return {
    merchantKey: normaliseNarrative(description),
    exampleDescription: description,
    lines: [{ date: "2025-06-02", description, moneyOutPence: 50_000 }],
    totalPence: 50_000,
  };
}

describe("matchCardBillPayment", () => {
  it.each([
    "BARCLAYCARD PAYMENT",
    "CARD PAYMENT TO MBNA",
    "AMEX PAYMENT",
    "CAPITAL ONE",
    "DD VANQUIS BANK",
  ])("recognises %s as settling a card", (narrative) => {
    expect(matchCardBillPayment(groupOf(narrative))).not.toBeNull();
  });

  it.each([
    "TRAVIS PERKINS",
    "SCREWFIX",
    "CARD FACTORY", // a real high-street shop, not a card issuer
    "AMEX HOTELS LTD", // a supplier whose name contains an issuer's
  ])("does NOT catch %s", (narrative) => {
    expect(matchCardBillPayment(groupOf(narrative))).toBeNull();
  });

  it("checks the raw description as well as the normalised key", () => {
    // "card payment to" is stripped by normaliseNarrative as debit-card
    // narrative noise (merchant.ts), leaving a remainder ("amex online") that
    // matches none of the settlement shapes on its own — so this can only pass
    // via the RAW line, proving that haystack is really searched and not
    // merely along for the ride, mirroring the deny-list's own split test in
    // categorise.test.ts.
    const printed = "CARD PAYMENT TO AMEX ONLINE";
    const group = groupOf(printed);
    expect(group.merchantKey).toBe("amex online");
    expect(matchCardBillPayment(group)).not.toBeNull();
  });
});
