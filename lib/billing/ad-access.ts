import "server-only";
import { upfrontPurchaseForLead } from "@/lib/billing/upfront-purchase";
import { AD_OFFER, type PaidAdOffer } from "@/lib/marketing/ad-offer";
import { getServiceSupabase } from "@/lib/supabase/server";

export type AdAccess = "allowed" | "payment_required" | "unavailable";

/** Check the lead's write-once offer and a matching succeeded Stripe purchase. */
export async function requireAdPurchase(leadId: string): Promise<AdAccess> {
  if (!leadId) return "unavailable";
  const db = getServiceSupabase();
  if (!db) return "unavailable";
  try {
    const { data, error } = await db
      .from("leads")
      .select("cohort")
      .eq("id", leadId)
      .maybeSingle();
    if (error || !data) return "unavailable";
    const offer: PaidAdOffer | null =
      data.cohort === AD_OFFER.upfront_49.cohort
        ? "upfront_49"
        : data.cohort === AD_OFFER.guided_149.cohort
          ? "guided_149"
          : null;
    if (!offer) return "allowed";
    // Guided cases are handled by staff after payment, not by the self-service journey.
    if (offer === "guided_149") return "unavailable";
    const purchase = await upfrontPurchaseForLead(leadId);
    return purchase?.offer === offer ? "allowed" : "payment_required";
  } catch (error) {
    console.error(
      "[ad-access] purchase verification failed",
      error instanceof Error ? error.message : String(error),
    );
    return "unavailable";
  }
}
