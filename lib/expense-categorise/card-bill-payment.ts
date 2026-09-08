/**
 * Recognise a bank-statement line that SETTLES a credit card.
 *
 * Aaron, 2026-09-04: "The repayment of the credit card is just settling the credit
 * card liability. Paying a credit card off shouldn't be an allowable expense, we
 * need to take them from the transactions on the credit card statement."
 *
 * ⚠️ A DEDICATED MATCHER RATHER THAN ENTRIES IN `NEVER_ALLOWABLE`, and that is a
 * considered choice. That list is substring-matched over the merchant key and every
 * line description, and its own documentation explains that entries are "specific
 * multi-word strings and the list is deliberately narrow" because a bare entry hits
 * genuine suppliers. Card issuers are open-ended, so the alternative was a growing
 * list of bare brand names inside a tax constant Aaron signed off — where
 * "CARD FACTORY" (a shop) and "AMEX HOTELS LTD" (a supplier) become false hits.
 *
 * It emits the same `never_allowable` outcome, so nothing changes for the customer.
 *
 * ⚠️ THIS ONLY MAKES SENSE ALONGSIDE CARD-STATEMENT INTAKE. Excluding the bill
 * payment without reading the card's transactions loses every card-bought material
 * and fuel purchase — turning a possible over-claim into a CERTAIN under-claim.
 * Aaron's position is that either both land or neither does. Never ship this alone.
 */

import type { MerchantGroup } from "./types";

/**
 * UK card issuers whose narrative appears on a bank statement when a subbie's
 * current account settles that card's bill. Open-ended by nature — a new issuer
 * (a store card, a fintech card) is a config-style addition here, never a reason
 * to widen `NEVER_ALLOWABLE`.
 */
const CARD_ISSUERS = [
  "barclaycard",
  "mbna",
  "american express",
  "amex",
  "capital one",
  "vanquis",
  "aqua",
  "halifax",
  "tesco bank",
] as const;

/**
 * True when `text` shows one of the narrative shapes a UK bank statement
 * actually prints for a direct debit, standing order or transfer that settles a
 * card bill — never a bare issuer-name SUBSTRING, which is what would catch
 * "AMEX HOTELS LTD" (a supplier whose name happens to contain an issuer's).
 *
 * Four shapes, in the order a real statement produces them:
 *  - the WHOLE line is nothing but the issuer's name. That is exactly how a bank
 *    prints a direct debit/standing order payee with no narrative of its own, and
 *    no genuine supplier trades under an identical name to a card issuer's brand
 *    — unlike a mere substring match, which "AMEX HOTELS LTD" would pass.
 *  - "DD"/"direct debit"/"standing order" immediately followed by the issuer.
 *  - the issuer immediately followed by "payment" ("AMEX PAYMENT").
 *  - "card payment to"/"payment to"/"transfer to" immediately followed by the
 *    issuer — the shape a manual bill payment leaves.
 *
 * Every issuer name here is a plain literal (letters and a single space), so
 * none needs escaping before it goes into a `RegExp`.
 */
function isCardSettlementNarrative(text: string, issuer: string): boolean {
  const pattern = new RegExp(
    `^${issuer}$` +
      `|\\b(?:dd|direct debit|standing order)\\s+${issuer}\\b` +
      `|\\b${issuer}\\s+payment\\b` +
      `|\\b(?:card payment to|payment to|transfer to)\\s+${issuer}\\b`,
  );
  return pattern.test(text);
}

/**
 * The issuer this group's narrative settles, or `null`.
 *
 * Same shape as `matchNeverAllowable`, and the same two haystacks — the
 * normalised merchant key and every raw line description, both
 * case-insensitively — so `categorise.ts` can check both deny lists side by
 * side. Descriptions matter alongside the key because `normaliseNarrative`
 * strips "card payment to"/"card payment" as leading DEBIT-CARD narrative
 * noise (see merchant.ts) — that stripping is unrelated to this ruling, but it
 * happens to leave the issuer name behind in the key either way, so it is
 * never an obstacle here.
 */
export function matchCardBillPayment(group: MerchantGroup): string | null {
  const haystacks = [
    group.merchantKey.toLowerCase(),
    ...group.lines.map((line) => line.description.toLowerCase()),
  ];

  for (const issuer of CARD_ISSUERS) {
    if (haystacks.some((text) => isCardSettlementNarrative(text, issuer))) {
      // Customer-facing (see `outcome.matched` in ProposalOutcome and its
      // render in lib/live-questions/apply.ts), so a short readable phrase
      // rather than the bare issuer key.
      return `${issuer} repayment`;
    }
  }
  return null;
}
