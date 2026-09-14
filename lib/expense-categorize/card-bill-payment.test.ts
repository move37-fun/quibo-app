import { describe, expect, it } from "vitest";
import { matchCardBillPayment } from "./card-bill-payment";
// The real normaliser, so `groupOf` builds the merchant key the pipeline would
// actually produce rather than a hand-written guess at it — matching the
// convention `categorise.test.ts` already uses for its deny-list fixtures.
import { normalizeNarrative } from "./merchant";
import type { MerchantGroup } from "./types";

/** Build the group a printed narrative would actually group into. */
function groupOf(description: string): MerchantGroup {
  return {
    merchantKey: normalizeNarrative(description),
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
    // "card payment to" is stripped by normalizeNarrative as debit-card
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

  // Round 1 fix-round narratives. The original four settlement shapes were
  // overfit to the brief's five positive fixtures above and missed two
  // realistic ones caught only by RUNNING held-out narratives through the
  // matcher, not by inspecting it — "TFR TO"/"TRF TO" (a common UK-bank
  // abbreviation for "transfer to") and a card issuer's own branded product
  // name sitting between the issuer and "payment" ("AQUA CARD PAYMENT" —
  // Aqua's product is literally branded "Aqua Card"). A missed match here is
  // NOT the safe direction: the group falls through to an ordinary
  // high-confidence proposal a customer can confirm via the ONE-CLICK batch
  // sweep, which is the over-claim on a filed return Aaron's ruling exists to
  // prevent — and it reconciles perfectly, so nothing on screen looks wrong.
  it.each([
    "DD BARCLAYCARD",
    "TFR TO MBNA CREDIT CARD",
    "AQUA CARD PAYMENT",
    "TRF TO BARCLAYCARD",
    "STD ORD CAPITAL ONE",
  ])("recognises %s as settling a card", (narrative) => {
    expect(matchCardBillPayment(groupOf(narrative))).not.toBeNull();
  });

  it.each(["CARD FACTORY LEEDS", "AMEX HOTELS LTD", "TRAVIS PERKINS"])(
    "still does NOT catch %s once the settlement verbs are widened",
    (narrative) => {
      expect(matchCardBillPayment(groupOf(narrative))).toBeNull();
    },
  );

  // The deliberately undecided case from the fix-round brief, decided here:
  // an intervening word between the issuer and "payment" is accepted ONLY
  // when it is the issuer's own card-product name ("card"/"credit card"),
  // never an arbitrary word — so a plausible supplier invoice that happens to
  // end in "payment" stays excluded from the deny list. Widening the gap to
  // "any one word" would have caught this genuine supplier as collateral
  // damage while fixing nothing else the tests above don't already cover.
  it("does NOT catch a supplier invoice that merely ends in 'payment'", () => {
    expect(matchCardBillPayment(groupOf("AMEX HOTELS LTD PAYMENT"))).toBeNull();
  });
});
