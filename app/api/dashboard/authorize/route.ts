/**
 * Record that a customer authorised their computed return figure.
 *
 * ⛔ THE FIGURE IS NEVER TAKEN FROM THE REQUEST. The body carries a proof of
 * ownership and an optional setup-record selector: this route re-loads the answers and proposals and
 * RECOMPUTES server-side, then stores what it computed. A client-supplied box 20
 * would let anyone authorise any number against their own case — and it would
 * render perfectly on every later screen, because nothing downstream re-derives
 * it. Same instinct as `POST /api/dashboard/answers` re-deriving ownership from
 * the session rather than trusting `leadId`.
 *
 * ⛔ TWO PROOFS, ONE BODY OF WORK (Stage 4, 16 Sep 2026). A signed-in customer
 * offers `{ kind: "session", leadId }`; the holder of an upload link offers
 * `{ kind: "token", token }` and never signs in at all. They differ ONLY in the
 * switch below — which lead, whose identity, which tax context, which owner the
 * per-person artefacts belong to — and everything after it is shared, so the
 * two callers cannot drift about what may be authorised or what is charged.
 * A legacy `{ leadId }` body is still read as a session claim, exactly as the
 * answers route reads it, so no already-loaded dashboard tab breaks.
 *
 * A refusal from recompute is a 409, not a 500: an unsupported tax year or
 * region is a legitimate state for a case to be in, not a fault.
 */

import { NextResponse } from "next/server";
import { POST as prepareReturn } from "@/app/api/prepared-return/route";
import { AUTHORIZE_CODE_REQUIRED } from "@/config/authorize-code";
import {
  isBillingEligible,
  isFreeFilingCohort,
  QUIBO_FEE_AMOUNT,
} from "@/config/billing";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { RETURN_REVISIONS_ENABLED } from "@/config/return-revisions";
import type { TaxRegion } from "@/config/tax-rates";
import { TOKEN_JOURNEY_STEPPED } from "@/config/token-journey";
import { requireCustomerApiSession } from "@/lib/auth/customer-session";
import { chargeFilingFee } from "@/lib/billing/charge";
import { resolveCohortForLead } from "@/lib/billing/cohort";
import { confirmedMandateForLead } from "@/lib/billing/confirmed-mandate";
import { getPaymentStore } from "@/lib/billing/store";
import { getCisReviewDraft } from "@/lib/cis-documents/review";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { getDeclarationStore } from "@/lib/declarations/store";
import { getDispositionStore } from "@/lib/dispositions/store";
import { splitByScope } from "@/lib/expense-form/answer-scope";
import { filingAnswerSummary } from "@/lib/filing/answer-summary";
import { buildCalculationBreakdown } from "@/lib/filing/calculation-breakdown";
import { preparedArtifactDigest } from "@/lib/filing/prepared-artifact-digest";
import { getPreparedArtifactStore } from "@/lib/filing/prepared-artifact-store";
import { incompleteReturnReason } from "@/lib/filing/return-readiness";
import { getLeadStore } from "@/lib/leads/store";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { loadCaseProposals } from "@/lib/live-questions/case-proposals";
import type { ArtefactOwner } from "@/lib/live-questions/owner";
import { getLiveQuestionStore } from "@/lib/live-questions/store";
import { assertPreparedArtifactProfile } from "@/lib/pdf-rendering/profile-store";
import { getAuthorizationStore } from "@/lib/recompute/authorization-store";
import { caseFigureFrom } from "@/lib/recompute/case-figures";
import { resolvePaidPurchase } from "@/lib/return-revisions/purchase";
import {
  checkAuthorizeCode,
  codeUsability,
  hashAuthorizeCode,
} from "@/lib/upload/authorize-code";
import { parseCaseOwnership } from "@/lib/upload/case-ownership";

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
  // ⛔ THE ONLY GATE BOTH PROOFS SHARE. The taxonomy decides what may be claimed
  // at all, so it protects the regulated figure whichever door the caller came
  // through, and a 404 keeps the route from confirming it exists while the flow
  // is dark. CUSTOMER_DASHBOARD_ENABLED is deliberately NOT here: it gates the
  // session branch alone, inside the switch below, for the same reason the
  // answers route gates only its session branch. Riding it here would take the
  // campaign's own token journey dark whenever the dashboard went dark.
  if (!EXPENSE_TAXONOMY_SIGNED_OFF) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  let body: {
    leadId?: unknown;
    ownership?: unknown;
    acknowledgedFlagCodes?: unknown;
    paymentId?: unknown;
    code?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  // Which proof did the caller offer? A body with no `ownership` is the legacy
  // dashboard shape and is read as a session claim, exactly as the answers route
  // reads it, so no already-loaded tab breaks on the deploy.
  const claimedLeadId = typeof body.leadId === "string" ? body.leadId : "";
  // The one-time code presented for the token-branch authorise gate. Read
  // beside the other body fields; only the token case ever consults it.
  const presentedCode = typeof body.code === "string" ? body.code.trim() : "";
  const ownership =
    parseCaseOwnership(body.ownership) ??
    (claimedLeadId
      ? ({ kind: "session", leadId: claimedLeadId } as const)
      : null);
  if (!ownership) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  // ==========================================================================
  //  THE OWNERSHIP BRANCH — the only place the two proofs differ.
  // ==========================================================================
  //
  // Each branch must leave the same four facts behind, and NOTHING below this
  // point may consult `ownership` again: the lead, who (if anyone) is
  // attributable, the tax context to recompute against, and which owner the
  // per-person artefacts belong to. Everything after is identical for both
  // callers, which is what stops the two paths drifting on the outstanding
  // guard, the second check, the already-authorised refusal or the charge.
  let leadId: string;
  /** NULL on the token path — nobody's identity has been proved. */
  let authorizedByProfileId: string | null;
  let taxYear: string | null;
  let taxRegion: TaxRegion | null;
  let artefactOwner: ArtefactOwner;

  switch (ownership.kind) {
    case "session": {
      // The dashboard flag gates THIS branch only. Both /dashboard pages
      // notFound() on it, so without it "the customer dashboard is dark" would
      // hide the screens while any signed-in user with a matching lead could
      // still write a trigger-protected authorisation row and be charged for it.
      if (!CUSTOMER_DASHBOARD_ENABLED) {
        return NextResponse.json({ error: "not_found" }, { status: 404 });
      }

      // Session AND assurance level. The 401 body is this route's own published
      // contract, so the gate reports signed-out without dictating one; the MFA
      // refusal is a 403, because the caller IS authenticated and only owes a
      // factor. Both land before any authorisation or charge happens.
      const gate = await requireCustomerApiSession();
      if (gate.status === "signed-out") {
        return NextResponse.json({ error: "unauthorized" }, { status: 401 });
      }
      if (gate.status === "mfa-required") return gate.response;
      const { profile } = gate;

      // Re-derive ownership from the VERIFIED session email, never the body — a
      // claimed id outside that set 404s rather than confirming it exists.
      const cases = profile.email
        ? await findAdoptableCases(profile.email)
        : [];
      const selectedCase = cases.find((c) => c.leadId === ownership.leadId);
      if (!selectedCase) {
        return NextResponse.json({ error: "not_found" }, { status: 404 });
      }

      leadId = selectedCase.leadId;
      authorizedByProfileId = profile.id;
      taxYear = selectedCase.taxYear;
      taxRegion = selectedCase.taxRegion;
      artefactOwner = { kind: "profile", profileId: profile.id };
      break;
    }
    case "token": {
      // ⛔ THE JOURNEY FLAG GATES THIS BRANCH, AND ONLY THIS BRANCH (16 Sep
      // 2026). `/upload/<token>/return` — the ONLY screen that offers a token
      // holder this route — 404s unless `TOKEN_JOURNEY_STEPPED` is on, and that
      // flag is deliberately absent from production's `wrangler.jsonc`. Without
      // this check the page was dark there while the route stayed live, so a
      // holder of ANY production upload link could POST setup-intent, then here,
      // then `/api/prepared-return` and complete the whole paid close with no
      // page and no sign-in. Before Stage 4 these routes had no token branch at
      // all, so the reachability was new and the docs still described the
      // stepped journey as staging-only.
      //
      // ⛔ BEFORE THE TOKEN IS READ, and answering EXACTLY as an unknown token
      // does. A distinguishable refusal ("flag off") would turn the gate into an
      // oracle for which tokens are real, which is the property every other
      // refusal on this branch is written to preserve.
      //
      // ⛔ THE SESSION BRANCH IS DELIBERATELY UNTOUCHED. The dashboard is a
      // different surface with its own flags and must keep working in production
      // exactly as it does today.
      if (!TOKEN_JOURNEY_STEPPED) {
        return NextResponse.json({ error: "not_found" }, { status: 404 });
      }

      // ⛔ NO SESSION AND NO DASHBOARD FLAG. Requiring either would reintroduce
      // the email round-trip this surface exists to remove, or take the campaign
      // journey dark with a screen it does not use.
      //
      // ⛔ THE LEAD COMES FROM THE TOKEN AND FROM NOWHERE ELSE. `body.leadId` is
      // not read here and `parseCaseOwnership` carries none through on this
      // member: a body-supplied lead id would be an attacker-chosen case with no
      // check between it and a row that snapshots a tax figure and charges a card.
      const resolved = await getCisDocumentStore().findLeadForUnexpiredToken(
        ownership.token,
      );
      if (!resolved) {
        // Unknown, expired and revoked all land here. `findLeadForUnexpiredToken`
        // already collapses the three into one null, and this keeps that
        // property: nothing in the response says which it was.
        return NextResponse.json({ error: "not_found" }, { status: 404 });
      }

      const context = await getLeadStore().taxContextFor(resolved);
      // A live token whose lead we cannot read gets the SAME 404, so reaching
      // the lead store is not an oracle for "that token was real". Note this is
      // NOT the tax-year refusal below: this is "no case could be established",
      // the token-side twin of the session branch's unowned-case 404.
      if (!context) {
        return NextResponse.json({ error: "not_found" }, { status: 404 });
      }

      // ⛔ SAME 404 AS EVERY OTHER UNRESOLVABLE TOKEN, deliberately NOT the
      // shared 400 below. `leads.tax_year` has been NOT NULL since migration
      // 20260812120000, which is why this is unreachable in practice today —
      // but a security property should never rest on a constraint in a
      // different file. Falling through to the 400 here would make the
      // 400-vs-404 split itself an oracle for "that token was real": an
      // attacker probing tokens would learn a 400 means the lead exists.
      if (!context.taxYear) {
        return NextResponse.json({ error: "not_found" }, { status: 404 });
      }

      // ⛔ THE CODE IS CHECKED HERE, INSIDE THE TOKEN CASE, because nothing
      // below the switch may consult `ownership` again and this gate exists
      // for one door only. Being here also puts it ahead of the outstanding
      // check, the snapshot and `chargeFilingFee`, which is the required
      // order: a failed code must never reach the charge.
      if (AUTHORIZE_CODE_REQUIRED && !presentedCode) {
        return NextResponse.json({ error: "code_required" }, { status: 409 });
      }
      if (presentedCode) {
        const stored = await getLeadStore().authorizeCodeFor(resolved);
        // A read failure refuses. Waving an authorise through because we could
        // not read the credential is the one direction that must not happen.
        if (!stored) {
          return NextResponse.json({ error: "code_expired" }, { status: 409 });
        }

        // Usability comes from STORED STATE ALONE, before any hash
        // comparison and before any attempt is counted: none/expired/burned
        // collapse into one message (the remedy is the same for all three,
        // ask for a new code), and none of them may cost the customer a try
        // — they depend on nothing the customer typed.
        if (codeUsability(stored, Date.now()) !== "usable") {
          return NextResponse.json({ error: "code_expired" }, { status: 409 });
        }

        // ⛔ THE INCREMENT GATES THE EVALUATION, deliberately in that order.
        // Evaluating a guess and counting it afterwards lets N concurrent
        // requests all read the same stale `attempts`, all get compared
        // against the hash, and still cost only ONE counted attempt — the
        // limit would bound sequential guessing only, not concurrent. Optimistic
        // concurrency here (`countAuthorizeCodeAttempt` only wins if the
        // stored count still equals `stored.attempts`) means a losing
        // concurrent request never reaches a hash comparison at all.
        const won = await getLeadStore().countAuthorizeCodeAttempt(
          resolved,
          stored.attempts ?? 0,
        );
        if (!won) {
          // Another request guessing concurrently already claimed this
          // attempt slot. `attemptsRemaining` computed from our own stale
          // read would be a lie — the real count has already moved past it
          // — so we report 0 rather than a number we know is wrong.
          return NextResponse.json(
            { error: "code_invalid", attemptsRemaining: 0 },
            { status: 409 },
          );
        }

        // We hold the one attempt slot this guess consumes.
        // `checkAuthorizeCode` re-derives none/expired/burned by delegating
        // to `codeUsability` internally (so the two cannot drift apart), as
        // a defensive re-check even though `codeUsability` above already
        // ruled those out against the same `stored`.
        const check = checkAuthorizeCode(
          stored,
          await hashAuthorizeCode(resolved, presentedCode),
          Date.now(),
        );
        if (check.outcome === "wrong") {
          if (check.attemptsRemaining <= 0) {
            await getLeadStore().burnAuthorizeCode(resolved);
          }
          return NextResponse.json(
            {
              error: "code_invalid",
              attemptsRemaining: check.attemptsRemaining,
            },
            { status: 409 },
          );
        }
        // ⛔ FAIL-CLOSED BACKSTOP: the usability pre-check above should make
        // "none"/"expired"/"burned" unreachable here, but this refuses on
        // any outcome other than "ok" rather than assume the pre-check and
        // `checkAuthorizeCode` can never disagree. Without this, an outcome
        // neither branch above anticipates falls straight through to
        // `leadId = resolved` below and authorises the request.
        if (check.outcome !== "ok") {
          return NextResponse.json({ error: "code_expired" }, { status: 409 });
        }
        // outcome is "ok". A correct guess also consumes the attempt slot
        // won above — harmless, since a code is single-use and this is the
        // one authorise it will ever grant.
      }

      leadId = resolved;
      // Nobody's identity has been proved, so nobody is attributable. Recorded
      // as NULL rather than guessed at from the lead's (never verified) email.
      authorizedByProfileId = null;
      taxYear = context.taxYear;
      taxRegion = context.taxRegion;
      // Lead-scoped, never profile-scoped. A token proves the CASE, never the
      // PERSON — see lib/live-questions/owner.ts.
      artefactOwner = { kind: "lead", leadId: resolved };
      break;
    }
  }

  // Refused rather than defaulted, exactly as the answers route does: a subbie
  // can claim four years back and the year is never shown, so a misattribution
  // would be invisible. SESSION-BRANCH ONLY in practice: the token branch
  // already refused its own missing-tax-year case above with the non-
  // enumerating 404, since that caller has proved nothing about who they are
  // and a useful 400 would leak that the token was real. A signed-in caller
  // has already proved their identity and deserves the specific error.
  // Consent is required even when a card was saved before this gate returned.
  if (!(await getDeclarationStore().hasCurrentForLead(leadId))) {
    return NextResponse.json(
      { error: "declaration_required" },
      { status: 409 },
    );
  }

  if (!taxYear) {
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
  // append-only `return_authorizations` row and took a SECOND fee — the charge
  // below reads the stored mandate and, on its own, will happily create another
  // PaymentIntent.
  //
  // Checked BEFORE recompute so a repeat cannot reach the card at all, and
  // returned as 409 like every other legitimate-state refusal on this route.
  //
  // `authorizationStatus` keeps a read failure distinct from absence, so an
  // outage cannot reopen an already-authorised case or reach the card.
  const authorizationStatus =
    await getAuthorizationStore().authorizationStatus(leadId);
  if (authorizationStatus === "unavailable") {
    return NextResponse.json(
      { error: "authorization_unavailable" },
      { status: 503 },
    );
  }
  if (authorizationStatus === "present") {
    return NextResponse.json({ error: "already_authorised" }, { status: 409 });
  }

  // Read before every figure input. The insert trigger compares this count
  // under the same lead lock as removal, so a file removed while this request
  // recomputes cannot be charged from a stale snapshot.
  const documentRemovalRevision =
    await getAuthorizationStore().documentRemovalRevision(leadId);
  if (documentRemovalRevision === null)
    return NextResponse.json(
      { error: "documents_unavailable" },
      { status: 503 },
    );

  // Locks and vehicles are per PERSON (HMRC's method rule follows the vehicle
  // across tax years); answers are per lead. Both are passed to `caseFigureFrom`
  // only so its `applyAnswers` call can re-derive the OUTSTANDING set the same
  // way the questions page does — what is claimed comes from this lead's own
  // answers.
  const store = getLiveQuestionStore();
  const [
    storedAnswers,
    locks,
    knownVehicles,
    loaded,
    answerScopes,
    dispositions,
  ] = await Promise.all([
    store.listAnswers(leadId),
    store.listMethodLocks(artefactOwner),
    store.listVehicles(artefactOwner),
    loadCaseProposals(leadId),
    // ⚠️ THE SCOPE READ THIS ROUTE USED TO SKIP ENTIRELY. Without it every
    // stored answer was applied as still current, so a subbie who answered
    // a merchant group and then uploaded another statement covering more of
    // it had the old answer applied to the wider group — and this route
    // SNAPSHOTS the result into `return_authorizations`. That is a wrong tax
    // return built out of real figures, reconciling perfectly against every
    // other number on the row.
    store.listAnswerScopes(leadId),
    // ⚠️ AND THE PER-LINE DECISIONS, for the same reason: this route SNAPSHOTS
    // the figure and charges a card against it, so it must apply exactly the
    // corrections the customer made in the ledger. Per CASE, so lead-scoped
    // whichever proof got here.
    getDispositionStore().dispositionSnapshot(leadId),
  ]);

  const cisDraft = await getCisReviewDraft(leadId);
  if (cisDraft.status === "unavailable") {
    return NextResponse.json(
      { error: "cis_review_unavailable" },
      { status: 503 },
    );
  }
  if (cisDraft.status === "waiting") {
    return NextResponse.json(
      { error: "cis_statements_awaiting_review" },
      { status: 409 },
    );
  }
  if (cisDraft.status === "ready" && !cisDraft.confirmed) {
    return NextResponse.json(
      { error: "cis_review_outstanding" },
      { status: 409 },
    );
  }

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

  // The same refusal for the per-line decisions, and for the same reason it is
  // a refusal rather than a default: `null` is "we could not read what this
  // customer decided per line", not "they decided nothing". Carrying on with an
  // empty map would revert every ledger correction to the merchant group's own
  // answer and snapshot a figure the customer never saw — then charge for it.
  // 503, not 409: nothing about the case is wrong, our read is.
  if (dispositions === null) {
    return NextResponse.json(
      { error: "dispositions_unavailable" },
      { status: 503 },
    );
  }
  const dispositionRevision = dispositions.revision;
  const currentDispositions = dispositions.dispositions;

  // Drop any answer a later upload has outgrown BEFORE anything is derived
  // from it. A re-asked group leaves its question outstanding, which
  // `caseFigureFrom`'s own outstanding guard turns into a 409 below rather
  // than a snapshot.
  const { inScope: scopedAnswers } = splitByScope(
    storedAnswers,
    proposals,
    answerScopes,
  );

  // ⚠️ THE SAME STEP THE SCREEN RAN, not a second copy of it.
  // `/dashboard/questions` computes the figure it showed the customer through
  // this exact function, so the number they pressed a button to authorise and
  // the number snapshotted here cannot drift — including which second-check
  // flags fired, which `acknowledgesExactly` below compares against what they
  // confirmed. The null-region fallback lives inside it for the same reason:
  // both proofs, and the screen, must resolve a never-captured region
  // identically or they would compute different returns for one case.
  const figure = caseFigureFrom({
    proposals,
    scopedAnswers,
    locks,
    knownVehicles,
    dispositions: currentDispositions,
    taxYear,
    region: taxRegion,
  });

  // Nothing outstanding, or there is no final figure to authorise. Provisional
  // totals are silent under-claims, which is why the screen hides the control —
  // this is the server-side half of that rule, since the screen can be bypassed.
  if (figure.kind === "outstanding") {
    return NextResponse.json(
      { error: "questions_outstanding" },
      { status: 409 },
    );
  }

  if (figure.kind === "missing_input") {
    return NextResponse.json({ error: figure.missing }, { status: 409 });
  }

  if (figure.kind === "refused") {
    // A legitimate state for a case to be in (unsupported year or region), not
    // a fault — so 409 rather than 500, and the reason is passed through.
    return NextResponse.json({ error: figure.refusal }, { status: 409 });
  }
  const omitted = incompleteReturnReason(figure.result);
  if (omitted) {
    return NextResponse.json(
      { error: "return_incomplete", reason: omitted },
      { status: 409 },
    );
  }

  const answerSummary = filingAnswerSummary(scopedAnswers);
  // Freeze the exact Form explanation before comparing the preflight or charging.
  const calculationBreakdown = buildCalculationBreakdown(
    figure.result,
    figure.region,
    taxYear,
    scopedAnswers,
    figure.applied,
  );
  let preparedArtifactId: string | null = null;
  let preparedFigureDigest: string | null = null;

  if (ownership.kind === "token" || ownership.kind === "session") {
    // Stage the exact official pack from verified server figures before charging.
    // The client supplies only its ownership proof, never personal details.
    const preflight = await prepareReturn(
      new Request(
        new URL("/api/prepared-return?format=preflight", request.url),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            ownership,
          }),
        },
      ),
    );
    const refusal = (await preflight.json().catch(() => null)) as {
      error?: string;
      artifactId?: string;
      figureDigest?: string;
    } | null;
    if (!preflight.ok) {
      return NextResponse.json(
        {
          error: "pdf_unavailable",
          message:
            refusal?.error ??
            "We could not prepare your PDF. Please try again.",
        },
        { status: 409 },
      );
    }
    const boxes = figure.result.boxes;
    const expectedDigest = await preparedArtifactDigest({
      taxYear,
      taxRegion: figure.region,
      box9: boxes.box9,
      box10: boxes.box10 ?? 0,
      box20: boxes.box20,
      box25: boxes.box25,
      box24_1: boxes.box24_1,
      box38: boxes.box38,
      taxDuePence: figure.result.taxDuePence,
      overpaidPence: figure.result.overpaidPence,
      answerSummary,
      calculationBreakdown,
    });
    if (!refusal?.artifactId || refusal.figureDigest !== expectedDigest) {
      return NextResponse.json({ error: "figure_changed" }, { status: 409 });
    }
    preparedArtifactId = refusal.artifactId;
    preparedFigureDigest = expectedDigest;
  }

  // ── A CHARGEABLE CASE MUST HOLD A MANDATE ──────────────────────────────────
  // ⛔ THE SERVER-SIDE HALF OF THE SCREEN'S OWN `needsCard`, and it was missing
  // (16 Sep 2026). `AuthorizationFlow` renders `CardMandateForm` first and only
  // reveals the authorise button once a card is saved — but that is a CLIENT
  // branch, so a caller who skips the form and POSTs straight here used to get
  // an authorisation with `charge: "none"` and then the clean, unstamped pack
  // from `/api/prepared-return`, for free. This is the exact reasoning that moved
  // the fee BAND server-side in the same stage; the symmetric hole, whether a fee
  // exists AT ALL, was missed with it.
  //
  // ⚠️ THE SAME EXPRESSION THE PAGE USES, deliberately, so the screen and the
  // route cannot disagree about who owes a card: `isBillingEligible(cohort) &&
  // mandate === null`. An UNPRICED cohort (null, internal, the legacy free one)
  // makes `isBillingEligible` false, so a dashboard customer in one still
  // authorises exactly as they do today — which is the case this guard must not
  // catch and the reason it is expressed this way rather than as "no mandate".
  //
  // ⚠️ BELOW THE FIGURE GATE, NEVER ABOVE IT. `resolveCohortForLead` WRITES the
  // cohort the first time it is called, and `/upload/[token]/return` is careful
  // to call it only on its `ready` branch: a subbie whose figure is not finished
  // must not be priced. Reaching here means the figure IS ready, so this is the
  // same moment the page prices them.
  //
  // The form's payment id selects its completed setup, which can be older than
  // an unused concurrent setup. The shared resolver verifies case ownership and
  // Stripe success before persisting it; an id alone never permits a charge.
  const cohort = await resolveCohortForLead(leadId);
  if (cohort === null) {
    return NextResponse.json({ error: "price_unavailable" }, { status: 409 });
  }
  if (!isBillingEligible(cohort) && !isFreeFilingCohort(cohort)) {
    return NextResponse.json({ error: "price_unavailable" }, { status: 409 });
  }
  const payment = await confirmedMandateForLead(
    leadId,
    typeof body.paymentId === "string" ? body.paymentId : undefined,
  );
  if (isBillingEligible(cohort) && payment === null) {
    return NextResponse.json({ error: "card_required" }, { status: 409 });
  }
  if (isBillingEligible(cohort) && payment?.status !== "mandate_saved") {
    return NextResponse.json({ error: "card_not_ready" }, { status: 409 });
  }

  // Never charge an old discounted mandate beneath the new £99 confirmation.
  if (payment && payment.amountPence !== QUIBO_FEE_AMOUNT) {
    return NextResponse.json({ error: "new_card_required" }, { status: 409 });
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
  const flags = figure.flags;
  if (flags.length > 0 && !acknowledgesExactly(flags, body)) {
    return NextResponse.json(
      { error: "second_check_flags", flags },
      { status: 409 },
    );
  }

  // Make the already-rendered return retrievable before committing an
  // authorization. A failed Storage read must never be followed by a charge.
  if (
    preparedArtifactId &&
    preparedFigureDigest &&
    (!(await assertPreparedArtifactProfile(
      preparedArtifactId,
      leadId,
      preparedFigureDigest,
    )) ||
      !(await getPreparedArtifactStore().markReady(
        preparedArtifactId,
        leadId,
        preparedFigureDigest,
      )) ||
      !(await getPreparedArtifactStore().readyById(
        preparedArtifactId,
        leadId,
        preparedFigureDigest,
      )))
  ) {
    return NextResponse.json({ error: "pdf_unavailable" }, { status: 503 });
  }

  const saveInput = {
    leadId,
    // NULL from the token branch, meaning "authorised by the holder of the
    // upload link for this lead". Never backfilled: a later sign-in does not
    // make the person who pressed the button knowable after the fact.
    profileId: authorizedByProfileId,
    taxYear,
    // The region the figure was actually computed under, carried out of
    // `caseFigureFrom` rather than re-derived: re-applying the null fallback
    // here would be a second copy of the rule, free to drift from the one the
    // figure was built with.
    taxRegion: figure.region,
    result: figure.result,
    claimCount: figure.applied.confirmed.length,
    acknowledgedFlagCodes: flags.map((f) => f.code),
    dispositionRevision,
    documentRemovalRevision,
    answerSummary,
    calculationBreakdown,
    ...(preparedArtifactId ? { preparedArtifactId } : {}),
  };
  const saved =
    RETURN_REVISIONS_ENABLED && payment
      ? await getAuthorizationStore().saveAuthorizationRecord(saveInput)
      : await getAuthorizationStore().saveAuthorization(saveInput);

  if (saved === "stale_documents") {
    return NextResponse.json({ error: "documents_changed" }, { status: 409 });
  }
  if (!saved) {
    return NextResponse.json({ error: "not_saved" }, { status: 500 });
  }

  // A failed binding is recoverable, but it must stop before taking any money.
  if (
    RETURN_REVISIONS_ENABLED &&
    payment &&
    (typeof saved !== "object" ||
      !(await getPaymentStore().bindPaymentAuthorization(
        payment.id,
        saved.id,
        leadId,
      )))
  ) {
    return NextResponse.json(
      { error: "purchase_unavailable" },
      { status: 503 },
    );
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
  //
  // ⚠️ `payment` IS THE READ TAKEN BY THE CARD GUARD ABOVE, not a second one. It
  // used to be read here for the first time; reading it twice would let the guard
  // that decided this request may proceed and the row that is actually billed
  // disagree about the same person in the same request.
  const charge = payment
    ? await chargeFilingFee({ paymentId: payment.id })
    : null;
  if (RETURN_REVISIONS_ENABLED && payment && charge?.status === "succeeded") {
    // Recovery also runs on paid page reads; a storage outage never retries a charge.
    await resolvePaidPurchase(leadId, taxYear);
  }

  // ⛔ THE CUSTOMER IS NO LONGER TOLD THEY HAVE BEEN CHARGED. A receipt text fired
  // here, on BOTH doors, naming the amount and pointing at /contact if it was not
  // them. It went with the SMS notifications (Sep 2026) and NOTHING REPLACED IT:
  // we send no receipt email of our own (every template in emails/ is auth-only),
  // so unless Stripe's own receipt emails are enabled on the account, a subbie is
  // charged the filing fee with no notification from us at all. Raised in the PR
  // that removed it: enabling Stripe receipts is the cheapest replacement.

  // `feePence` is read off the PAYMENT ROW, never re-derived from config here:
  // the fee was resolved and persisted when the mandate was created, and
  // `chargeFilingFee` charges that stored value. A fresh `feeToChargePence` call
  // could quote a price the customer never authorised — the same reason the
  // charge helper does not re-derive it either.
  //
  // Both fields exist so the client can say what happened to the money. This is
  // the ONLY moment it can: `return_authorizations` is append-only and the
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
