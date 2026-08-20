/**
 * POST /api/billing/setup-intent — start a saved-card mandate (paid/test-2 flow).
 *
 * Runs on the Cloudflare Worker (server). Creates a Stripe Customer + SetupIntent
 * via createMandate() and returns the client secret the browser needs to save the
 * card with Stripe.js. Double-gated inside createMandate (BILLING_ENABLED AND a
 * chargeable cohort — the launch cohort at £10 or the paid cohort at its band); an
 * absent or unrecognised cohort can never reach a mandate. Mirrors
 * app/api/leads/route.ts.
 */

import { NextResponse } from "next/server";
import { createMandate } from "@/lib/billing/mandate";

// Never prerender / cache — this mutates (creates Stripe objects).
export const dynamic = "force-dynamic";

const isNonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.trim().length > 0;

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid request." },
      { status: 400 },
    );
  }

  // leadId is required, and a cohort in the body is IGNORED — createMandate resolves
  // the cohort from the lead row itself. A caller must not be able to name the cohort
  // that decides whether it can be charged (same rule as `campaign` and
  // `consentMethod` in lib/leads/store.ts).
  if (!isNonEmpty(body.leadId)) {
    return NextResponse.json(
      { ok: false, error: "Missing leadId." },
      { status: 400 },
    );
  }

  // The claim size sets the fee band, so it is required and validated here rather
  // than defaulted — a missing or malformed claim must never resolve to a price.
  if (!Number.isInteger(body.claimPence) || (body.claimPence as number) < 0) {
    return NextResponse.json(
      { ok: false, error: "Missing or invalid claimPence." },
      { status: 400 },
    );
  }

  const result = await createMandate({
    leadId: body.leadId.trim(),
    email: isNonEmpty(body.email) ? body.email.trim() : undefined,
    claimPence: body.claimPence as number,
  });

  if (!result.ok) {
    // 403 for the eligibility/config refusal; the message is client-safe.
    return NextResponse.json(
      { ok: false, error: result.error },
      { status: 403 },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      clientSecret: result.clientSecret,
      customerId: result.customerId,
      paymentId: result.paymentId,
      publishableKey: result.publishableKey,
      // The resolved fee, so the form displays the amount being authorised.
      amountPence: result.amountPence,
    },
    { status: 201 },
  );
}
