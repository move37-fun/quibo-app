/**
 * Deterministic narrative rules that pick a card's QUESTION SHAPE.
 *
 * Same pattern as `NEVER_ALLOWABLE` in config/expense-categories.ts and
 * `matchCardBillPayment` in lib/expense-categorise/card-bill-payment.ts:
 * case-insensitive substring matching, no model call, testable against held-out
 * narratives. Neither of these decides ALLOWABILITY — the nine signed-off
 * `ExpenseCategoryId` values do that, and these only choose which question a
 * card asks.
 *
 * ⚠️ THE TWO ERR IN OPPOSITE DIRECTIONS, on purpose. See each one.
 */

/**
 * Accountancy and bookkeeping practices.
 *
 * ERRS TOWARD NOT MATCHING. A miss gives the generic all/some/none split, which
 * is coarser but never wrong; a false positive asks "what did the accountant do?"
 * about a payment that had no accountant. So the entries are specific enough to
 * exclude "ACCOUNTS DEPT" — which is why the stem is `accountan` and not
 * `account`.
 */
const ACCOUNTANCY: readonly string[] = [
  "accountan", // accountant, accountants, accountancy
  "bookkeep",
  "book-keep",
  "chartered account",
  "tax adviser",
  "tax advisor",
];

/**
 * Everyday food and grocery merchants, whose spend must NOT get a card.
 *
 * ERRS TOWARD SUPPRESSING, the opposite of the matcher above. A standalone food
 * card invites a claim on groceries; genuine travel meals reach the return
 * through the accommodation card's linked costs instead, so suppressing here
 * loses nothing that route does not recover.
 *
 * ⚠️ No bare "co-op" (a housing association and a funeral director share the
 * name) and no bare "market". `NEVER_ALLOWABLE`'s docblock makes the same point:
 * bare entries hit genuine suppliers.
 */
const SUBSISTENCE: readonly string[] = [
  "tesco",
  "sainsbury",
  "asda",
  "morrisons",
  "aldi",
  "lidl",
  "waitrose",
  "marks & spencer food",
  "greggs",
  "subway",
  "costa coffee",
  "starbucks",
  "mcdonald",
  "kfc",
  "pret a manger",
  "deliveroo",
  "just eat",
  "uber eats",
];

/**
 * Narratives that look like a food merchant but are not. Checked FIRST, so a
 * tile supplier named after a sandwich shop keeps its ordinary card.
 */
const SUBSISTENCE_EXCEPTIONS: readonly string[] = [
  "tile",
  "supplies",
  "builder",
  "merchant",
  "timber",
  "plumb",
  "electrical",
];

function firstMatch(
  haystack: string,
  needles: readonly string[],
): string | null {
  const text = haystack.toLowerCase();
  for (const needle of needles) if (text.includes(needle)) return needle;
  return null;
}

/** The accountancy entry that matched, or null. */
export function matchAccountancy(text: string): string | null {
  return firstMatch(text, ACCOUNTANCY);
}

/**
 * The food-merchant entry that matched, or null. A match means SUPPRESS the
 * card — the group is still preserved in the review record as not included,
 * never as legally disallowed.
 */
export function matchSubsistenceSuppression(text: string): string | null {
  if (firstMatch(text, SUBSISTENCE_EXCEPTIONS) !== null) return null;
  return firstMatch(text, SUBSISTENCE);
}
