/**
 * POST /api/billing/charge — take the flat filing fee (paid/test-2 flow).
 *
 * Runs on the Cloudflare Worker (server). Hard-gated: refuses unless the stored
 * cohort is billing-eligible (BILLING_ENABLED AND a cohort we have priced), so an
 * absent or unrecognised cohort can never be charged here. Delegates to
 * chargeFilingFee(), which is idempotent and never throws on a declined card — it
 * returns a status this route relays.
 *
 * NOTE: this route is deliberately NOT called from the calculator UI. Nothing in
 * the customer journey reaches it — the fee is taken inside
 * POST /api/dashboard/authorise, at handover.
 *
 * ⚠️ ADMIN-ONLY SINCE 21 Aug 2026, and that is a downgrade from "callable
 * surface" on purpose. It had NO session check of any kind: a `paymentId` was
 * the only thing standing between an anonymous request and a charge on a saved
 * card. A v4 UUID is not brute-forceable, so this was never trivially
 * exploitable — but it let a fee be taken OUTSIDE the authorise flow, which
 * contradicts the one promise the billing design rests on ("once we give them
 * the file to load into HMRC website we charge"). A charge with no
 * authorisation behind it is exactly what must not be possible.
 *
 * Staff-gated rather than customer-gated because there is no customer flow to
 * gate it to: as an ops tool ("their card failed, retry it") an admin session is
 * the right boundary. It could equally be DELETED — nothing calls it, and
 * deleting removes the surface rather than guarding it. Left in place because
 * removing a route is not reversible from the caller's side and nobody has said
 * whether anything external hits it.
 */

import { NextResponse } from "next/server";
import { BILLING_ENABLED } from "@/config/billing";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { chargeFilingFee } from "@/lib/billing/charge";

// Never prerender / cache — this mutates (creates a charge).
export const dynamic = "force-dynamic";

const isNonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.trim().length > 0;

export async function POST(request: Request) {
  // Before ANYTHING else, including reading the body: this endpoint moves money,
  // so the gate must not sit behind a parse that could 400 and read as "safe".
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;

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
