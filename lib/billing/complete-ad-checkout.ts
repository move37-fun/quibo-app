import "server-only";
import { AD_EARLY_START_VERSION } from "@/config/ad-checkout-consent";
import { TAX_YEAR } from "@/config/tax-rates";
import { createCustomerAccount } from "@/lib/auth/customer-account";
import { hashAdCheckoutProof } from "@/lib/billing/ad-checkout-proof";
import {
  getAdCheckoutEntry,
  markAdCheckoutComplete,
} from "@/lib/billing/ad-payment-link";
import { ensureAdUploadToken } from "@/lib/billing/ad-upload-link";
import {
  recordUpfrontPurchase,
  upfrontPurchaseForLead,
} from "@/lib/billing/upfront-purchase";
import { readEnv } from "@/lib/env";
import { getLeadStore, type Lead } from "@/lib/leads/store";
import {
  AD_OFFER,
  isPaidAdOffer,
  type PaidAdOffer,
} from "@/lib/marketing/ad-offer";
import { adCheckoutMode } from "@/lib/marketing/ad-page-access";
import { stripeServerKeyMatchesMode } from "@/lib/stripe/key-mode";
import { getStripe } from "@/lib/stripe/server";

export type CompleteAdCheckoutResult =
  | { kind: "documents"; token: string; leadId: string }
  | { kind: "guided_thank_you"; leadId: string }
  | { kind: "unpaid" | "unavailable" | "invalid" | "duplicate_refunded" };

/** Stripe is the source of truth for payment; the pending entry binds it to an offer. */
export async function completeAdCheckout(
  sessionId: string,
  expectedOffer: PaidAdOffer,
  context: { kind: "webhook" } | { kind: "browser"; proof: string | undefined },
): Promise<CompleteAdCheckoutResult> {
  const mode = adCheckoutMode(process.env.NODE_ENV, readEnv("BASE_URL"));
  if (
    !mode ||
    !sessionId.startsWith(`cs_${mode}_`) ||
    !stripeServerKeyMatchesMode(readEnv("STRIPE_SECRET_KEY"), mode)
  )
    return { kind: "invalid" };
  const stripe = getStripe();
  if (!stripe) return { kind: "unavailable" };
  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (
      context.kind === "browser" &&
      (!context.proof ||
        !session.metadata?.browserProofHash ||
        (await hashAdCheckoutProof(context.proof)) !==
          session.metadata.browserProofHash)
    )
      return { kind: "invalid" };
    const entryId = session.metadata?.entryId;
    const offer = session.metadata?.offer;
    const origin = session.metadata?.origin;
    const customerId =
      typeof session.customer === "string"
        ? session.customer
        : session.customer?.id;
    const intentId =
      typeof session.payment_intent === "string"
        ? session.payment_intent
        : session.payment_intent?.id;
    if (
      !entryId ||
      !isPaidAdOffer(offer) ||
      offer !== expectedOffer ||
      session.client_reference_id !== entryId ||
      !customerId ||
      !intentId ||
      session.livemode !== (mode === "live") ||
      (mode === "live" &&
        (session.metadata?.earlyStartVersion !== AD_EARLY_START_VERSION ||
          !session.metadata?.earlyStartAt ||
          !Number.isFinite(Date.parse(session.metadata.earlyStartAt)))) ||
      session.currency !== "gbp" ||
      session.amount_total !== AD_OFFER[offer].amountPence
    )
      return { kind: "invalid" };
    if (session.payment_status !== "paid") return { kind: "unpaid" };
    const entry = await getAdCheckoutEntry(entryId);
    if (
      !entry ||
      entry.offer !== offer ||
      entry.origin !== origin ||
      entry.revokedAt
    )
      return { kind: "invalid" };
    // A session started before token expiry can finish after it expires.
    if (entry.origin === "facebook" && !entry.leadId)
      return { kind: "invalid" };

    const leads = getLeadStore();
    let leadId: string;
    let email: string;
    let name: string;
    if (entry.origin === "facebook") {
      if (!entry.leadId) return { kind: "invalid" };
      leadId = entry.leadId;
      if (
        session.metadata?.leadId !== leadId ||
        (await leads.cohortFor(leadId)) !== AD_OFFER[offer].cohort
      )
        return { kind: "invalid" };
      const storedEmail = await leads.emailFor(leadId);
      if (
        !storedEmail ||
        session.customer_details?.email?.toLowerCase() !==
          storedEmail.toLowerCase()
      )
        return { kind: "invalid" };
      email = storedEmail;
      name = (await leads.nameFor(leadId)) ?? storedEmail;
    } else {
      if (session.metadata?.leadId || !entry.consentAt || !entry.consentVersion)
        return { kind: "invalid" };
      const details = session.customer_details;
      if (
        !details?.name?.trim() ||
        !details.email?.trim() ||
        !details.phone?.trim()
      )
        return { kind: "invalid" };
      email = details.email.trim();
      name = details.name.trim();
      const lead: Lead = {
        product: "other",
        source: "google_ads",
        cohort: AD_OFFER[offer].cohort,
        name,
        email,
        mobile: details.phone.trim(),
        consent: true,
        consentAt: entry.consentAt,
        consentMethod: "web_form",
        consentEvidenceRef: `stripe-checkout:${session.id}`,
        consentStatementVersion: entry.consentVersion,
        whatsappOptIn: true,
        taxYear: TAX_YEAR,
        taxYearSource: "assumed",
      };
      const saved = await leads.save(lead);
      if ((!saved.ok && !saved.duplicateEvidenceRef) || !saved.id)
        return { kind: "unavailable" };
      leadId = saved.id;
    }
    if (entry.completedLeadId && entry.completedLeadId !== leadId)
      return { kind: "invalid" };
    if (
      !(await recordUpfrontPurchase({
        leadId,
        offer,
        customerId,
        paymentIntentId: intentId,
      }))
    ) {
      const existing = await upfrontPurchaseForLead(leadId);
      if (existing?.paymentIntentId === intentId)
        return { kind: "unavailable" };
      if (existing) {
        await stripe.refunds.create(
          { payment_intent: intentId, reason: "duplicate" },
          { idempotencyKey: `ad-duplicate-refund-${intentId}` },
        );
        return { kind: "duplicate_refunded" };
      }
      return { kind: "unavailable" };
    }
    if (
      !(await markAdCheckoutComplete({
        entryId,
        leadId,
        sessionId,
        paymentIntentId: intentId,
      }))
    )
      return { kind: "unavailable" };
    const account = await createCustomerAccount(email, name);
    if (!account.ok) return { kind: "unavailable" };

    if (offer === "guided_149") return { kind: "guided_thank_you", leadId };
    const token = await ensureAdUploadToken(leadId);
    if (!token) return { kind: "unavailable" };
    return { kind: "documents", token, leadId };
  } catch (error) {
    console.error(
      "[ad-checkout] completion failed",
      error instanceof Error ? error.message : String(error),
    );
    return { kind: "unavailable" };
  }
}
