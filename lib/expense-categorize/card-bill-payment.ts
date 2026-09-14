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
 * Prefixes a UK bank prints ahead of the payee on a direct debit, standing
 * order or transfer — including the abbreviations banks actually use, not
 * only the words spelled out in full. Round 1 review (a held-out narrative
 * check, not inspection) found `TFR TO MBNA CREDIT CARD` unmatched: the
 * regex recognised only the literal "transfer to", missing the far more
 * common bank abbreviation. Fixed by widening the VERB side only — the
 * issuer side stays exactly as strict as before (see the module doc).
 */
const SETTLEMENT_PREFIXES = [
  "dd",
  "direct debit",
  "standing order",
  "std ord",
  "tfr to",
  "tfr",
  "trf to",
  "trf",
  "card payment to",
  "payment to",
  "transfer to",
] as const;

/**
 * True when `text` shows one of the narrative shapes a UK bank statement
 * actually prints for a direct debit, standing order or transfer that settles a
 * card bill — never a bare issuer-name SUBSTRING, which is what would catch
 * "AMEX HOTELS LTD" (a supplier whose name happens to contain an issuer's).
 *
 * Three shapes:
 *  - the WHOLE line is nothing but the issuer's name. That is exactly how a bank
 *    prints a direct debit/standing order payee with no narrative of its own, and
 *    no genuine supplier trades under an identical name to a card issuer's brand
 *    — unlike a mere substring match, which "AMEX HOTELS LTD" would pass.
 *  - one of `SETTLEMENT_PREFIXES` immediately followed by the issuer — the shape
 *    a direct debit, standing order or manual transfer/payment leaves.
 *  - the issuer, OPTIONALLY followed by its own product name ("card" or
 *    "credit card" — Aqua's own product is branded "Aqua Card", so
 *    "AQUA CARD PAYMENT" is issuer-then-product-then-verb), immediately
 *    followed by "payment".
 *
 * That third shape is deliberately narrower than "the issuer plus a
 * settlement word anywhere in the line": it allows only a card-product-name
 * token between the issuer and "payment", never an arbitrary word. That is
 * what keeps "AMEX HOTELS LTD PAYMENT" — a plausible supplier invoice whose
 * narrative also happens to end in "payment" — OUT. Widening the gap to "any
 * one word" would have fixed "AQUA CARD PAYMENT" too, but would have caught
 * that supplier as collateral damage; this is the deliberate choice to lose
 * generality there rather than gain a false exclusion on a real invoice.
 *
 * Every literal here (issuers and prefixes) is plain text — letters, digits
 * and single spaces — so none needs escaping before it goes into a `RegExp`.
 */
function isCardSettlementNarrative(text: string, issuer: string): boolean {
  const pattern = new RegExp(
    `^${issuer}$` +
      `|\\b(?:${SETTLEMENT_PREFIXES.join("|")})\\s+${issuer}\\b` +
      `|\\b${issuer}(?:\\s+(?:credit\\s+card|card))?\\s+payment\\b`,
  );
  return pattern.test(text);
}

/**
 * The issuer this group's narrative settles, or `null`.
 *
 * Same shape as `matchNeverAllowable`, and the same two haystacks — the
 * normalised merchant key and every raw line description, both
 * case-insensitively — so `categorize.ts` can check both deny lists side by
 * side. Descriptions matter alongside the key because `normalizeNarrative`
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
