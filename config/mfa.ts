/**
 * ============================================================================
 *  CUSTOMER MFA — TWO GATES, ONE OF THEM A FUNNEL DECISION
 * ============================================================================
 *
 *  Env-driven, unset ⇒ false, mirroring CUSTOMER_DASHBOARD_ENABLED
 *  (config/customer-dashboard.ts): non-secret Worker vars, so "on for staging"
 *  and "on for production" stay separate decisions.
 *
 *  WHY TWO. They answer different questions and must not be collapsed:
 *
 *   - CUSTOMER_MFA_ENABLED — does the enrolment surface exist here at all?
 *     Lets this ship dark and light staging before production, and is the
 *     retreat if lockout support load proves worse than the risk it removes.
 *
 *   - CUSTOMER_MFA_REQUIRED — must EVERY customer hold a factor? This is the
 *     one that changes the funnel: mandatory TOTP in front of a subbie who
 *     wants a tax refund is real signup friction on a self-serve journey about
 *     to take paid traffic. It is deliberately NOT ours to flip on our own —
 *     it waits on what Plaid actually requires for attestation 4. It is also
 *     the ONLY thing that makes that attestation tickable; see
 *     docs/superpowers/specs/2026-08-26-customer-dashboard-mfa-design.md.
 *
 *  NEITHER FLAG GATES PER-USER ENFORCEMENT. A customer holding a verified
 *  factor is challenged regardless — see lib/auth/mfa-gate.ts. Switching
 *  CUSTOMER_MFA_ENABLED back off withdraws the enrolment UI; it must never
 *  silently downgrade someone who already relies on the factor they enrolled.
 *
 *  SERVER-SIDE ONLY, like every flag in config/.
 * ============================================================================
 */

import { readEnv } from "@/lib/env";

/** Whether the customer MFA enrolment surface exists in this environment. */
export const CUSTOMER_MFA_ENABLED = readEnv("CUSTOMER_MFA_ENABLED") === "true";

const REQUIRED_REQUESTED = readEnv("CUSTOMER_MFA_REQUIRED") === "true";

/**
 * Whether every customer must hold a factor. DERIVED, and deliberately so:
 * REQUIRED without ENABLED would demand a factor while offering no route to
 * enrol one, so it degrades to false rather than bricking the dashboard. Same
 * fail-toward-answerable choice incomeTaxBandsFor makes for a closed rates
 * gate — and note the direction: failing "closed" here would lock every
 * customer out of their own refund, which is an outage, not a control.
 */
export const CUSTOMER_MFA_REQUIRED = REQUIRED_REQUESTED && CUSTOMER_MFA_ENABLED;
