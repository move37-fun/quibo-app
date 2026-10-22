/**
 * How a lead's consent was obtained — the app-side single source of truth for
 * `leads.consent_method`, mirrored by the CHECK constraint in
 * supabase/migrations/20260729120000_lead_consent_provenance.sql. Adding a method means
 * changing BOTH (a migration to widen the constraint, and this array).
 *
 * This exists because `consent = true` alone cannot be defended. UK GDPR Art. 7(1)
 * requires the controller to demonstrate consent — who, when, what they were shown, and
 * HOW — and a bare boolean makes "ticked our checkbox" indistinguishable from "an
 * operator set the flag while importing a spreadsheet".
 *
 * Pure + framework-agnostic so the API route, the import script's mapper, and the tests
 * all agree on what a valid method is. Deliberately no labels map: lib/admin/format-cell
 * renders the raw value, and one source avoids a table column and a detail card
 * disagreeing about wording.
 */

export const CONSENT_METHODS = [
  /** The calculator's own capture step (components/Calculator.tsx). */
  "web_form",
  /** A Meta (Facebook/Instagram) lead-ads form, imported as a cohort. */
  "meta_lead_form",
  /** Internal AI test case, created only through an authorized admin service. */
  "admin_test",
] as const;

export type ConsentMethod = (typeof CONSENT_METHODS)[number];

/**
 * What a lead captured through the app gets — matches the column default, which exists
 * for the deploy gap where the live worker does not yet write this column.
 */
export const DEFAULT_CONSENT_METHOD: ConsentMethod = "web_form";

/**
 * Narrow an untrusted value (a DB row, a script argument) to a known method. Exact match
 * only — no trimming or case-folding, because the DB stores the canonical lower_snake
 * form and a near-miss should fail loudly rather than be silently coerced into a claim
 * about someone's legal basis.
 *
 * Note this is NOT used to validate request bodies: `consent_method` is server-determined
 * (see app/api/leads/route.ts). A client must never be able to assert that its consent
 * came from somewhere else.
 */
export function isConsentMethod(value: unknown): value is ConsentMethod {
  return (
    typeof value === "string" &&
    (CONSENT_METHODS as readonly string[]).includes(value)
  );
}
