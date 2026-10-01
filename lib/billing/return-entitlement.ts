import "server-only";
import { isBillingEligible, isFreeFilingCohort } from "@/config/billing";
import { getPaymentStore } from "@/lib/billing/store";
import { getLeadStore } from "@/lib/leads/store";

/** A clean return is available only after a confirmed charge, or to a free cohort. */
export async function returnEntitlement(
  leadId: string,
): Promise<
  | { kind: "ready" }
  | { kind: "card_required" | "payment_pending" | "payment_failed" }
> {
  const cohort = await getLeadStore().cohortFor(leadId);
  if (isFreeFilingCohort(cohort)) return { kind: "ready" };
  if (!isBillingEligible(cohort)) return { kind: "payment_pending" };
  const store = getPaymentStore();
  // A later replacement mandate must never hide a previously paid return.
  if (await store.successfulPaymentForLead(leadId)) return { kind: "ready" };
  const payment = await store.latestMandateForLead(leadId);
  if (!payment) return { kind: "card_required" };
  if (payment.status === "succeeded") return { kind: "ready" };
  if (payment.status === "failed") return { kind: "payment_failed" };
  return { kind: "payment_pending" };
}
