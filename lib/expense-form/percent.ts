/**
 * The two percentage conventions in this product, kept apart by the type system.
 *
 * Rich's form asks WORK use ("What percentage was for work?", answered 80, with
 * the screenshot rendering "Work use [80] % 20% private"). Everything we STORE
 * is PRIVATE use: the `apportionment` and `vehicle_private_use` answers, and
 * `afterPrivateUse` in lib/live-questions/apply.ts, which computes
 * `pence * (100 - privateUsePercent) / 100`.
 *
 * ⚠️ Wire a work-use answer into a private-use field and the claim becomes 20%
 * of the spend instead of 80% — a FOUR-FOLD UNDER-CLAIM that produces a
 * perfectly plausible figure and errors nowhere. lib/live-questions/types.ts
 * already warns about this on the vehicle_private_use answer: "inverting one of
 * them silently claims the private share."
 *
 * Both are branded so a bare `number` cannot cross into either, which makes the
 * wrong assignment a compile error rather than a convention to remember — the
 * same defence `purchasePence`/`paymentOrCreditPence` gives the credit-card
 * statement inversion. The brands are erased at runtime; these are plain numbers
 * in the JSON that reaches the database.
 */

import { afterPrivateUse } from "@/lib/live-questions/apply";
import type { Pence } from "@/lib/statement-parse/money";

declare const workBrand: unique symbol;
declare const privateBrand: unique symbol;

/** The share the subbie says was for work. What Rich's form asks for. */
export type WorkUsePercent = number & { readonly [workBrand]: true };

/** The share that was private. What we store and what `afterPrivateUse` consumes. */
export type PrivateUsePercent = number & { readonly [privateBrand]: true };

/**
 * Validate a raw client number as a work-use percentage. Null when it is not
 * one, so the caller must decide — there is no coercion, because every
 * plausible default here is a fabricated claim.
 *
 * Finite-in-range rather than integer, matching the existing `apportionment`
 * validation: 12.5% is a legitimate answer.
 */
export function asWorkUsePercent(value: number): WorkUsePercent | null {
  if (!Number.isFinite(value)) return null;
  if (value < 0 || value > 100) return null;
  return value as WorkUsePercent;
}

/** Same validation, for a stored private-use figure being read back. */
export function asPrivateUsePercent(value: number): PrivateUsePercent | null {
  if (!Number.isFinite(value)) return null;
  if (value < 0 || value > 100) return null;
  return value as PrivateUsePercent;
}

/**
 * THE ONLY DOOR between the two conventions. Every write of a percentage the
 * subbie gave must pass through here, server-side.
 */
export function privateUsePercentFromWorkUse(
  work: WorkUsePercent,
): PrivateUsePercent {
  return (100 - work) as PrivateUsePercent;
}

/** The reverse, for rendering a stored answer back as the work share Rich asks for. */
export function workUsePercentFromPrivate(
  priv: PrivateUsePercent,
): WorkUsePercent {
  return (100 - priv) as WorkUsePercent;
}

/**
 * What a work-use share claims out of a total — the figure a held card shows as
 * "possible".
 *
 * Delegates to `afterPrivateUse` rather than computing `pence * work / 100`
 * itself. The two are arithmetically identical, which is exactly why the
 * duplicate would never be noticed if one of them changed.
 */
export function applyWorkUse(pence: Pence, work: WorkUsePercent): Pence {
  return afterPrivateUse(pence, privateUsePercentFromWorkUse(work));
}

/**
 * Decimal places a share DERIVED from a typed amount is rounded to before it
 * is stored.
 *
 * Two, not full precision, because on an apportioned card the PERCENTAGE is
 * what gets stored and the claim is computed back out of it: a subbie typing
 * £2,000 of a £7,860 phone bill records 25.45%, and the amount box then shows
 * the £2,000.37 that share actually claims rather than the £2,000 they typed.
 * Storing full precision would make the amount exact but leave the percentage
 * box displaying a rounded figure that disagrees with the stored value, so
 * blurring the percentage box afterwards would move the claim on its own. One
 * stored value both boxes agree on is worth a sub-1% snap.
 */
const DERIVED_SHARE_DECIMALS = 2;

/**
 * The work-use share a declared work amount represents out of a group's total
 * — the inverse of `applyWorkUse`, for the cards that let a subbie give either
 * an amount or a percentage and derive the one they did not type.
 *
 * Null rather than a coerced figure wherever no share is defined: a zero or
 * negative total is not something a part can be a share OF, and a part above
 * the total would be a share over 100%. Same posture as the rest of this
 * module — every plausible default here is a fabricated claim.
 */
export function workUseFromPence(
  part: Pence,
  total: Pence,
): WorkUsePercent | null {
  if (!Number.isFinite(part) || !Number.isFinite(total)) return null;
  if (total <= 0 || part < 0 || part > total) return null;
  const factor = 10 ** DERIVED_SHARE_DECIMALS;
  return asWorkUsePercent(Math.round((part / total) * 100 * factor) / factor);
}
