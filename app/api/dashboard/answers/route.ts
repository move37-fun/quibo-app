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
import {
  type ExpenseCategoryId,
  expenseCategoryById,
} from "@/config/expense-categories";
import { TAX_YEAR } from "@/config/tax-rates";
import { getCurrentProfile } from "@/lib/admin/session";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { lockFromAnswer } from "@/lib/live-questions/method-lock";
import { getLiveQuestionStore } from "@/lib/live-questions/store";
import type { Answer } from "@/lib/live-questions/types";

// Never prerender / cache — this mutates.
export const dynamic = "force-dynamic";

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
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
        (v.businessMiles === null || isFiniteNumber(v.businessMiles))
      );
    case "use_of_home_hours":
      return isFiniteNumber(v.hoursPerMonth);
    case "missing_vehicle_costs":
      return v.additionalPence === null || isFiniteNumber(v.additionalPence);
    case "confirm_batch":
    case "confirm_group":
      return typeof v.accepted === "boolean" && isValidCategory(v.category);
    case "place_unknown":
      return isValidCategory(v.category);
    case "cash_withdrawal":
      return isValidCategory(v.category) && isFiniteNumber(v.spentPence);
    case "apportionment":
      return (
        isFiniteNumber(v.privateUsePercent) &&
        v.privateUsePercent >= 0 &&
        v.privateUsePercent <= 100
      );
    case "capital_item":
      return typeof v.acknowledged === "boolean";
    default:
      return false;
  }
}

export async function POST(request: Request) {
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

  const store = getLiveQuestionStore();

  // A motor_method answer also chooses the method LOCK. Keyed on the person
  // (profile.id), not the case — see method-lock.ts's "KEYED ON THE PERSON,
  // NOT THE CASE". The store keeps only the FIRST-chosen lock, so writing a
  // second one here on a re-answer is harmless, never a silent override.
  const lock = lockFromAnswer(
    answer,
    ownedCase.taxYear ?? TAX_YEAR,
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
    // The lead's own tax year when it has one; the current signed-off year
    // otherwise (config/tax-rates.ts) — leads.tax_year is optional at capture
    // (lib/leads/store.ts), so this is a real, not hypothetical, gap to fill.
    taxYear: ownedCase.taxYear ?? TAX_YEAR,
    answer,
  });
  if (!saved) {
    return NextResponse.json({ error: "save_failed" }, { status: 500 });
  }

  return NextResponse.json({ ok: true }, { status: 201 });
}
