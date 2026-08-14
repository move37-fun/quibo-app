/**
 * Mileage vs actual motor costs — the customer's choice, and the lock that
 * carries it forward.
 *
 * KEYED ON THE VEHICLE, per HMRC's published rule. Aaron ruled on 2026-08-10
 * that the published rule governs rather than the broader one previously
 * recorded from him: "hmrc one is correct, mine was more broad. If it's easy to
 * build the split per hmrc then I think we do that." From gov.uk: "Once you use
 * the flat rates for a vehicle, you must continue to do so as long as you use
 * that vehicle for your business", and "You do not have to use flat rates for
 * all your vehicles."
 *
 * So a lock is per (person, vehicle) — see the migration. Two things the older
 * per-person lock got wrong, and which the tests now pin:
 *   - a subbie who changes van mid-claim keeps the old method under a per-person
 *     lock; under HMRC's rule a NEW vehicle is a fresh choice;
 *   - a subbie with two vehicles gets one method under a per-person lock; HMRC
 *     lets him run mileage on one and actual costs on the other at once.
 *
 * The lock still carries ACROSS TAX YEARS, which is what it was built for: a new
 * tax year means a new lead row, so keying on the case would be how a subbie
 * silently switches methods across two returns we filed. Vehicle, not case.
 */
import type { Answer } from "./types";

export type ExpenseMethod = "mileage" | "actuals";

/**
 * A work vehicle, as the customer named it.
 *
 * The label is their own words ("White Transit") and exists so a returning
 * subbie can tell their own vehicles apart when asked whether this is the same
 * one as last year. Deliberately NOT a registration number — that is
 * DVLA-identifiable personal data, and nothing here needs to identify the
 * vehicle to anyone but its owner.
 */
export interface Vehicle {
  id: string;
  label: string;
  /** What kind of vehicle it is — see `VehicleKind`. */
  kind: VehicleKind;
}

/**
 * What kind of vehicle this is, and the ONLY reason we ask.
 *
 * HMRC's approved mileage rates are per vehicle type: 45p/25p for cars and vans,
 * but **24p for motorcycles**. `MILEAGE_RATE_TIERS` holds the car-and-van table
 * only, so applying it to a motorcycle claims nearly double the approved rate —
 * on a figure the subbie signs, in the over-claiming direction this product
 * exists to avoid, and it would reconcile perfectly against every other box.
 *
 * Aaron ruled out BUILDING the motorcycle rate on 2026-08-10 ("motorcycle
 * complicates things and would be extremely rare… I don't think it's worth the
 * build") and offered three ways to cover the gap without choosing one. This is
 * the second: ask outright, and route a motorcycle to a human rather than to a
 * rate we have not built. It costs one radio button and errs conservative,
 * where assuming nobody rides errs generous and silently.
 */
export type VehicleKind = "car_van" | "motorcycle";

/** The default for a vehicle recorded before we asked — see the migration. */
export const DEFAULT_VEHICLE_KIND: VehicleKind = "car_van";

/** Narrow an untrusted string to a `VehicleKind`. */
export function isVehicleKind(value: unknown): value is VehicleKind {
  return value === "car_van" || value === "motorcycle";
}

/**
 * One vehicle's method. The shape every per-vehicle decision below reads.
 *
 * Deliberately SMALLER than `MethodLock`, and the split carries the two roles
 * apart. A LOCK is a cross-year constraint — "this van has been on mileage since
 * 2025/26, and may not switch" — enforced once, at the write boundary in
 * app/api/dashboard/answers/route.ts. A `VehicleMethod` is this year's recorded
 * fact, read from the lead's own `motor_method` answers, and is what decides
 * which spend is claimed. Reading claims off the LOCKS instead would let a van
 * sold two years ago (whose lock is permanent, because locks are evidence) vote
 * on this year's fuel.
 */
export interface VehicleMethod {
  /** `vehicles.id`. */
  vehicleId: string;
  method: ExpenseMethod;
}

export interface MethodLock extends VehicleMethod {
  /** ISO timestamp the choice was made. */
  chosenAt: string;
  /** The tax year it was first chosen in, e.g. "2025/26". */
  firstTaxYear: string;
}

/**
 * The per-vehicle methods recorded on THIS case, from its own answers.
 *
 * The lead's answers are the per-tax-year record; the locks are the constraint
 * those answers must satisfy, and the route refuses an answer that contradicts
 * one. So by the time an answer is stored the two agree, and the answer is the
 * one with the year's mileage on it.
 */
export function methodsFromAnswers(
  answers: readonly Answer[],
): readonly VehicleMethod[] {
  return answers.flatMap((a) =>
    a.kind === "motor_method"
      ? [{ vehicleId: a.vehicleId, method: a.method }]
      : [],
  );
}

/**
 * What happens to a motor cost.
 *
 * THREE-VALUED, and the third value is the reason this type exists. Under a
 * per-person lock "drop motor spend?" was one boolean for the whole case. Once
 * one vehicle can be on mileage while another is on actuals, a motor cost whose
 * vehicle nobody has named yet is neither claimable nor excludable — it is
 * UNATTRIBUTED, and must stay an outstanding question rather than defaulting
 * either way. Defaulting to `claim` over-claims (mileage already covers it);
 * defaulting to `drop` silently loses a real cost on the actuals vehicle.
 */
export type MotorDisposition = "claim" | "drop" | "unattributed";

/** The lock governing `vehicleId`, or null when that vehicle has no choice yet. */
export function lockForVehicle(
  locks: readonly MethodLock[],
  vehicleId: string,
): MethodLock | null {
  return locks.find((l) => l.vehicleId === vehicleId) ?? null;
}

/** The recorded method for `vehicleId` on this case, or null when unrecorded. */
export function methodForVehicle(
  methods: readonly VehicleMethod[],
  vehicleId: string,
): VehicleMethod | null {
  return methods.find((m) => m.vehicleId === vehicleId) ?? null;
}

/**
 * True when motor spend on THIS vehicle must be dropped entirely.
 *
 * `null` returns FALSE: no lock means the question has not been asked for this
 * vehicle, which is not the same as a decision to exclude. Collapsing the two
 * would silently discard a legitimate motor claim.
 */
export function excludesMotorSpend(lock: VehicleMethod | null): boolean {
  return lock?.method === "mileage";
}

/**
 * True when the case's vehicles are split across both methods.
 *
 * This is the ONE condition under which motor spend has to be attributed to a
 * particular vehicle before it can be claimed or dropped. When every vehicle
 * shares a method the answer is the same for all of them, so a single-vehicle
 * subbie — and a two-van subbie who chose actuals for both — is never asked
 * which vehicle a receipt belongs to.
 */
export function methodsDisagree(methods: readonly VehicleMethod[]): boolean {
  return (
    methods.some((m) => m.method === "mileage") &&
    methods.some((m) => m.method === "actuals")
  );
}

/**
 * What to do with one motor cost, given the case's locks and the vehicle the
 * customer attributed it to (null when they have not been asked, or have not
 * answered).
 *
 * THE SINGLE DECISION POINT. `questions.ts` and `apply.ts` must both read this
 * — when they disagreed about a category, a claim could be applied under one
 * rule and asked about under another, which is the failure `effectiveCategory`
 * was introduced to end. The same hazard applies here with more money on it: a
 * per-case guard that silently keeps working against a per-vehicle lock would
 * drop motor spend for BOTH vehicles of a two-vehicle subbie.
 */
export function motorDisposition(
  methods: readonly VehicleMethod[],
  attributedVehicleId: string | null,
): MotorDisposition {
  // Nothing recorded yet for any vehicle — the method question is still
  // outstanding, and until it is answered no motor cost is dropped. Same
  // posture as `excludesMotorSpend(null)`.
  if (methods.length === 0) return "claim";

  if (!methodsDisagree(methods)) {
    // Every vehicle shares a method, so attribution cannot change the answer.
    return excludesMotorSpend(methods[0]) ? "drop" : "claim";
  }

  if (attributedVehicleId === null) return "unattributed";

  const method = methodForVehicle(methods, attributedVehicleId);
  // An attribution naming a vehicle with no recorded method (a stale client, a
  // vehicle dropped from the roster) is not a decision — fail back to
  // outstanding rather than guessing a method for it.
  if (method === null) return "unattributed";
  return excludesMotorSpend(method) ? "drop" : "claim";
}

/**
 * The vehicles running on `method`, in roster order.
 *
 * Recompute needs the mileage set to total business miles, and the actuals set
 * to know which vehicles can carry a missing-costs answer.
 */
export function vehiclesOnMethod(
  methods: readonly VehicleMethod[],
  method: ExpenseMethod,
): readonly string[] {
  return methods.filter((m) => m.method === method).map((m) => m.vehicleId);
}

/** The lock implied by an answer, or null when the answer is not the method question. */
export function lockFromAnswer(
  answer: Answer,
  taxYear: string,
  chosenAt: string,
): MethodLock | null {
  if (answer.kind !== "motor_method") return null;
  return {
    vehicleId: answer.vehicleId,
    method: answer.method,
    chosenAt,
    firstTaxYear: taxYear,
  };
}
