/**
 * POST /api/billing/charge — take the flat filing fee (paid/test-2 flow).
 *
 * Runs on the Cloudflare Worker (server). Hard-gated: refuses unless the stored
 * cohort is billing-eligible (BILLING_ENABLED AND a cohort we have priced), so an
 * absent or unrecognised cohort can never be charged here. Delegates to
 * chargeFilingFee(), which is idempotent and never throws on a declined card — it
 * returns a status this route relays.
 *
 * NOTE: this route is deliberately NOT called from the calculator UI yet. It exists
 * as the callable charge surface for a future cohort-aware filing flow.
 */

import { NextResponse } from "next/server";
import { BILLING_ENABLED } from "@/config/billing";
import { chargeFilingFee } from "@/lib/billing/charge";

// Never prerender / cache — this mutates (creates a charge).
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

  if (!isNonEmpty(body.paymentId)) {
    return NextResponse.json(
      { ok: false, error: "Missing paymentId." },
      { status: 400 },
    );
  }

  // A cohort in the body is IGNORED — chargeFilingFee reads the cohort stored against
  // the payment record, so no request can name the value that decides whether someone
  // is charged. What stays here is the cheap half of the gate: while the flag is down,
  // refuse without touching the store or Stripe at all.
  if (!BILLING_ENABLED) {
    return NextResponse.json({ ok: true, status: "skipped" }, { status: 200 });
  }

  const result = await chargeFilingFee({ paymentId: body.paymentId.trim() });

  // A failed (declined) charge is a normal outcome, not a server error — 200 with
  // the status so the caller can prompt the user for another card.
  return NextResponse.json(
    { ok: result.status !== "failed", ...result },
    { status: 200 },
  );
}
