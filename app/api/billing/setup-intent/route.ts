/**
 * POST /api/billing/setup-intent — start a saved-card mandate (paid/test-2 flow).
 *
 * Runs on the Cloudflare Worker (server). Creates a Stripe Customer + SetupIntent
 * via createMandate() and returns the client secret the browser needs to save the
 * card with Stripe.js. Double-gated inside createMandate (BILLING_ENABLED AND the
 * paid cohort) — the free First-20 can never reach a mandate. Mirrors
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

  // Cohort is required — createMandate refuses anything but the paid cohort, but
  // fail fast here with a clear message.
  if (!isNonEmpty(body.cohort)) {
    return NextResponse.json(
      { ok: false, error: "Missing cohort." },
      { status: 400 },
    );
  }

  const result = await createMandate({
    cohort: body.cohort.trim(),
    leadId: isNonEmpty(body.leadId) ? body.leadId.trim() : undefined,
    email: isNonEmpty(body.email) ? body.email.trim() : undefined,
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
    },
    { status: 201 },
  );
}
