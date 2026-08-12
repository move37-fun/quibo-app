/**
 * POST /api/dashboard/authorise — record that a customer authorises the box 20
 * expense total for one case.
 *
 * Session-gated customer endpoint, mirroring POST /api/dashboard/answers
 * exactly: same two flags, same 404-not-403 discipline on an unowned lead, same
 * refusal to guess a tax year. Read that route's header first — everything it
 * says about `leadId` being a claim rather than a credential applies here
 * unchanged, and this route re-checks it the same way.
 *
 * THE RULE THAT IS SPECIFIC TO THIS ROUTE: THE CLIENT NEVER SENDS THE FIGURE.
 * The body carries a `leadId` and nothing else. Everything that ends up in the
 * row — the total, the claims behind it, the tax year — is re-derived here from
 * stored answers and proposals and recomputed server-side. A client-supplied
 * total would make the authorisation record attacker-chosen, which defeats the
 * only thing the table exists for: being evidence that this customer took
 * responsibility for THIS figure, built THIS way.
 *
 * It therefore repeats the whole pipeline the questions page runs
 * (loadCaseProposals → buildQuestions → applyAnswers → recomputeInputFromAnswers
 * → recompute → runSecondCheck) rather than trusting anything the page rendered.
 * That duplication is deliberate: the page is a view, this is the authority.
 *
 * FOUR REFUSALS, each a distinct machine-readable reason so a client can say
 * something true about why it could not proceed:
 *  - `questions_outstanding` — anything still unanswered. A box 20 computed
 *    mid-flow is a silent under-claim, so it must never be authorisable.
 *  - `missing_turnover` / `unsupported_tax_year` — recompute's own refusals,
 *    passed through rather than flattened.
 *  - `second_check_flags` — the auto second check found something. Flags BLOCK
 *    authorisation rather than merely annotating it; see below.
 *
 * WHY FLAGS BLOCK. A second check that does not gate anything is decorative.
 * `SECOND_CHECK_SIGNED_OFF` is false today, so `runSecondCheck` returns nothing
 * whatever the rules would say and this branch is unreachable — it is written
 * now so that opening the gate does not also require rewriting the one route
 * that decides whether a figure may be committed. Flags route the customer back
 * into the questions; they never adjust a figure.
 */

import { NextResponse } from "next/server";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { SECOND_CHECK_SIGNED_OFF } from "@/config/second-check";
import { DEFAULT_TAX_REGION } from "@/config/tax-rates";
import { getCurrentProfile } from "@/lib/admin/session";
import { getAuthorisationStore } from "@/lib/authorisations/store";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { applyAnswers } from "@/lib/live-questions/apply";
import { loadCaseProposals } from "@/lib/live-questions/case-proposals";
import { buildQuestions } from "@/lib/live-questions/questions";
import { getLiveQuestionStore } from "@/lib/live-questions/store";
import { recomputeInputFromAnswers } from "@/lib/recompute/from-answers";
import { recompute } from "@/lib/recompute/recompute";
import { runSecondCheck } from "@/lib/recompute/second-check";

// Never prerender / cache — this mutates.
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  // BOTH GATES FIRST, before the session is even read — identical reasoning to
  // /api/dashboard/answers, including the 404 (this route must not confirm that
  // it exists while it is off).
  if (!CUSTOMER_DASHBOARD_ENABLED || !EXPENSE_TAXONOMY_SIGNED_OFF) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const profile = await getCurrentProfile();
  if (!profile) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let body: { leadId?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  const claimedLeadId = typeof body.leadId === "string" ? body.leadId : "";

  // Re-derive from the VERIFIED session email — never from anything in this
  // request. See findAdoptableCases' module doc: this call-site discipline is
  // the only thing standing between it and case enumeration.
  const cases = profile.email ? await findAdoptableCases(profile.email) : [];
  const ownedCase = cases.find((c) => c.leadId === claimedLeadId);
  if (!ownedCase) {
    // 404, not 403: this must not confirm or deny that `claimedLeadId` exists
    // at all, only that it isn't reachable from this session.
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  // REJECT rather than default — same rule, and the same reasoning, as the
  // answers route: recompute needs the year to pick a signed-off rate table,
  // and a subbie can legitimately be claiming several years back.
  if (!ownedCase.taxYear) {
    return NextResponse.json(
      { error: "lead_missing_tax_year" },
      { status: 400 },
    );
  }

  // `unavailable` is a read outage, never "nothing outstanding" — authorising
  // off a total we could not fully load would commit the customer to a figure
  // built from whatever happened to be readable.
  const loaded = await loadCaseProposals(ownedCase.leadId);
  if (loaded.kind === "unavailable") {
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
  const proposals = loaded.kind === "ready" ? loaded.proposals : [];

  const store = getLiveQuestionStore();
  const [answers, lock] = await Promise.all([
    store.listAnswers(ownedCase.leadId),
    store.getMethodLock(profile.id),
  ]);

  // Outstanding questions are checked HERE rather than trusting the client to
  // have hidden the button: the button is a courtesy, this is the boundary.
  const questions = buildQuestions(proposals, answers, lock);
  if (questions.length > 0) {
    return NextResponse.json(
      { error: "questions_outstanding" },
      { status: 409 },
    );
  }

  const applied = applyAnswers(proposals, answers, lock);
  const built = recomputeInputFromAnswers({
    applied,
    answers,
    taxYear: ownedCase.taxYear,
    // The region gate is CLOSED (SCOTTISH_RATES_SIGNED_OFF is false), so
    // incomeTaxBandsFor returns rest-of-UK bands for everyone and this value is
    // inert today — the same note the questions page carries.
    region: DEFAULT_TAX_REGION,
  });
  if (!built.ok) {
    return NextResponse.json({ error: "missing_turnover" }, { status: 409 });
  }

  const outcome = recompute(built.input);
  if (!outcome.ok) {
    // Pass recompute's own refusal through rather than flattening it: an
    // unsupported tax year and a missing turnover need different fixes.
    return NextResponse.json({ error: outcome.refusal }, { status: 409 });
  }

  // Belt-and-braces against the questions check above: `buildQuestions` and
  // `RecomputeResult.status` derive "is anything outstanding" independently, and
  // this route must not be the place they are allowed to disagree.
  if (outcome.result.status !== "final") {
    return NextResponse.json(
      { error: "questions_outstanding" },
      { status: 409 },
    );
  }

  const flags = runSecondCheck(outcome.result, applied.confirmed);
  if (flags.length > 0) {
    return NextResponse.json(
      { error: "second_check_flags", flags },
      { status: 409 },
    );
  }

  const saved = await getAuthorisationStore().saveAuthorisation({
    leadId: ownedCase.leadId,
    profileId: profile.id,
    taxYear: ownedCase.taxYear,
    // Whole pounds — box 20 is a whole-pound box, and this is the figure the
    // customer saw on the summary (which renders `box20 * 100` through
    // formatPence). Storing the unrounded pence total instead would record a
    // number nobody was shown.
    box20Pounds: outcome.result.boxes.box20,
    result: outcome.result,
    confirmed: applied.confirmed,
    secondCheckSignedOff: SECOND_CHECK_SIGNED_OFF,
  });
  if (!saved) {
    return NextResponse.json({ error: "save_failed" }, { status: 500 });
  }

  return NextResponse.json({ ok: true }, { status: 201 });
}
