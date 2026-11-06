/**
 * Resolve a private offer link to the same estimate shown on /estimate/[token].
 * Only an opaque token reaches this module; the monthly-pay answer stays server-side.
 */
import "server-only";

import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { declaredEstimateFrom } from "@/lib/estimate/declared-estimate";
import { loadDeclaredMonthlyPay } from "@/lib/estimate/store";

export type OfferEstimate =
  | { kind: "estimate"; low: number; high: number }
  | { kind: "generic" }
  | { kind: "unavailable" }
  | { kind: "expired" }
  | { kind: "not_found" };

/** Resolve a lead's captured monthly pay without putting the figure in a URL. */
export async function loadOfferEstimateForLead(
  leadId: string,
): Promise<
  Extract<OfferEstimate, { kind: "estimate" | "generic" | "unavailable" }>
> {
  const monthlyPay = await loadDeclaredMonthlyPay(leadId);
  if (monthlyPay === null) return { kind: "generic" };

  const outcome = declaredEstimateFrom(String(monthlyPay));
  if (outcome.kind !== "estimate" || outcome.estimate.noRefundDue)
    return { kind: "unavailable" };

  return {
    kind: "estimate",
    low: outcome.estimate.low,
    high: outcome.estimate.high,
  };
}

/** Unknown and expired links stay distinct, matching the existing estimate page. */
export async function loadOfferEstimate(token: string): Promise<OfferEstimate> {
  const store = getCisDocumentStore();
  const resolved = await store.resolveToken(token);
  if (resolved.status === "not_found") return { kind: "not_found" };
  if (resolved.status === "expired") return { kind: "expired" };

  // `used` marks a single CIS identity submission, not expiry of the link.
  const leadId = await store.findLeadForUnexpiredToken(token);
  if (!leadId) return { kind: "expired" };

  // A gated or no-refund outcome must not fall back to an illustrative range.
  return loadOfferEstimateForLead(leadId);
}
