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
 * Signals 1–5 — fuel; garage, repairs, servicing or MOT; insurance, vehicle tax
 * or breakdown cover; rental; purchase or finance — all reach us as `motor_and_fuel`
 * proposals. Our categoriser does not distinguish a fuel receipt from a garage bill,
 * and does not need to: any one of them triggers the section.
 *
 * Signal 6, an existing vehicle record, arrives as a `knownVehicles` row and
 * triggers the section with no motor spend at all.
 *
 * Signal 7, a customer-declared vehicle cost, is deliberately not detected by
 * this predicate. A cost the subbie raises that we never found reaches the return
 * through the "Anything else?" card instead — the same route home working takes.
 * Trying to detect it here would be circular: the subbie can only declare a vehicle
 * cost on a vehicle section they have already been shown.
 *
 * Rich is explicit about why this is a disjunction: "absence of a garage bill
 * alone does not establish absence of vehicle costs". A fuel-only subbie still
 * gets the card.
 *
 * ⚠️ `vehicleGroupsFrom` used to live here, filtering `proposals` on
 * `p.outcome.kind === "proposed" && p.outcome.category === "motor_and_fuel"`.
 * That filter had its own opinion about "what counts as motor spend",
 * DIFFERENT from `applyAnswers`' — a `personal`/`unplaceable`/
 * `never_allowable` group the customer had RESCUED into `motor_and_fuel` is
 * never `proposed`, so it matched neither this filter nor the per-merchant
 * loop's own motor check, and vanished from the page entirely while
 * `applyAnswers` still confirmed it. `build.ts`'s main loop now accumulates
 * the motor-effective groups itself, keyed on the SAME `effectiveCategory`
 * call `applyAnswers` uses, and hands the result straight to the two
 * functions below — one decision-maker, per effective-category.ts's module
 * doc, rather than this module re-deriving a second one.
 */
import type { MerchantGroup } from "@/lib/expense-categorise/types";
import type { Vehicle } from "@/lib/live-questions/method-lock";

/**
 * Whether the vehicle section appears at all.
 *
 * Deliberately NOT "is there a fuel payment": that reading is the mistake Rich
 * calls out, and it hides the section from a subbie whose only vehicle evidence
 * is an insurance direct debit or a van already on record.
 *
 * `motorGroups` is the caller's already-selected effective motor spend (see
 * the module doc above) — this function only counts it.
 */
export function hasVehicleEvidence(
  motorGroups: readonly MerchantGroup[],
  knownVehicles: readonly Vehicle[],
): boolean {
  if (knownVehicles.length > 0) return true;
  return motorGroups.length > 0;
}
