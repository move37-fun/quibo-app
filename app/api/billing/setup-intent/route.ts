/**
 * POST /api/billing/setup-intent — start a saved-card mandate (paid/test-2 flow).
 *
 * Runs on the Cloudflare Worker (server). Creates a Stripe Customer + SetupIntent
 * via createMandate() and returns the client secret the browser needs to save the
 * card with Stripe.js. Double-gated inside createMandate (BILLING_ENABLED AND a
 * chargeable cohort — the launch cohort at £10 or the paid cohort at its band); an
 * absent or unrecognised cohort can never reach a mandate. Mirrors
 * app/api/leads/route.ts.
 *
 * ⛔ TWO PROOFS, ONE BODY OF WORK (Stage 4, 16 Sep 2026). A signed-in customer
 * offers `{ kind: "session", leadId }`; the holder of an upload link offers
 * `{ kind: "token", token }` and never signs in at all. They differ ONLY in the
 * switch below — which lead, and whether a person has been identified — and
 * everything after it is shared, so the two callers cannot drift about who may
 * be charged or what they pay. A legacy `{ leadId }` body is still read as a
 * session claim, so the live dashboard's card step keeps working untouched.
 */

import { NextResponse } from "next/server";
import { getCurrentProfile } from "@/lib/admin/session";
import { createMandate } from "@/lib/billing/mandate";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { parseCaseOwnership } from "@/lib/upload/case-ownership";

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

  // ── Which proof did the caller offer? ──────────────────────────────────────
  // ADDITIVE, deliberately: `components/billing/CardMandateForm.tsx` posts a
  // bare `{ leadId, claimPence }` on mount and is live on the signed-in
  // dashboard, so a body with no `ownership` is read as a session claim exactly
  // as the answers and authorise routes read it. Requiring `ownership` would
  // leave the dashboard unable to take a card the moment this deployed. A later
  // task migrates the form to send it explicitly.
  //
  // A cohort in the body is still IGNORED, whichever proof is offered —
  // createMandate resolves it from the lead row itself, so a caller cannot name
  // the value that decides whether and at what price it can be charged (same
  // rule as `campaign` and `consentMethod` in lib/leads/store.ts).
  const ownership =
    parseCaseOwnership(body.ownership) ??
    (isNonEmpty(body.leadId)
      ? ({ kind: "session", leadId: body.leadId.trim() } as const)
      : null);
  if (!ownership) {
    return NextResponse.json(
      { ok: false, error: "Missing leadId." },
      { status: 400 },
    );
  }

  // The claim size sets the fee band, so it is required and validated here rather
  // than defaulted — a missing or malformed claim must never resolve to a price.
  //
  // ⚠️ VALIDATED BEFORE THE OWNERSHIP SWITCH, and that ordering is load-bearing
  // on the token branch: a 400 here depends only on the body, so it can never
  // tell a prober whether the token it sent was real. Moving it after the switch
  // would make the 400-vs-404 split itself an enumeration oracle.
  if (!Number.isInteger(body.claimPence) || (body.claimPence as number) < 0) {
    return NextResponse.json(
      { ok: false, error: "Missing or invalid claimPence." },
      { status: 400 },
    );
  }

  // ==========================================================================
  //  THE OWNERSHIP BRANCH — the only place the two proofs differ.
  // ==========================================================================
  //
  // Each branch leaves the same three facts behind and NOTHING below consults
  // `ownership` again, so the two callers cannot drift about eligibility, the
  // price or what is persisted.
  let leadId: string;
  /** NULL on the token path — nobody's identity has been proved. */
  let profileId: string | null;
  /** Attached to the Stripe Customer. Only ever a VERIFIED address. */
  let email: string | undefined;

  switch (ownership.kind) {
    case "session": {
      // ── The session ───────────────────────────────────────────────────────
      // Until 21 Aug 2026 this route had no session check at all: it took
      // `leadId` straight from the body, so anyone holding a lead id — and they
      // travel in `?case=` URLs, so they are not secret — could mint a Stripe
      // Customer, a SetupIntent and a `payments` row against someone else's
      // case. Attaching their own card then flipped that lead's server-side
      // `needsCard` to false, so the real customer reached the authorise step
      // with a mandate they had never seen and no card step to explain it.
      const profile = await getCurrentProfile();
      if (!profile) {
        return NextResponse.json(
          { ok: false, error: "Unauthorized." },
          { status: 401 },
        );
      }

      // Ownership, re-derived from the VERIFIED session email — never from the
      // body. A lead this session's own lookup did not return 404s rather than
      // 403s, so the route does not confirm that someone else's lead exists (the
      // rule lib/live-questions/adopt.ts's module doc states in caps, and the
      // same answer the authorise route gives).
      const cases = profile.email
        ? await findAdoptableCases(profile.email)
        : [];
      if (!cases.some((c) => c.leadId === ownership.leadId)) {
        return NextResponse.json(
          { ok: false, error: "Not found." },
          { status: 404 },
        );
      }

      leadId = ownership.leadId;
      profileId = profile.id;
      // The MAGIC-LINK-VERIFIED address, never a body field. It used to come
      // from the request, which meant the email on a Stripe Customer was
      // whatever the client typed — and in practice nothing typed one, so every
      // live customer was created anonymous. Same rule as `cohort`, `campaign`
      // and `consentMethod`: if it decides what we send to a subprocessor or who
      // gets charged, the server resolves it.
      email = profile.email ?? undefined;
      break;
    }
    case "token": {
      // ⛔ NO SESSION. Requiring one would reintroduce the email round-trip this
      // surface exists to remove.
      //
      // ⛔ THE LEAD COMES FROM THE TOKEN AND FROM NOWHERE ELSE. `body.leadId` is
      // not read here and `parseCaseOwnership` carries none through on this
      // member: a body-supplied lead id would be an attacker-chosen case with no
      // check between it and a Stripe Customer, a SetupIntent and a `payments`
      // row against it.
      const resolved = await getCisDocumentStore().findLeadForUnexpiredToken(
        ownership.token,
      );
      if (!resolved) {
        // Unknown, expired and revoked all land here, and on the SAME answer the
        // session branch gives for a lead it does not own — so nothing in the
        // response says which of the two happened.
        return NextResponse.json(
          { ok: false, error: "Not found." },
          { status: 404 },
        );
      }

      leadId = resolved;
      // ⛔ NULL, AND NEVER A PROFILE LOOKED UP FROM THE LEAD'S EMAIL. That
      // address was never verified, and `createCustomerAccount` reports success
      // for an account that already exists, so one mistyped address at capture
      // would attach a stranger's card record to this claim. See
      // `CreateMandateInput.profileId`.
      profileId = null;
      // Nothing verified to send, so the Stripe Customer carries no address and
      // is traced by its `leadId` metadata instead.
      email = undefined;
      break;
    }
  }

  // Shared from here on, both proofs alike. The eligibility gate stays where it
  // has always been — inside `createMandate`, on the cohort resolved from the
  // lead — so the token path is gated by the same single check rather than a
  // second one that could drift from it.
  const result = await createMandate({
    leadId,
    profileId,
    email,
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
