/**
 * Mileage vs actual motor costs — the customer's choice, and the lock that
 * carries it forward.
 *
 * KEYED ON THE PERSON, NOT THE CASE (see the store): a new tax year means a new
 * lead row, so keying on the case is exactly how a subbie silently switches
 * methods across two returns we filed.
 *
 * THE VEHICLE-CHANGE EXCEPTION IS NOT IMPLEMENTED, on purpose. HMRC's published
 * rule turns on changing VEHICLE, not on changing year; what is recorded from
 * Aaron is only "do not switch between mileage and actuals from year to year".
 * The narrower recorded rule is what ships — inventing an authoritative rule is
 * the failure the sign-off gates exist to prevent. Open with him: see the Things
 * task "Get Aaron to confirm the mileage rates and the method-lock switching rule".
 */
import type { Answer } from "./types";

export type ExpenseMethod = "mileage" | "actuals";

export interface MethodLock {
  method: ExpenseMethod;
  /** ISO timestamp the choice was made. */
  chosenAt: string;
  /** The tax year it was first chosen in, e.g. "2025/26". */
  firstTaxYear: string;
}

/**
 * True when motor spend must be dropped entirely.
 *
 * `null` returns FALSE: no lock means the question has not been asked, which is
 * not the same as a decision to exclude. Collapsing the two would silently
 * discard a legitimate motor claim.
 */
export function excludesMotorSpend(lock: MethodLock | null): boolean {
  return lock?.method === "mileage";
}

/** The lock implied by an answer, or null when the answer is not the method question. */
export function lockFromAnswer(
  answer: Answer,
  taxYear: string,
  chosenAt: string,
): MethodLock | null {
  if (answer.kind !== "motor_method") return null;
  return { method: answer.method, chosenAt, firstTaxYear: taxYear };
}
