/**
 * POST /api/stripe/webhook — receive Stripe events (charge outcomes).
 *
 * Runs on the Cloudflare Worker (server). Verifies the Stripe signature, then
 * records standard charges, ad Checkout fulfillment, and full ad refunds.
 *
 * Cloudflare Workers: signature verification MUST use the async
 * `constructEventAsync` with a SubtleCrypto provider (the sync `constructEvent`
 * throws on the Workers runtime). The raw request body must be read verbatim
 * (`request.text()`) — any re-parsing breaks the signature.
 */

import { NextResponse } from "next/server";
import Stripe from "stripe";
import { completeAdCheckout } from "@/lib/billing/complete-ad-checkout";
import { sendPaymentReceipt } from "@/lib/billing/payment-receipt";
import { getPaymentStore } from "@/lib/billing/store";
import { recordAdPurchaseRefund } from "@/lib/billing/upfront-purchase";
import { readEnv } from "@/lib/env";
import { sendReturnLink } from "@/lib/leads/return-link";
import { getLeadStore } from "@/lib/leads/store";
import { isPaidAdOffer } from "@/lib/marketing/ad-offer";
import { getStripe } from "@/lib/stripe/server";

// Never prerender / cache — this mutates.
export const dynamic = "force-dynamic";

// Reused across invocations; SubtleCrypto is available on the Workers runtime.
const cryptoProvider = Stripe.createSubtleCryptoProvider();

export async function POST(request: Request) {
  const stripe = getStripe();
  const webhookSecret = readEnv("STRIPE_WEBHOOK_SECRET");
  if (!stripe || !webhookSecret) {
    // Billing not configured — nothing to verify against.
    return NextResponse.json(
      { ok: false, error: "Not configured." },
      { status: 503 },
    );
  }

  const signature = request.headers.get("stripe-signature");
  if (!signature) {
    return NextResponse.json(
      { ok: false, error: "Missing signature." },
      { status: 400 },
    );
  }

  // Raw body, verbatim — required for signature verification.
  const rawBody = await request.text();

  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(
      rawBody,
      signature,
      webhookSecret,
      undefined,
      cryptoProvider,
    );
  } catch (err) {
    console.error(
      "[billing] webhook signature verification failed",
      err instanceof Error ? err.message : String(err),
    );
    return NextResponse.json(
      { ok: false, error: "Bad signature." },
      { status: 400 },
    );
  }

  const store = getPaymentStore();

  if (event.type === "refund.created" || event.type === "refund.updated") {
    const refund = event.data.object as Stripe.Refund;
    const intentId =
      typeof refund.payment_intent === "string"
        ? refund.payment_intent
        : refund.payment_intent?.id;
    if (refund.status !== "succeeded" || !intentId)
      return NextResponse.json({ received: true });
    const reconciled = await recordAdPurchaseRefund({
      paymentIntentId: intentId,
      amountPence: refund.amount,
      currency: refund.currency,
    });
    if (reconciled === "unavailable")
      return NextResponse.json(
        { error: "ad_refund_unavailable" },
        { status: 503 },
      );
    return NextResponse.json({ received: true });
  }

  if (event.type === "checkout.session.completed") {
    const session = event.data.object as Stripe.Checkout.Session;
    const offer = session.metadata?.offer;
    // Only the ad checkout owns this metadata. Re-read the session from Stripe
    // before recording a purchase or minting any private case link.
    if (isPaidAdOffer(offer)) {
      const completed = await completeAdCheckout(session.id, offer, {
        kind: "webhook",
      });
      if (completed.kind === "duplicate_refunded")
        return NextResponse.json({ received: true });
      if (completed.kind === "unpaid")
        return NextResponse.json({ received: true });
      if (completed.kind === "guided_thank_you")
        return NextResponse.json({ received: true });
      if (completed.kind !== "documents")
        return NextResponse.json(
          { error: "ad_checkout_unavailable" },
          { status: 503 },
        );
      const leadId = completed.leadId;
      const sent = await sendReturnLink({
        leadId,
        mobile: await getLeadStore().mobileFor(leadId),
        declaredMonthlyPay: null,
      });
      if (sent.status === "failed")
        return NextResponse.json(
          { error: "ad_checkout_link_unavailable" },
          { status: 503 },
        );
      return NextResponse.json({ received: true });
    }
  }

  if (
    event.type === "payment_intent.succeeded" ||
    event.type === "payment_intent.payment_failed"
  ) {
    const intent = event.data.object as Stripe.PaymentIntent;
    // Checkout Session completion records ad purchases after Stripe settles.
    // There is no pre-created payment row for this PaymentIntent to update.
    if (isPaidAdOffer(intent.metadata?.offer) && !intent.metadata?.paymentId)
      return NextResponse.json({ received: true });
    const status =
      event.type === "payment_intent.succeeded" ? "succeeded" : "failed";
    const reason =
      status === "failed"
        ? (intent.last_payment_error?.code ??
          intent.last_payment_error?.message ??
          "payment_failed")
        : undefined;
    let saved = await store.updateChargeStatus(intent.id, status, reason);
    if (!saved.ok && intent.metadata?.paymentId) {
      // The signature above authenticates the metadata. A lost creation response
      // leaves our reservation without an intent ID, so bind it only after all
      // purchase identifiers and the agreed price match the stored mandate.
      const record = await store.get(intent.metadata.paymentId);
      // A delayed failure notification cannot undo an already settled charge.
      if (
        record?.status === "succeeded" &&
        record.stripePaymentIntentId === intent.id
      ) {
        // A successful charge may already be persisted by synchronous confirmation.
        // Receipt delivery must still get its own retry/duplicate decision.
        if (
          status === "succeeded" &&
          (await sendPaymentReceipt(record.id, intent.id)) === "retry"
        )
          return NextResponse.json(
            { error: "receipt_unavailable" },
            { status: 503 },
          );
        return NextResponse.json({ received: true });
      }
      const customer =
        typeof intent.customer === "string"
          ? intent.customer
          : intent.customer?.id;
      if (
        record?.status !== "charge_pending" ||
        record.stripePaymentIntentId ||
        (record.leadId ?? "") !== (intent.metadata.leadId ?? "") ||
        record.stripeCustomerId !== customer ||
        record.amountPence !== intent.amount ||
        record.currency !== intent.currency
      ) {
        return NextResponse.json(
          { error: "payment_binding_unavailable" },
          { status: 503 },
        );
      }
      const bound = await store.recordChargeAttempt(record.id, intent.id);
      if (bound.ok)
        saved = await store.updateChargeStatus(intent.id, status, reason);
      if (!bound.ok || !saved.ok)
        return NextResponse.json(
          { error: "payment_binding_unavailable" },
          { status: 503 },
        );
    }
    if (!saved.ok)
      return NextResponse.json(
        { error: "payment_status_unavailable" },
        { status: 503 },
      );
    // The sender rechecks the persisted intent and uses a durable, per-payment claim.
    // Receipt problems never undo a successful payment; pre-send outages can be retried.
    const paymentId = saved.id ?? intent.metadata?.paymentId;
    if (
      status === "succeeded" &&
      paymentId &&
      (await sendPaymentReceipt(paymentId, intent.id)) === "retry"
    )
      return NextResponse.json(
        { error: "receipt_unavailable" },
        { status: 503 },
      );
  }

  // Return 200 quickly so Stripe doesn't retry.
  return NextResponse.json({ received: true }, { status: 200 });
}
