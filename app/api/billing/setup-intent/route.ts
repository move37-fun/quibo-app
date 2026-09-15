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
import { getCurrentProfile } from "@/lib/admin/session";
import { createMandate } from "@/lib/billing/mandate";
import { findAdoptableCases } from "@/lib/live-questions/adopt";

// Never prerender / cache — this mutates (creates Stripe objects).
export const dynamic = "force-dynamic";

const isNonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.trim().length > 0;

export async function POST(request: Request) {
  // ── The session, FIRST ─────────────────────────────────────────────────────
  // Until 21 Aug 2026 this route had no session check at all: it took `leadId`
  // straight from the body, so anyone holding a lead id — and they travel in
  // `?case=` URLs, so they are not secret — could mint a Stripe Customer, a
  // SetupIntent and a `payments` row against someone else's case. Attaching
  // their own card then flipped that lead's server-side `needsCard` to false,
  // so the real customer reached the authorise step with a mandate they had
  // never seen and no card step to explain it.
  //
  // Same shape as POST /api/dashboard/authorize, deliberately: read the
  // profile, then RE-DERIVE which leads it owns rather than trusting the body.
  const profile = await getCurrentProfile();
  if (!profile) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized." },
      { status: 401 },
    );
  }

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

  // Ownership, re-derived from the VERIFIED session email — never from the body.
  // A lead this session's own lookup did not return 404s rather than 403s, so the
  // route does not confirm that someone else's lead exists (the rule
  // lib/live-questions/adopt.ts's module doc states in caps, and the same answer
  // the authorise route gives).
  const leadId = body.leadId.trim();
  const cases = profile.email ? await findAdoptableCases(profile.email) : [];
  if (!cases.some((c) => c.leadId === leadId)) {
    return NextResponse.json(
      { ok: false, error: "Not found." },
      { status: 404 },
    );
  }

  const result = await createMandate({
    leadId,
    // Now required on CreateMandateInput so createMandate can look up (and reuse)
    // this person's existing Stripe Customer — this route always has a verified
    // session, so profile.id is always available here.
    profileId: profile.id,
    // The MAGIC-LINK-VERIFIED address, never a body field. It used to come from
    // the request, which meant the email on a Stripe Customer was whatever the
    // client typed — and in practice nothing typed one, so every live customer
    // was created anonymous. Same rule as `cohort`, `campaign` and
    // `consentMethod`: if it decides what we send to a subprocessor or who gets
    // charged, the server resolves it.
    email: profile.email ?? undefined,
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
