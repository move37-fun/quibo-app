import "server-only";
import { isBillingEligible } from "@/config/billing";
import { getStripe } from "@/lib/stripe/server";
import { getPaymentStore, type PaymentRecord } from "./store";

/** Resolve the setup the customer actually confirmed, scoped to the verified case. */
export async function confirmedMandateForLead(
  leadId: string,
  paymentId?: string,
): Promise<PaymentRecord | null> {
  const store = getPaymentStore();
  const payment = paymentId
    ? await store.get(paymentId)
    : await store.latestMandateForLead(leadId);
  // A payment id selects a record; it never proves ownership or successful setup.
  if (!payment || payment.leadId !== leadId) return null;
  if (payment.status !== "mandate_pending") return payment;
  if (!isBillingEligible(payment.cohort) || !payment.stripeSetupIntentId)
    return payment;
  const stripe = getStripe();
  if (!stripe) return payment;
  try {
    const setup = await stripe.setupIntents.retrieve(
      payment.stripeSetupIntentId,
    );
    const customerId =
      typeof setup.customer === "string" ? setup.customer : setup.customer?.id;
    const paymentMethodId =
      typeof setup.payment_method === "string"
        ? setup.payment_method
        : setup.payment_method?.id;
    // A method can exist before authentication finishes. Only succeeded setup
    // for this stored customer and case may unlock the explicit payment action.
    if (
      setup.status !== "succeeded" ||
      customerId !== payment.stripeCustomerId ||
      setup.metadata?.leadId !== leadId ||
      !paymentMethodId
    )
      return payment;
    if (!(await store.attachPaymentMethod(payment.id, paymentMethodId)).ok)
      return payment;
    return {
      ...payment,
      stripePaymentMethodId: paymentMethodId,
      status: "mandate_saved",
    };
  } catch {
    // A Stripe or persistence outage cannot become permission to charge.
    console.error("[billing] could not verify completed card setup");
    return payment;
  }
}
