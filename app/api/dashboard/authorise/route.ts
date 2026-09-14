/**
 * Record that a customer authorised their computed return figure.
 *
 * ⛔ THE FIGURE IS NEVER TAKEN FROM THE REQUEST. The body carries a lead id and
 * nothing else: this route re-loads the answers and proposals and RECOMPUTES
 * server-side, then stores what it computed. A client-supplied box 20 would let
 * anyone authorise any number against their own case — and it would render
 * perfectly on every later screen, because nothing downstream re-derives it.
 * Same instinct as `POST /api/dashboard/answers` re-deriving ownership from the
 * session rather than trusting `leadId`.
 *
 * A refusal from recompute is a 409, not a 500: an unsupported tax year or
 * region is a legitimate state for a case to be in, not a fault.
 */
import { NextResponse } from "next/server";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { DEFAULT_TAX_REGION } from "@/config/tax-rates";
import { requireCustomerApiSession } from "@/lib/auth/customer-session";
import { chargeFilingFee } from "@/lib/billing/charge";
import { getPaymentStore } from "@/lib/billing/store";
import { splitByScope } from "@/lib/expense-form/answer-scope";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { applyAnswers } from "@/lib/live-questions/apply";
import { loadCaseProposals } from "@/lib/live-questions/case-proposals";
import { getLiveQuestionStore } from "@/lib/live-questions/store";
import { getAuthorizationStore } from "@/lib/recompute/authorization-store";
import { recomputeInputFromAnswers } from "@/lib/recompute/from-answers";
import { recompute } from "@/lib/recompute/recompute";
import { runSecondCheck } from "@/lib/recompute/second-check";

/**
 * Does the request acknowledge EXACTLY the flags that fired on this request?
 *
 * ⚠️ THE WHOLE POINT IS THAT THIS IS NOT A BOOLEAN. Aaron's ruling (2026-08-18) is
 * that a flag asks the customer to "double-check and confirm it" — but a plain
 * `reconfirmed: true` in the body would make the entire check bypassable by a direct
 * POST, which is precisely the hole the route's old comment worried about. So the
 * body must NAME the codes, and they are compared against the flags recomputed on
 * THIS request.
 *
 * A STALE SET IS REJECTED TOO, not just a missing one. If the figures moved between
 * the screen the customer confirmed and this request — a new answer, a changed
 * threshold — then what they confirmed is not what is being committed, and the
 * honest thing is to show them the current set again.
 *
 * Compared as SETS: order is a rendering detail and must never decide whether a tax
 * return may be filed. Duplicates in the body are ignored for the same reason.
 */
function acknowledgesExactly(
  flags: readonly { code: string }[],
  body: { acknowledgedFlagCodes?: unknown },
): boolean {
  const raw = body.acknowledgedFlagCodes;
  if (!Array.isArray(raw)) return false;
  if (!raw.every((c) => typeof c === "string")) return false;
  const acknowledged = new Set(raw as string[]);
  const fired = new Set(flags.map((f) => f.code));
  if (acknowledged.size !== fired.size) return false;
  for (const code of fired) if (!acknowledged.has(code)) return false;
  return true;
}

export async function POST(request: Request) {
  // Both gates first, before the session is read — same posture as the answers
  // route, and a 404 for both so this route does not confirm it exists while
  // the flow is dark.
  if (!CUSTOMER_DASHBOARD_ENABLED || !EXPENSE_TAXONOMY_SIGNED_OFF) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  // Session AND assurance level. The 401 body is this route's own published
  // contract, so the gate reports signed-out without dictating one; the MFA
  // refusal is a 403, because the caller IS authenticated and only owes a
  // factor. Both must land before any authorisation or charge happens.
  const gate = await requireCustomerApiSession();
  if (gate.status === "signed-out") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (gate.status === "mfa-required") return gate.response;
  const { profile } = gate;

  let body: { leadId?: unknown; acknowledgedFlagCodes?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  const claimedLeadId = typeof body.leadId === "string" ? body.leadId : "";

  // Re-derive ownership from the VERIFIED session email, never the body — a
  // claimed id outside that set 404s rather than confirming it exists.
  const cases = profile.email ? await findAdoptableCases(profile.email) : [];
  const selectedCase = cases.find((c) => c.leadId === claimedLeadId);
  if (!selectedCase) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  // Refused rather than defaulted, exactly as the answers route does: a subbie
  // can claim four years back and the year is never shown, so a misattribution
  // would be invisible.
  if (!selectedCase.taxYear) {
    return NextResponse.json(
      { error: "lead_missing_tax_year" },
      { status: 400 },
    );
  }

  // ── ONE authorisation per lead ─────────────────────────────────────────────
  // Enforced HERE, not only on the screen, because the screen's "done" state is
  // client-side only: a customer who reloads /dashboard/questions gets a fresh
  // idle render with the authorise button back and nothing saying they already
  // authorised. Before this guard, clicking it again minted a SECOND
  // append-only `return_authorisations` row and took a SECOND fee — the charge
  // below reads the stored mandate and, on its own, will happily create another
  // PaymentIntent.
  //
  // Checked BEFORE recompute so a repeat cannot reach the card at all, and
  // returned as 409 like every other legitimate-state refusal on this route.
  //
  // ⚠️ `latestForLead` returns null both for "no authorisation" and for a READ
  // FAILURE, so this guard alone fails OPEN during a Supabase outage. That is
  // why `chargeFilingFee` carries its own independent already-charged guard:
  // the money must not depend on this read succeeding.
  const existing = await getAuthorizationStore().latestForLead(
    selectedCase.leadId,
  );
  if (existing) {
    return NextResponse.json({ error: "already_authorised" }, { status: 409 });
  }

  // Locks and vehicles are per PERSON (HMRC's method rule follows the vehicle
  // across tax years); answers are per lead. Both are passed to `applyAnswers`
  // only so it can re-derive the OUTSTANDING set the same way the questions
  // page does — what is claimed comes from this lead's own answers.
  const store = getLiveQuestionStore();
  const [storedAnswers, locks, knownVehicles, loaded, answerScopes] =
    await Promise.all([
      store.listAnswers(selectedCase.leadId),
      store.listMethodLocks({ kind: "profile", profileId: profile.id }),
      store.listVehicles({ kind: "profile", profileId: profile.id }),
      loadCaseProposals(selectedCase.leadId),
      // ⚠️ THE SCOPE READ THIS ROUTE USED TO SKIP ENTIRELY. Without it every
      // stored answer was applied as still current, so a subbie who answered
      // a merchant group and then uploaded another statement covering more of
      // it had the old answer applied to the wider group — and this route
      // SNAPSHOTS the result into `return_authorisations`. That is a wrong tax
      // return built out of real figures, reconciling perfectly against every
      // other number on the row.
      store.listAnswerScopes(selectedCase.leadId),
    ]);

  // A figure computed with no proposals omits every bank-derived expense, which
  // RAISES taxable profit and LOWERS the refund. The customer cannot see that
  // anything is missing, and the charge fires on this request — so refuse rather
  // than let them pay for an understated return.
  //
  // Two distinct `CaseProposals` kinds land here, and both refuse: `unavailable`
  // (a read outage — the missing proposals would simply be absent from box 20,
  // an under-claim that reconciles against everything else on the row) and
  // `awaiting_processing` (statements were uploaded but never became claims —
  // not categorised yet, unreconciled, or an incomplete batch). `none` does NOT
  // refuse: it means nothing was ever uploaded, and a labour-only subbie is
  // entitled to authorise a return with no bank-derived expenses. Guarding on
  // `kind !== "ready"` here would be exactly backwards.
  //
  // 409, matching the second-check flag refusal: this is a "not yet", not a
  // permanent rejection. It clears on its own once the categorise pass runs.
  // Deliberately NOT acknowledgeable — unlike a second-check flag, there is no
  // judgement for the customer to exercise here. They cannot know what is
  // missing, so there is nothing for `acknowledgedFlagCodes` to name.
  if (loaded.kind === "awaiting_processing" || loaded.kind === "unavailable") {
    return NextResponse.json(
      { error: "statements_awaiting_processing" },
      { status: 409 },
    );
  }
  const proposals = loaded.kind === "ready" ? loaded.proposals : [];

  // A failed scopes read is NOT "no answer has a scope" — it is "we cannot
  // tell whether these answers still cover their groups", and this is the
  // request that commits a figure. 503, not a guess in either direction, and
  // deliberately not a 409: nothing about the case is wrong, our read is.
  if (answerScopes === null) {
    return NextResponse.json(
      { error: "answer_scopes_unavailable" },
      { status: 503 },
    );
  }

  // Drop any answer a later upload has outgrown BEFORE anything is derived
  // from it. A re-asked group leaves its question outstanding, which the
  // `applied.outstanding` guard below turns into a 409 rather than a snapshot.
  const { inScope: answers } = splitByScope(
    storedAnswers,
    proposals,
    answerScopes,
  );

  const applied = applyAnswers(proposals, answers, locks, knownVehicles);

  // Nothing outstanding, or there is no final figure to authorise. Provisional
  // totals are silent under-claims, which is why the screen hides the control —
  // this is the server-side half of that rule, since the screen can be bypassed.
  if (applied.outstanding.length > 0) {
    return NextResponse.json(
      { error: "questions_outstanding" },
      { status: 409 },
    );
  }

  const built = recomputeInputFromAnswers({
    applied,
    answers,
    taxYear: selectedCase.taxYear,
    region: selectedCase.taxRegion ?? DEFAULT_TAX_REGION,
  });
  if (!built.ok) {
    return NextResponse.json({ error: built.missing }, { status: 409 });
  }

  const outcome = recompute(built.input);
  if (!outcome.ok) {
    // A legitimate state for a case to be in (unsupported year or region), not
    // a fault — so 409 rather than 500, and the reason is passed through.
    return NextResponse.json({ error: outcome.refusal }, { status: 409 });
  }

  // The auto second check GATES the authorisation rather than annotating it — but
  // as a RE-CONFIRMATION, not a wall. Aaron, 2026-08-18: "If one fires — yes, ask
  // them to double-check and confirm it", which is his option (a) rather than (b),
  // halt for a human. PR #265 implemented the stricter reading, so the outright
  // block is now a 409 the customer can answer.
  //
  // THE GATE IS OPEN as of 2026-08-19 (his thresholds), so this branch is live and
  // reachable by real customers rather than dormant.
  //
  // NOTE WHAT SOFTENING THIS UNBLOCKS: billing fires at authorisation, a few lines
  // below. A flagged case previously could not authorise and therefore could not be
  // charged; now it can, once the customer has confirmed. That follows from his
  // ruling and is not a side effect anyone should have to discover later.
  const flags = runSecondCheck(outcome.result, applied.confirmed);
  if (flags.length > 0 && !acknowledgesExactly(flags, body)) {
    return NextResponse.json(
      { error: "second_check_flags", flags },
      { status: 409 },
    );
  }

  const saved = await getAuthorizationStore().saveAuthorization({
    leadId: selectedCase.leadId,
    profileId: profile.id,
    taxYear: selectedCase.taxYear,
    taxRegion: built.input.region,
    result: outcome.result,
    claimCount: applied.confirmed.length,
    acknowledgedFlagCodes: flags.map((f) => f.code),
  });

  if (!saved) {
    return NextResponse.json({ error: "not_saved" }, { status: 500 });
  }

  // ── The charge, at handover ────────────────────────────────────────────────
  // Rich, 12 Aug 2026: "once we give them the file to load into HMRC website we
  // charge, if for any reason they choose not generate file we dont". Authorising
  // is that moment in this flow — it is the point the customer commits and the
  // return becomes theirs, and it is the same event that counts them as a served
  // client (lib/billing/cohort.ts), so the two can never disagree about who was
  // charged and who counted.
  //
  // ORDER MATTERS: the authorisation is saved FIRST and its success is never
  // conditional on the charge. A failed card must not lose an authorisation the
  // customer has given — they authorised, that is a fact, and it is recorded.
  //
  // The payment record is found from the lead the SERVER resolved, never from a
  // `paymentId` in the body: that would let one customer name another's mandate
  // and charge their card. `chargeFilingFee` re-checks the stored cohort and
  // never throws on a decline, so `charge` below is an outcome, not an error path.
  // No mandate (billing off, or a cohort we have not priced) means no charge and
  // nothing to report. It is no longer the common case for the launch cohort: they
  // are priced at £10, so they reach this line with a mandate like anyone else.
  const payment = await getPaymentStore().latestMandateForLead(
    selectedCase.leadId,
  );
  const charge = payment
    ? await chargeFilingFee({ paymentId: payment.id })
    : null;

  // `feePence` is read off the PAYMENT ROW, never re-derived from config here:
  // the fee was resolved and persisted when the mandate was created, and
  // `chargeFilingFee` charges that stored value. A fresh `feeToChargePence` call
  // could quote a price the customer never authorised — the same reason the
  // charge helper does not re-derive it either.
  //
  // Both fields exist so the client can say what happened to the money. This is
  // the ONLY moment it can: `return_authorisations` is append-only and the
  // customer never re-POSTs, so an outcome dropped here is one a declined
  // customer is never told about.
  return NextResponse.json(
    {
      ok: true,
      charge: charge?.status ?? "none",
      feePence: payment?.amountPence ?? null,
    },
    { status: 201 },
  );
}
