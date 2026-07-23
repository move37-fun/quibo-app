/**
 * POST /api/billing/charge — take the flat filing fee (paid/test-2 flow).
 *
 * Runs on the Cloudflare Worker (server). Hard-gated: refuses unless the cohort is
 * billing-eligible (BILLING_ENABLED AND the paid cohort), so the free First-20 can
 * never be charged here. Delegates to chargeFilingFee(), which is idempotent and
 * never throws on a declined card — it returns a status this route relays.
 *
 * NOTE: this route is deliberately NOT called from the calculator UI yet. It exists
 * as the callable charge surface for a future cohort-aware filing flow.
 */

import { NextResponse } from "next/server";
import { isBillingEligible } from "@/config/billing";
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

  if (!isNonEmpty(body.paymentId) || !isNonEmpty(body.cohort)) {
    return NextResponse.json(
      { ok: false, error: "Missing paymentId or cohort." },
      { status: 400 },
    );
  }

  const cohort = body.cohort.trim();

  // Explicit route-level gate (defence in depth — the helper checks too). The free
  // First-20 or a disabled flag is refused before any Stripe call.
  if (!isBillingEligible(cohort)) {
    return NextResponse.json({ ok: true, status: "skipped" }, { status: 200 });
  }

  const result = await chargeFilingFee({
    paymentId: body.paymentId.trim(),
    cohort,
  });

  // A failed (declined) charge is a normal outcome, not a server error — 200 with
  // the status so the caller can prompt the user for another card.
  return NextResponse.json(
    { ok: result.status !== "failed", ...result },
    { status: 200 },
  );
}
