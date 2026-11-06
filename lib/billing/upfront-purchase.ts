import "server-only";
import {
  AD_OFFER,
  type AdOffer,
  type PaidAdOffer,
} from "@/lib/marketing/ad-offer";
import { getServiceSupabase } from "@/lib/supabase/server";

export interface UpfrontPurchase {
  id: string;
  leadId: string;
  amountPence: number;
  offer: AdOffer | PaidAdOffer;
  authorizationId: string | null;
  paymentIntentId: string;
}

/** A paid ad purchase exists before the customer's return is prepared. */
export async function upfrontPurchaseForLead(
  leadId: string,
): Promise<UpfrontPurchase | null> {
  const db = getServiceSupabase();
  if (!db) return null;
  const { data, error } = await db
    .from("payments")
    .select(
      "id, lead_id, cohort, amount_pence, currency, status, return_authorization_id, stripe_payment_intent_id",
    )
    .eq("lead_id", leadId)
    .eq("status", "succeeded")
    .in("cohort", [
      AD_OFFER.preparation.cohort,
      AD_OFFER.guided.cohort,
      AD_OFFER.upfront_49.cohort,
      AD_OFFER.guided_149.cohort,
    ])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("Could not verify upfront purchase");
  if (!data) return null;
  const offer: AdOffer | PaidAdOffer =
    data.cohort === AD_OFFER.guided.cohort
      ? "guided"
      : data.cohort === AD_OFFER.upfront_49.cohort
        ? "upfront_49"
        : data.cohort === AD_OFFER.guided_149.cohort
          ? "guided_149"
          : "preparation";
  if (
    data.currency !== "gbp" ||
    data.amount_pence !== AD_OFFER[offer].amountPence
  )
    throw new Error("Upfront purchase amount mismatch");
  return {
    id: String(data.id),
    leadId: String(data.lead_id),
    amountPence: data.amount_pence,
    offer,
    authorizationId: data.return_authorization_id ?? null,
    paymentIntentId: String(data.stripe_payment_intent_id),
  };
}

/** Idempotent on Stripe's unique PaymentIntent id. No return entitlement is granted yet. */
export async function recordUpfrontPurchase(input: {
  leadId: string;
  offer: AdOffer | PaidAdOffer;
  customerId: string;
  paymentIntentId: string;
}): Promise<boolean> {
  const db = getServiceSupabase();
  if (!db) return false;
  const existing = await upfrontPurchaseForLead(input.leadId);
  if (existing)
    return (
      existing.offer === input.offer &&
      existing.paymentIntentId === input.paymentIntentId
    );
  const { error } = await db.from("payments").insert({
    lead_id: input.leadId,
    cohort: AD_OFFER[input.offer].cohort,
    stripe_customer_id: input.customerId,
    stripe_payment_intent_id: input.paymentIntentId,
    amount_pence: AD_OFFER[input.offer].amountPence,
    currency: "gbp",
    status: "succeeded",
  });
  if (!error) return true;
  // A concurrent return/callback may have inserted the same Stripe charge.
  const after = await upfrontPurchaseForLead(input.leadId);
  return (
    after?.offer === input.offer &&
    after.paymentIntentId === input.paymentIntentId
  );
}
