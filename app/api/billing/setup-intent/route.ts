/**
 * POST /api/billing/setup-intent — start a saved-card mandate (paid/test-2 flow).
 *
 * Runs on the Cloudflare Worker (server). Creates a Stripe Customer + SetupIntent
 * via createMandate() and returns the client secret the browser needs to save the
 * card with Stripe.js. Double-gated inside createMandate (BILLING_ENABLED AND a
 * chargeable cohort); new purchases cost £99. An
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
 *
 * ⛔ THE FEE BASIS IS SERVER-DERIVED (16 Sep 2026). The body's `claimPence` is
 * still accepted and still validated, and it no longer decides anything: the
 * refund comes from the live case or its frozen purchase snapshot. See the note above the
 * validation for the defect that change closes.
 */

import { NextResponse } from "next/server";
import { TOKEN_JOURNEY_STEPPED } from "@/config/token-journey";
import { getCurrentProfile } from "@/lib/admin/session";
import { createMandate } from "@/lib/billing/mandate";
import { getPaymentStore } from "@/lib/billing/store";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { getDeclarationStore } from "@/lib/declarations/store";
import { authorizedRefundPence } from "@/lib/filing/paid-return";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { getAuthorizationStore } from "@/lib/recompute/authorization-store";
import {
  type CaseFigureSubject,
  loadCaseFigure,
} from "@/lib/recompute/load-case-figure";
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

  // ⛔ `claimPence` IS STILL VALIDATED AND NO LONGER DECIDES ANYTHING (16 Sep
  // 2026). It is kept purely for wire compatibility: `CardMandateForm` sends it,
  // and a tab loaded before this deploy sends it too.
  //
  // THE DEFECT IT USED TO CARRY. This value was passed straight to
  // `createMandate` → `feeToChargePence` → `bandedFeePence`, which prices at £99
  // at or above `FEE_BAND_BOUNDARY_PENCE` and £49 below it. Nothing checked it
  // against the case, so a caller posting `claimPence: 0` was priced at £49 on a
  // £5,000 refund that should cost £99 — and because the amount is snapshotted
  // into `payments.amount_pence` and `chargeFilingFee` deliberately never
  // re-derives a price, the wrong band is what actually gets charged. It was
  // reachable by a verified session over its own lead before Stage 4; with the
  // token proof it becomes reachable by anyone holding the link.
  //
  // So the basis is derived from the case's own figure below. This is the same
  // rule the rest of this codebase already applies to anything a body must not
  // be allowed to name: `leads.consent_method` is server-determined, and the
  // returning-lead mobile comes from the found lead and never from the request.
  // A money figure that selects a price is that same class.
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
  /**
   * Which artefacts the fee basis is derived from, and where its tax context
   * comes from. Carried out of the switch rather than rebuilt below it: a
   * session caller's method locks and vehicles are PROFILE-scoped (
   * `promoteLeadArtefacts` moves them off the lead on first adoption) and its
   * year and region come off the adoptable case, which is the same pair
   * `POST /api/dashboard/authorize` uses for the authorisation this mandate is
   * saved against. Reading lead-scoped artefacts for a signed-in customer would
   * price the card from a different artefact set than the one the figure they
   * later authorise is computed from.
   */
  let figureSubject: CaseFigureSubject;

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
      const selectedCase = cases.find((c) => c.leadId === ownership.leadId);
      if (!selectedCase) {
        return NextResponse.json(
          { ok: false, error: "Not found." },
          { status: 404 },
        );
      }

      leadId = selectedCase.leadId;
      profileId = profile.id;
      // The SAME artefact owner and tax context `POST /api/dashboard/authorize`
      // uses for this caller, so the band this mandate is priced at is chosen
      // from the figure they will later authorise rather than from a
      // lead-scoped read of artefacts adoption has already moved.
      figureSubject = {
        kind: "profile",
        leadId: selectedCase.leadId,
        profileId: profile.id,
        taxYear: selectedCase.taxYear,
        taxRegion: selectedCase.taxRegion,
      };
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
      // ⛔ THE JOURNEY FLAG GATES THIS BRANCH, AND ONLY THIS BRANCH (16 Sep
      // 2026). This file carried NO flag reference at all, while it mints a
      // Stripe Customer, a SetupIntent and a `payments` row. The only screen
      // that offers a token holder this route is `/upload/<token>/return`, which
      // 404s unless `TOKEN_JOURNEY_STEPPED` is on — and that flag is deliberately
      // absent from production's `wrangler.jsonc`. So without this check the page
      // was dark in production while the route stayed live, and a holder of ANY
      // production upload link could start a mandate here, authorise, and take
      // the clean pack, with no page and no sign-in. Before Stage 4 there was no
      // token branch, so the reachability was new.
      //
      // ⛔ BEFORE THE TOKEN IS READ, and answering EXACTLY as an unknown token
      // does. A distinguishable refusal would turn the gate into an oracle for
      // which tokens are real, which is the property the 404 below exists to
      // preserve.
      //
      // ⛔ THE SESSION BRANCH IS DELIBERATELY UNTOUCHED: the live dashboard's
      // card step must keep working in production exactly as it does today.
      if (!TOKEN_JOURNEY_STEPPED) {
        return NextResponse.json(
          { ok: false, error: "Not found." },
          { status: 404 },
        );
      }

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
      // Lead-scoped, never profile-scoped, and the tax context comes off the
      // lead row: a token proves the CASE and never the PERSON, so there is no
      // profile whose artefacts could be read and no adoptable case to take a
      // year and region from.
      figureSubject = { kind: "lead", leadId: resolved };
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

  // Ownership is resolved first; direct requests cannot bypass the Form gate.
  if (!(await getDeclarationStore().hasCurrentForLead(leadId))) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Please confirm all four declarations before continuing to payment.",
      },
      { status: 409 },
    );
  }
  const payments = getPaymentStore();
  if (await payments.successfulPaymentForLead(leadId)) {
    return NextResponse.json(
      { ok: false, error: "already_paid" },
      { status: 409 },
    );
  }
  if (await payments.pendingPaymentForLead(leadId)) {
    return NextResponse.json(
      { ok: false, error: "payment_pending" },
      { status: 409 },
    );
  }
  // Replacement cards belong to the frozen purchase, even if new documents
  // have since made the live case incomplete.
  const authorization = await getAuthorizationStore().latestForLead(leadId);
  const loaded = authorization ? null : await loadCaseFigure(figureSubject);
  if (
    !authorization &&
    (loaded?.kind !== "figure" || loaded.figure.kind !== "ready")
  ) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "We can't work out your figure yet, so there is nothing to save a card for.",
      },
      { status: 409 },
    );
  }
  const claimPence = authorization
    ? authorizedRefundPence(authorization)
    : loaded?.kind === "figure" && loaded.figure.kind === "ready"
      ? loaded.figure.result.overpaidPence
      : 0;

  // Shared from here on, both proofs alike. The eligibility gate stays where it
  // has always been — inside `createMandate`, on the cohort resolved from the
  // lead — so the token path is gated by the same single check rather than a
  // second one that could drift from it.
  const result = await createMandate({
    leadId,
    profileId,
    email,
    // The refund this case actually computes to. A negative one (a subbie who
    // owes tax rather than being owed) is refused downstream by
    // createMandate, which validates the claim before saving the flat fee.
    claimPence,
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
