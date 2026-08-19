/**
 * Which billing cohort a lead belongs to — the value `isBillingEligible` gates on,
 * and therefore the thing that decides whether someone can be charged at all.
 *
 * THE POLICY. Gabriel, 12 Aug 2026: "we only charge once we've surpassed the first
 * 20 clients." So a lead with no cohort yet gets the free one while fewer than
 * `FREE_CLIENT_ALLOWANCE` clients have been served, and the paid one after that.
 *
 * WHAT "SERVED" MEANS, and it is an interpretation: a distinct lead in
 * `return_authorisations` — a client whose return we have authorised and handed
 * over. That is the same event Rich's charge trigger fires on, which is why it is
 * the natural counter. `leads.status` is NOT usable: every row on production still
 * reads 'new', including the one client already served, so it counts nothing.
 *
 * CROSSING 20 IS NOT THE TRIGGER. The count decides when we MAY start charging;
 * `PAID_COHORT_ASSIGNMENT_ENABLED` decides that we do. While that flag is shut this
 * function keeps handing out the free cohort however many clients have been served —
 * see config/billing.ts for why a row count was not fit to start taking money.
 *
 * WRITE-ONCE, deliberately. Once a lead has a cohort it is never re-decided, even
 * if the count later crosses the threshold. Otherwise a customer's price could
 * change because OTHER clients were served after they signed up — and the amount
 * they authorised is the amount we charge (see lib/billing/charge.ts).
 *
 * FAILS CLOSED. If the served count cannot be established, this returns null rather
 * than falling through to the paid cohort: an outage must not start charging people.
 * Nothing here can charge anyone on its own — `BILLING_ENABLED` is still the outer
 * gate, and the resolved cohort still has to pass `isBillingEligible`.
 */

import "server-only";
import {
  cohortForServedCount,
  FREE_CLIENT_ALLOWANCE,
  PAID_COHORT_ASSIGNMENT_ENABLED,
} from "@/config/billing";
import { getLeadStore } from "@/lib/leads/store";
import { getAuthorisationStore } from "@/lib/recompute/authorisation-store";

/**
 * The lead's cohort, assigning one on first use. Returns null when no cohort can be
 * established — which `isBillingEligible` refuses, so the caller needs no special case.
 */
export async function resolveCohortForLead(
  leadId: string,
): Promise<string | null> {
  const leads = getLeadStore();

  // Already decided — never recount, never re-price.
  const stored = await leads.cohortFor(leadId);
  if (stored) return stored;

  const served = await getAuthorisationStore().servedClientCount();
  if (typeof served !== "number" || !Number.isFinite(served) || served < 0) {
    console.error(
      "[billing] served-client count unavailable; refusing to assign",
    );
    return null;
  }

  // Nothing else watches the ledger, so say so here or the day we became free to
  // charge passes unremarked — that silence was half the argument for gating the
  // promotion in the first place. Logged per assignment rather than once, because a
  // Worker isolate keeps no state we could dedupe against.
  if (served >= FREE_CLIENT_ALLOWANCE && !PAID_COHORT_ASSIGNMENT_ENABLED) {
    console.warn(
      `[billing] ${served} clients served (allowance ${FREE_CLIENT_ALLOWANCE}); still assigning the free cohort because PAID_COHORT_ASSIGNMENT_ENABLED is false`,
    );
  }

  // Conditional write, so a concurrent request cannot produce two different
  // answers: the store returns whatever actually stuck, and that is what we use.
  return await leads.assignCohortIfUnset(
    leadId,
    cohortForServedCount(served, PAID_COHORT_ASSIGNMENT_ENABLED),
  );
}
