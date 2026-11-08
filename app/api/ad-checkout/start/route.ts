import { type NextRequest, NextResponse } from "next/server";
import { AD_EARLY_START_VERSION } from "@/config/ad-checkout-consent";
import { WEB_CONSENT_STATEMENT } from "@/config/consent-statements";
import {
  adCheckoutProofCookieName,
  createAdCheckoutProof,
  hashAdCheckoutProof,
} from "@/lib/billing/ad-checkout-proof";
import {
  createPendingGoogleCheckout,
  resolveAdPaymentLink,
} from "@/lib/billing/ad-payment-link";
import { readEnv } from "@/lib/env";
import { getLeadStore } from "@/lib/leads/store";
import { AD_OFFER, isPaidAdOffer } from "@/lib/marketing/ad-offer";
import { adCheckoutMode, canShowAdPage } from "@/lib/marketing/ad-page-access";
import { stripeServerKeyMatchesMode } from "@/lib/stripe/key-mode";
import { getStripe } from "@/lib/stripe/server";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const baseUrl = readEnv("BASE_URL");
  if (
    !canShowAdPage(
      process.env.NODE_ENV,
      baseUrl,
      readEnv("AD_CHECKOUT_LIVE_ENABLED"),
    )
  )
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  const mode = adCheckoutMode(process.env.NODE_ENV, baseUrl);
  const requestOrigin = new URL(request.url).origin;
  if (
    request.headers.get("origin") !== requestOrigin ||
    !(
      requestOrigin === baseUrl ||
      (process.env.NODE_ENV === "development" &&
        /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(requestOrigin))
    )
  )
    return NextResponse.json(
      { error: "Invalid checkout origin." },
      { status: 403 },
    );

  const secretKey = readEnv("STRIPE_SECRET_KEY");
  const publishableKey = readEnv("STRIPE_PUBLISHABLE_KEY");
  const stripe = getStripe();
  if (
    !mode ||
    !stripeServerKeyMatchesMode(secretKey, mode) ||
    !publishableKey?.startsWith(`pk_${mode}_`) ||
    !stripe
  )
    return NextResponse.json(
      { error: "Checkout is unavailable." },
      { status: 503 },
    );

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const { offer, token, consent, earlyStart } = body;
  if (!isPaidAdOffer(offer))
    return NextResponse.json({ error: "Unknown offer." }, { status: 400 });
  if (mode === "live" && earlyStart !== true)
    return NextResponse.json(
      { error: "Please confirm that you want us to start work after payment." },
      { status: 400 },
    );

  try {
    let entryId: string;
    let leadId: string | null = null;
    let customerId: string | undefined;
    let origin: "facebook" | "google";
    if (typeof token === "string") {
      const entry = await resolveAdPaymentLink(token);
      if (!entry || entry.offer !== offer)
        return NextResponse.json(
          { error: "Payment link unavailable." },
          { status: 404 },
        );
      origin = "facebook";
      entryId = entry.id;
      leadId = entry.leadId;
      const leads = getLeadStore();
      if ((await leads.cohortFor(leadId)) !== AD_OFFER[offer].cohort)
        return NextResponse.json(
          { error: "Payment link unavailable." },
          { status: 404 },
        );
      const [email, name, phone] = await Promise.all([
        leads.emailFor(leadId),
        leads.nameFor(leadId),
        leads.mobileFor(leadId),
      ]);
      if (!email || !name || !phone)
        return NextResponse.json(
          { error: "Case details unavailable." },
          { status: 503 },
        );
      const customer = await stripe.customers.create(
        { email, name, phone },
        { idempotencyKey: `ad-customer-${entryId}` },
      );
      customerId = customer.id;
    } else {
      if (consent !== true)
        return NextResponse.json(
          { error: "Please accept the consent statement." },
          { status: 400 },
        );
      origin = "google";
      const pending = await createPendingGoogleCheckout(offer, {
        version: WEB_CONSENT_STATEMENT.version,
        acceptedAt: new Date().toISOString(),
      });
      if (!pending)
        return NextResponse.json(
          { error: "Could not start checkout." },
          { status: 503 },
        );
      entryId = pending.id;
    }

    const browserProof = createAdCheckoutProof();
    const browserProofHash = await hashAdCheckoutProof(browserProof);
    // Each start gets its own Session and proof. Sharing the payment-only link
    // cannot yield the paid buyer's browser proof or Checkout Session.
    const session = await stripe.checkout.sessions.create({
      ui_mode: "embedded_page",
      mode: "payment",
      locale: "en-GB",
      // The offer and fulfillment are fixed in GBP. Adaptive Pricing can
      // present EUR to a visitor abroad and make the paid session fail the
      // currency check after charging them.
      adaptive_pricing: { enabled: false },
      allowed_payment_method_types: ["card"],
      customer_creation: origin === "google" ? "always" : undefined,
      customer: customerId,
      name_collection:
        origin === "google" ? { individual: { enabled: true } } : undefined,
      phone_number_collection: { enabled: origin === "google" },
      client_reference_id: entryId,
      metadata: {
        entryId,
        offer,
        origin,
        browserProofHash,
        ...(mode === "live"
          ? {
              earlyStartVersion: AD_EARLY_START_VERSION,
              earlyStartAt: new Date().toISOString(),
            }
          : {}),
        ...(leadId ? { leadId } : {}),
      },
      payment_intent_data: {
        metadata: { entryId, offer, origin, ...(leadId ? { leadId } : {}) },
      },
      line_items: [
        {
          price_data: {
            currency: "gbp",
            unit_amount: AD_OFFER[offer].amountPence,
            product_data: {
              name:
                offer === "guided_149"
                  ? "Quibo guided CIS return preparation"
                  : "Quibo CIS return preparation",
            },
          },
          quantity: 1,
        },
      ],
      return_url: `${requestOrigin}${AD_OFFER[offer].path}/checkout/complete?session_id={CHECKOUT_SESSION_ID}`,
    });
    if (!session.client_secret)
      throw new Error("Stripe did not provide an embedded Checkout secret");
    const response = NextResponse.json(
      { clientSecret: session.client_secret, publishableKey },
      { status: 201 },
    );
    response.cookies.set(adCheckoutProofCookieName(session.id), browserProof, {
      httpOnly: true,
      secure: process.env.NODE_ENV !== "development",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24,
    });
    return response;
  } catch (error) {
    console.error(
      "[ad-checkout] start failed",
      error instanceof Error ? error.message : String(error),
    );
    return NextResponse.json(
      { error: "We couldn't start checkout. Please try again." },
      { status: 503 },
    );
  }
}
