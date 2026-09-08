/**
 * The vehicle card — the only card that is NOT one merchant group.
 *
 * Rich's van section adds up "fuel, repairs, servicing, MOT, insurance, vehicle
 * tax and breakdown cover". Those all categorise as `motor_and_fuel` but arrive
 * as DIFFERENT merchant groups (Shell, a garage, an insurer, DVLA), so the card
 * aggregates them.
 *
 * ⚠️ The section trigger is a DISJUNCTION of seven signals:
 * 1. Fuel (e.g. Shell)
 * 2. Garage, repairs, servicing or MOT
 * 3. Insurance, vehicle tax or breakdown cover
 * 4. Rental
 * 5. Purchase or finance
 * 6. An existing vehicle record
 * 7. A customer-declared vehicle cost
 *
 * The first six all reach us as `motor_and_fuel` proposals — our categoriser
 * does not distinguish fuel from a garage bill, and it does not need to: any
 * one of them triggers the section. The seventh is an existing vehicle record,
 * which triggers it with no motor spend at all.
 *
 * Rich is explicit about why this is a disjunction: "absence of a garage bill
 * alone does not establish absence of vehicle costs". A fuel-only subbie still
 * gets the card.
 */
import type { MerchantGroup, Proposal } from "@/lib/expense-categorise/types";
import type { Vehicle } from "@/lib/live-questions/method-lock";

/**
 * Every motor group, in proposal order. The vehicle card's `groups`.
 */
export function vehicleGroupsFrom(
  proposals: readonly Proposal[],
): readonly MerchantGroup[] {
  return proposals
    .filter(
      (p) =>
        p.outcome.kind === "proposed" &&
        p.outcome.category === "motor_and_fuel",
    )
    .map((p) => p.group);
}

/**
 * Whether the vehicle section appears at all.
 *
 * Deliberately NOT "is there a fuel payment": that reading is the mistake Rich
 * calls out, and it hides the section from a subbie whose only vehicle evidence
 * is an insurance direct debit or a van already on record.
 */
export function hasVehicleEvidence(
  proposals: readonly Proposal[],
  knownVehicles: readonly Vehicle[],
): boolean {
  if (knownVehicles.length > 0) return true;
  return vehicleGroupsFrom(proposals).length > 0;
}
