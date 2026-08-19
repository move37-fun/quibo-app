/**
 * Which billing cohort a lead belongs to — the value `isBillingEligible` gates on,
 * and therefore the thing that decides whether someone can be charged at all.
 *
 * THE POLICY. Gabriel, 12 Aug 2026: "we only charge once we've surpassed the first
 * 20 clients." So a lead with no cohort yet gets the LAUNCH cohort while fewer than
 * `LAUNCH_COHORT_ALLOWANCE` clients have been served, and the paid one after that.
 *
 * ⚠️ THAT IS A PRICE BOUNDARY, NOT A FREE/PAID ONE — changed 19 Aug 2026. Both
 * cohorts are chargeable now: the launch cohort pays the £10 review price, the paid
 * cohort pays the published £49/£99 bands. So what this function decides is HOW MUCH
 * a lead is charged, not WHETHER they can be. See config/billing.ts.
 *
 * WHAT "SERVED" MEANS, and it is an interpretation: a distinct lead in
 * `return_authorisations` — a client whose return we have authorised and handed
 * over. That is the same event Rich's charge trigger fires on, which is why it is
 * the natural counter. `leads.status` is NOT usable: every row on production still
 * reads 'new', including the one client already served, so it counts nothing.
 *
 * WRITE-ONCE, deliberately. Once a lead has a cohort it is never re-decided, even
 * if the count later crosses the threshold. Otherwise a customer's price could
 * change because OTHER clients were served after they signed up — and the amount
 * they authorised is the amount we charge (see lib/billing/charge.ts).
 *
 * FAILS CLOSED. If the served count cannot be established, this returns null rather
 * than falling through to the paid cohort — which `isBillingEligible` refuses
 * outright, so an outage cannot charge anyone, and in particular cannot charge a
 * launch-cohort customer the £99 band by defaulting to the wrong cohort.
 * Nothing here can charge anyone on its own — `BILLING_ENABLED` is still the outer
 * gate, and the resolved cohort still has to pass `isBillingEligible`.
 */

import "server-only";
import { cohortForServedCount } from "@/config/billing";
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

  // Conditional write, so a concurrent request cannot produce two different
  // answers: the store returns whatever actually stuck, and that is what we use.
  return await leads.assignCohortIfUnset(leadId, cohortForServedCount(served));
}
