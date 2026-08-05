/**
 * Exact money arithmetic for statement parsing — integer pence, never floats.
 *
 * WHY THIS MODULE EXISTS. The reconciliation gate is an EQUALITY check
 * (`opening + credits − debits === closing`), so binary-float drift does not
 * merely blur a figure — it decides pass/fail. `bank_feed_transactions.amount`
 * makes the same point about the database side: "NUMERIC, never float: these
 * figures feed a tax return, where binary-float drift is not acceptable."
 *
 * Working in integer pence is what makes ZERO tolerance affordable on that gate.
 * With floats you are forced into an epsilon, and an epsilon is precisely what
 * lets a small genuinely-missing transaction slip through. Exact arithmetic buys
 * strictness.
 *
 * Pure: no imports, no I/O. Safe for tests, route handlers and the Workers
 * runtime alike.
 */

/**
 * An exact money amount in integer pence.
 *
 * A plain `number` at runtime, but always a whole number of pence — never
 * pounds, never fractional. Negative is meaningful only where a caller assigns
 * it meaning (a balance discrepancy, say); transaction amounts are stored
 * unsigned in the money-in / money-out field they were printed in.
 */
export type Pence = number;

/**
 * Ceiling imposed by `numeric(14,2)` — the column type these figures land in.
 * 14 significant digits with 2 after the point leaves 12 before it, so
 * £999,999,999,999.99. Rejecting an over-large figure HERE, at parse time,
 * means an unstorable value fails where the offending digits are still in hand
 * rather than at an insert that reports only a column name.
 *
 * Comfortably inside Number.MAX_SAFE_INTEGER (~9.007e15), so all arithmetic
 * below stays exact.
 */
const MAX_PENCE = 99_999_999_999_999;

/**
 * Digits of a money value: either correctly 3-grouped ("1,234,567") or wholly
 * ungrouped ("1234567"), with an optional 1–2 decimal places.
 *
 * Deliberately strict on grouping. This parses MODEL output against a contract
 * we specified ("digits, at most two decimal places"), not free human input, so
 * a half-grouped "1,23.45" means the transcription went wrong and must fail
 * rather than be salvaged. Three or more decimal places is likewise a failure,
 * not something to round: a 3-dp figure on a bank statement means we misread it.
 */
const AMOUNT_DIGITS = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/;

/**
 * Parse one printed money value into exact pence, or `null` if it is not a
 * well-formed amount.
 *
 * Accepts an optional leading `£`, correct thousands grouping, and negation as
 * either a leading minus or accounting parentheses — `(1,234.56)`, the form
 * plenty of UK statements use for money out.
 *
 * NEVER implemented as `Math.round(parseFloat(s) * 100)`. That route goes
 * through IEEE-754 before we can inspect the digits, and — worse — silently
 * ACCEPTS AND ROUNDS a 3-dp value that ought to fail. String splitting is exact
 * by construction and rejects malformed input as a side effect.
 */
export function parseAmountToPence(raw: unknown): Pence | null {
  if (typeof raw !== "string") return null;

  let text = raw.trim();
  if (text.length === 0) return null;

  // Negation, in either of the two forms statements use. Parentheses must be
  // balanced — a stray "(1,234.56" is malformed, not negative.
  let negative = false;
  if (text.startsWith("(") && text.endsWith(")")) {
    negative = true;
    text = text.slice(1, -1).trim();
  } else if (text.startsWith("-")) {
    negative = true;
    text = text.slice(1).trim();
  }

  // A currency symbol is tolerated because statements print one; anything else
  // left over will fail AMOUNT_DIGITS below.
  if (text.startsWith("£")) text = text.slice(1).trim();

  const match = AMOUNT_DIGITS.exec(text);
  if (!match) return null;

  // Integer-only construction: whole pounds × 100 plus right-padded pence, so
  // "1.5" is 150p and "1.05" is 105p. No division, no float, nothing to round.
  const whole = Number(match[1].replaceAll(",", ""));
  const fraction = match[2] ?? "";
  const pence =
    whole * 100 + (fraction === "" ? 0 : Number(fraction.padEnd(2, "0")));

  if (!Number.isSafeInteger(pence) || pence > MAX_PENCE) return null;

  // Normalise -0 to 0 so a zero amount compares equal however it was written.
  if (pence === 0) return 0;
  return negative ? -pence : pence;
}

/**
 * Parse a printed percentage into basis points — "20" or "20%" → 2000.
 *
 * Basis points keep the CIS deduction check in integers for as long as
 * possible: `liable × bp / 10_000` multiplies first and divides once, where
 * `liable × 0.2` would introduce float error at the very first step.
 *
 * Note this reads the value as a PERCENTAGE, so "0.2" is two tenths of one per
 * cent (20bp), not 20%. That ambiguity is not resolved here — the caller's
 * plausibility check rejects any rate that is not a real CIS rate.
 */
export function parsePercentToBasisPoints(raw: unknown): number | null {
  if (typeof raw !== "string") return null;

  const text = raw.trim().replace(/%$/, "").trim();
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;

  const whole = Number(match[1]);
  const fraction = match[2] ?? "";
  // percent × 100 = basis points, so the two decimal places of a percentage are
  // exactly the two integer digits of the basis-point value.
  return whole * 100 + (fraction === "" ? 0 : Number(fraction.padEnd(2, "0")));
}

/**
 * Total a list of pence values, exactly.
 *
 * Plain integer addition — the point is that there is nothing clever here to go
 * wrong. Overflow is not a practical concern: it would take ~90 billion
 * maximum-value statements to leave the safe-integer range.
 */
export function sumPence(values: readonly Pence[]): Pence {
  let total = 0;
  for (const value of values) total += value;
  return total;
}

/**
 * Render pence as sterling for a diagnostic message, e.g. `-£1,234.56`.
 *
 * Presentation only — never parse this back. The sign leads the symbol because
 * `£-1,234.56` reads as a typo.
 */
export function formatPence(pence: Pence): string {
  const negative = pence < 0;
  const absolute = Math.abs(pence);
  // Exact integer division: subtract the remainder before dividing, so no
  // intermediate float is produced even for the largest allowed value.
  const remainder = absolute % 100;
  const pounds = (absolute - remainder) / 100;

  return `${negative ? "-" : ""}£${pounds.toLocaleString("en-GB")}.${String(
    remainder,
  ).padStart(2, "0")}`;
}
