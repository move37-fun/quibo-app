/**
 * The customer MFA decision — PURE, no I/O, no Supabase import.
 *
 * Three inputs in, one of three answers out. It lives apart from the code that
 * reads those inputs so the rule can be asserted exhaustively without a network
 * or a session, the same way isSupportedTaxRegion and allowanceTreatment are
 * kept separate from their callers.
 *
 * ENFORCEMENT IS APP-LAYER HERE, NOT RLS, and that is not a shortcut. The
 * standard Supabase advice is a restrictive policy keyed on the aal claim, but
 * every table in this project has RLS enabled with NO policies and all reads go
 * through the service-role client (lib/supabase/server.ts), which bypasses RLS
 * entirely. Such a policy would protect nothing while looking exactly like the
 * control an attestation describes.
 */

/** The two assurance levels Supabase recognises. */
export type AssuranceLevel = "aal1" | "aal2";

/**
 * What the caller should do:
 *  - allow      — serve the request
 *  - challenge  — a verified factor exists but has not been presented
 *  - enrol      — MFA is mandatory and this customer holds no factor yet
 */
export type GateDecision = "allow" | "challenge" | "enrol";

/** The one field of Supabase's `Factor` this decision depends on. */
export interface FactorLike {
  readonly status: string;
}

/**
 * Whether the user holds a factor we should enforce.
 *
 * VERIFIED ONLY. An abandoned enrolment leaves an `unverified` factor behind,
 * and treating that as enrolled would challenge someone for a code nothing is
 * generating — locking them out of their own return with no self-service way
 * back. Factor type is deliberately not filtered: any verified second factor
 * is a second factor.
 */
export function hasVerifiedFactor(
  factors: readonly FactorLike[] | null | undefined,
): boolean {
  return (factors ?? []).some((factor) => factor.status === "verified");
}

/**
 * Normalise the JWT's `aal` claim. Supabase's rule is that a JWT without the
 * claim is aal1; anything unrecognised degrades the same way, which fails safe
 * — an enrolled customer gets challenged rather than waved through.
 */
export function assuranceLevelFrom(claim: unknown): AssuranceLevel {
  return claim === "aal2" ? "aal2" : "aal1";
}

/**
 * The rule. Note the ordering: enrolment is checked BEFORE `required`, because
 * a customer who opted in must be protected even while MFA is optional for
 * everyone else. Reversing these two lines is what turns this feature into
 * security theatre.
 *
 * `level` IS NOT EVIDENCE THAT A FACTOR EXISTS, which is why `enrolled` is a
 * separate input rather than something inferred from aal2. Enrol, reach aal2,
 * then unenrol: the session keeps the assurance level it earned while the
 * factor that earned it is gone. Under mandatory MFA that customer owes a new
 * factor, so they get `enrol` — reading aal2 as proof of one would let them sit
 * indefinitely with none.
 */
export function customerGateDecision({
  enrolled,
  level,
  required,
}: {
  enrolled: boolean;
  level: AssuranceLevel;
  required: boolean;
}): GateDecision {
  if (enrolled) return level === "aal2" ? "allow" : "challenge";
  return required ? "enrol" : "allow";
}
