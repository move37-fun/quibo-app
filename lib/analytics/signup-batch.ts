/**
 * Reading the batch of ten against the PRE-COMMITTED decision rule.
 *
 * The rule lives in docs/signup-gate-position.md and was written BEFORE the data
 * existed, precisely so that reading it is a lookup rather than a fresh argument.
 * This module is that lookup, in code, so the boundaries cannot drift in the
 * retelling — every one of them has a way of being read wrong:
 *
 *   - "0 of 10" is its OWN row, not the bottom of the `< 30%` row. Zero accounts
 *     from a non-zero batch means suspect the FRONT DOOR (deliverability), and
 *     explicitly does NOT license a gate-position change. Folding it into
 *     `< 30%` would ship a funnel change in answer to an undelivered magic link.
 *   - An EMPTY denominator is not 0%. No leads captured yet means the batch has
 *     not run; reporting that as a failed gate would condemn a step nobody took,
 *     which is the same error the imported July cohort already produced once.
 *   - The band edges are inclusive at the bottom: `>= 60%` keeps position 3, and
 *     `< 30%` is strict, so exactly 30% is the MIDDLE row, not the leak row.
 *
 * Pure and dependency-free: no clock, no network. scripts/read-signup-batch.mts
 * supplies the counts.
 */

/** What the batch says: one per row of the rule table, plus the two non-readings. */
export type BatchVerdict =
  | "no_leads_yet"
  | "front_door"
  | "not_the_constraint"
  | "leaking_but_usable"
  | "account_step_is_the_leak";

export type BatchReading = {
  verdict: BatchVerdict;
  /** The rule table's "Reading" cell. */
  reading: string;
  /** The rule table's "What ships next" cell — the whole point of the lookup. */
  shipsNext: string;
};

/**
 * Normalise a lead email for the account join.
 *
 * MIRRORS lib/live-questions/adopt.ts `findAdoptableCases` EXACTLY — trim, then
 * compare case-insensitively, and nothing else. In particular it does NOT strip
 * `+tag` suffixes: adoption does not, so stripping them here would count an
 * account the product itself would never bind to the lead, and so report a
 * conversion that the customer never actually received.
 */
export function normalizeLeadEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Look the batch up in the pre-committed rule.
 *
 * `captured` is leads captured DURING the batch, with the imported July cohort
 * excluded — those were never offered an account. `converted` is how many of
 * those emails have an account.
 */
export function readBatch(converted: number, captured: number): BatchReading {
  if (captured <= 0) {
    return {
      verdict: "no_leads_yet",
      reading:
        "The batch has captured no leads yet — this is NOT a 0% conversion",
      shipsNext:
        "Nothing. Wait for leads. Reading an empty denominator as a failed gate condemns a step nobody has taken.",
    };
  }

  // Checked BEFORE the percentage bands: zero conversions is its own row, and it
  // points at the front door rather than at where the gate sits.
  if (converted <= 0) {
    return {
      verdict: "front_door",
      reading: "Do NOT read this as a gate-position result",
      shipsNext:
        "Suspect the front door. Deliverability was measured 17 Aug as 'volume passes, Outlook junking does not' — no gate position survives an undelivered magic link. Fix delivery, re-run the batch.",
    };
  }

  const rate = converted / captured;

  if (rate >= 0.6) {
    return {
      verdict: "not_the_constraint",
      reading: "The optional gate is not the constraint",
      shipsNext:
        "Keep position 3. Spend the next effort on the downstream leak, which is where the last campaign died.",
    };
  }

  if (rate >= 0.3) {
    return {
      verdict: "leaking_but_usable",
      reading: "Leaking but usable",
      shipsNext:
        "Trial option 2 on the NEXT batch as a genuine A/B — require the account to see the number. Not before; one batch cannot A/B three variants.",
    };
  }

  return {
    verdict: "account_step_is_the_leak",
    reading: "The account step IS the leak",
    shipsNext:
      "Two fixes point opposite ways — gate earlier so the account is the price of the estimate, or take the account off the critical path entirely and accept statements through the tokenised upload link. Choose by WHY they dropped, from the reminder replies, not by the number.",
  };
}
