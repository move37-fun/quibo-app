/**
 * POST /api/dashboard/answers — persist one live-question answer.
 *
 * Session-gated customer endpoint (Supabase auth cookie via getCurrentProfile,
 * not the admin gate — this is /dashboard, not /admin). Called once per Answer
 * produced by components/dashboard/QuestionRunner.tsx: a single individual
 * question, or one call per merchant group out of the batch sweep — this route
 * has no "whole screen" shape to accept, deliberately, so it cannot become the
 * place a batch collapses back into one row.
 *
 * THE ONE RULE THIS ROUTE EXISTS TO ENFORCE: `leadId` in the body is a claim,
 * never a credential. It is re-checked against `findAdoptableCases(profile.email)`
 * — the SESSION's own verified email, never anything read from this request —
 * and rejected if it falls outside that re-derived set. Skipping this re-check
 * would let any signed-in customer write an answer onto a stranger's tax case
 * merely by knowing (or guessing) their lead id; see lib/live-questions/adopt.ts's
 * module doc, which calls this exact discipline out as the only thing standing
 * between that function and case enumeration.
 *
 * `answer` is likewise untrusted input — `isValidAnswer` below checks its shape
 * against every one of the nine QuestionKinds before it ever reaches the store,
 * including that a supplied category is one of the real nine expense categories.
 */

import { NextResponse } from "next/server";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import {
  EXPENSE_TAXONOMY_SIGNED_OFF,
  type ExpenseCategoryId,
  expenseCategoryById,
} from "@/config/expense-categories";
import { getCurrentProfile } from "@/lib/admin/session";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { lockFromAnswer } from "@/lib/live-questions/method-lock";
import { getLiveQuestionStore } from "@/lib/live-questions/store";
import type { Answer } from "@/lib/live-questions/types";

// Never prerender / cache — this mutates.
export const dynamic = "force-dynamic";

/**
 * Every Pence-typed field (`additionalPence`, `spentPence`) must be a
 * non-negative INTEGER, not merely a finite number. `live_question_answers` is
 * append-only (DB trigger — see the migration), so a malformed figure that
 * slips past this check can never be corrected, only superseded, and it sits
 * permanently in an evidence trail promised as HMRC-enquiry backup. "Money is
 * integer pence" is stated as an invariant in that migration's header and
 * enforced NOWHERE else, because the column itself is `jsonb` — this is the one
 * gate.
 *
 * PENCE ONLY. See `isNonNegativeFinite` for why the count fields are not held
 * to this.
 */
function isNonNegativeInteger(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0;
}

/**
 * The count fields (`hoursPerMonth`, `businessMiles`) — non-negative and
 * finite, deliberately NOT integer.
 *
 * They were briefly held to `isNonNegativeInteger` on the "money is integer
 * pence" rationale, which does not reach them: hours and miles are counts, not
 * money, and 37.5 hours a month or 8,200.5 miles are perfectly ordinary
 * answers. The UI has always accepted them (`inputMode="decimal"`), so the
 * stricter server rule produced an enabled button, a 400 and a question that
 * came back unanswerable on every reload. Same shape as `privateUsePercent`
 * below, which is fractional for the same reason.
 */
function isNonNegativeFinite(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0;
}

/** `null` or a real id from config/expense-categories.ts — never an invented string. */
function isValidCategory(v: unknown): v is ExpenseCategoryId | null {
  if (v === null) return true;
  return typeof v === "string" && expenseCategoryById(v) !== undefined;
}

/**
 * Shape-check an untrusted request body against the nine `Answer` kinds.
 *
 * A type-predicate cast in the same spirit as `asProposal`/`asConfirmed` —
 * trusted once this returns true, checked exhaustively (one branch per
 * `QuestionKind`) so a body claiming a kind this union doesn't have, or
 * missing that kind's required field, is rejected before touching the store.
 */
function isValidAnswer(value: unknown): value is Answer {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  if (typeof v.questionId !== "string" || v.questionId.length === 0) {
    return false;
  }

  switch (v.kind) {
    case "motor_method":
      return (
        (v.method === "mileage" || v.method === "actuals") &&
        (v.businessMiles === null || isNonNegativeFinite(v.businessMiles))
      );
    case "use_of_home_hours":
      return isNonNegativeFinite(v.hoursPerMonth);
    // A count of months, so finite-and-in-range rather than integer: a subbie
    // who started mid-month can legitimately answer 7.5. Capped at 12 because a
    // tax year has twelve months and a larger figure would inflate a flat-rate
    // claim without anything downstream noticing.
    case "use_of_home_months":
      return (
        isNonNegativeFinite(v.monthsWorkedFromHome) &&
        v.monthsWorkedFromHome <= 12
      );
    // Money, so integer pence on both fields — and BOTH are required, because a
    // turnover with no CIS figure would silently compute a refund of the whole
    // tax due. Neither may be null: recompute refuses a missing turnover, and
    // an absent CIS deduction is a real answer of zero, not an unknown.
    case "turnover_declared":
      return (
        isNonNegativeInteger(v.turnoverPence) &&
        isNonNegativeInteger(v.cisDeductedPence)
      );
    case "missing_vehicle_costs":
      return (
        v.additionalPence === null || isNonNegativeInteger(v.additionalPence)
      );
    case "confirm_batch":
    case "confirm_group":
      return typeof v.accepted === "boolean" && isValidCategory(v.category);
    case "place_unknown":
      return isValidCategory(v.category);
    case "cash_withdrawal":
      return isValidCategory(v.category) && isNonNegativeInteger(v.spentPence);
    case "apportionment":
      // A percentage, not a Pence/count field — fractional is legitimate
      // (e.g. 12.5%), so this stays a finite-number-in-range check rather
      // than an integer one.
      return (
        typeof v.privateUsePercent === "number" &&
        Number.isFinite(v.privateUsePercent) &&
        v.privateUsePercent >= 0 &&
        v.privateUsePercent <= 100
      );
    // No `capital_item` case: the outcome was deleted with Aaron's cash-basis
    // ruling (7 Aug 2026), so plant is claimed as an ordinary expense through
    // the confirm_* kinds. A stale client still posting that kind falls to
    // `default` and is REJECTED rather than stored — the right direction, since
    // an acknowledged-only answer mints no claim and would leave the spend
    // neither claimed nor excluded.
    default:
      return false;
  }
}

export async function POST(request: Request) {
  // BOTH GATES FIRST, before the session is even read.
  //
  // CUSTOMER_DASHBOARD_ENABLED: both /dashboard pages notFound() on this flag,
  // and this route is the only write behind them. Without it, "the customer
  // dashboard is dark" meant the screens were hidden while any signed-in user
  // with a matching lead could still write permanent, trigger-protected rows
  // into live_question_answers. The repo's convention is that the flag 404s
  // the API too — every /api/admin/* route (14 of them) 404s on its flag inside
  // requireAdminApi() before anything else happens.
  //
  // EXPENSE_TAXONOMY_SIGNED_OFF: spec §12 — "the flow refuses outright". This
  // route records the ANSWERS every downstream claim will be built from (no
  // `Confirmed` is minted at runtime yet — nothing calls `applyAnswers` outside
  // its tests), so if the taxonomy sign-off were ever withdrawn it must stop
  // recording answers against an unsigned taxonomy rather than carry on. Inert
  // while the
  // flag is true, which is exactly the posture the other sign-off gates keep.
  //
  // A 404 for both: this route must not confirm that it exists while it is off.
  if (!CUSTOMER_DASHBOARD_ENABLED || !EXPENSE_TAXONOMY_SIGNED_OFF) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const profile = await getCurrentProfile();
  if (!profile) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let body: { leadId?: unknown; answer?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  if (!isValidAnswer(body.answer)) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  const answer = body.answer;
  const claimedLeadId = typeof body.leadId === "string" ? body.leadId : "";

  // Re-derive from the VERIFIED session email — never from anything in this
  // request. profile.email can itself be null (a signed-in user with no
  // verified address on the profile row); findAdoptableCases would refuse an
  // empty string anyway, but short-circuiting here keeps that call's contract
  // ("email must be the caller's own verified address") visibly honoured
  // rather than relying on the callee to reject an empty one.
  const cases = profile.email ? await findAdoptableCases(profile.email) : [];
  const ownedCase = cases.find((c) => c.leadId === claimedLeadId);
  if (!ownedCase) {
    // 404, not 403: this must not confirm or deny that `claimedLeadId` exists
    // at all, only that it isn't reachable from this session.
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  // REJECT rather than default when the lead has no tax year on file — never
  // guess. `leads.tax_year` is optional at capture (lib/leads/store.ts), so
  // this is a real, not hypothetical, gap: silently stamping the current
  // TAX_YEAR onto this answer (and, worse, onto expense_method_locks'
  // first_tax_year — the sole record of which year a mileage-vs-actuals
  // choice was locked for) would be invisible in the UI, since taxYear is
  // never shown, and a subbie can legitimately be claiming several years
  // back. This repo has already been bitten by exactly this class of bug:
  // app/api/prepared-return/route.ts 400s rather than guessing a tax year
  // for the same reason ("a wrong-year return that looks perfectly filled
  // in"). A distinct machine-readable reason, not the 404 above — this is a
  // different condition, and conflating them would hide it. The real fix is
  // upstream: leads.tax_year should be non-null by capture; this reject just
  // makes that gap visible instead of silently wrong.
  if (!ownedCase.taxYear) {
    return NextResponse.json(
      { error: "lead_missing_tax_year" },
      { status: 400 },
    );
  }

  const store = getLiveQuestionStore();

  // A motor_method answer also chooses the method LOCK. Keyed on the person
  // (profile.id), not the case — see method-lock.ts's "KEYED ON THE PERSON,
  // NOT THE CASE". The store keeps only the FIRST-chosen lock, so writing a
  // second one here on a re-answer is harmless, never a silent override.
  const lock = lockFromAnswer(
    answer,
    ownedCase.taxYear,
    new Date().toISOString(),
  );
  if (lock) {
    const lockSaved = await store.saveMethodLock(profile.id, lock);
    if (!lockSaved) {
      return NextResponse.json({ error: "save_failed" }, { status: 500 });
    }
  }

  const saved = await store.saveAnswer({
    leadId: ownedCase.leadId,
    profileId: profile.id,
    taxYear: ownedCase.taxYear,
    answer,
  });
  if (!saved) {
    return NextResponse.json({ error: "save_failed" }, { status: 500 });
  }

  return NextResponse.json({ ok: true }, { status: 201 });
}
