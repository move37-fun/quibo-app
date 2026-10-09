/**
 * POST /api/dashboard/dispositions — correct ONE payment inside a merchant group.
 *
 * THE POINT OF THE WHOLE PLAN. Until now a subbie could answer a merchant group
 * ("all of Screwfix was materials") and nothing narrower. This route is how they
 * say "that one £310 payment was a fridge for the house", and it writes the
 * per-line decisions in `question_submissions` that `applyAnswers` reads.
 *
 * ⚠️ TWO OWNERSHIP PROOFS, ONE WRITE PATH, mirroring
 * `POST /api/dashboard/answers` exactly — the same `CaseOwnership` discriminant,
 * the same re-derivation on each branch, the same 404s. The ledger is reachable
 * from both the dashboard and the tokenised journey, so a second, narrower
 * spelling of "may this caller touch this case" is how the two ends drift.
 *
 * ⛔ NOTHING IN THE BODY IS A CREDENTIAL, AND THAT NOW COVERS THE LINE TOO.
 * The lead comes from the session's re-derived adoptable set or from the token,
 * never from the body; and every `lineKey` is checked against THIS lead's own
 * parsed batches before anything is written. Without that second check the route
 * would happily mint a disposition for a line belonging to a stranger's case —
 * an unauthenticated write onto someone else's tax return, keyed by a value the
 * caller chose.
 *
 * ⛔ THE WHOLE BATCH IS VALIDATED BEFORE ANY OF IT IS WRITTEN. `saveDispositions`
 * is one insert and therefore atomic at the database, but that only helps if the
 * route does not hand it a partially-checked array. A half-landed batch leaves
 * the customer's screen and the stored truth disagreeing, and the disagreement is
 * invisible — the same reason the confirm+amount pair on the answers route is
 * judged member-by-member before either is saved.
 */

import { NextResponse } from "next/server";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import {
  EXPENSE_TAXONOMY_SIGNED_OFF,
  type ExpenseCategoryId,
} from "@/config/expense-categories";
import { requireCustomerApiSession } from "@/lib/auth/customer-session";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import {
  type NotEditableReason,
  notEditableReasonFor,
} from "@/lib/dispositions/resolve";
import type { SaveDispositionInput } from "@/lib/dispositions/store";
import { getDispositionStore } from "@/lib/dispositions/store";
import type { Proposal } from "@/lib/expense-categorize/types";
import { splitByScope } from "@/lib/expense-form/answer-scope";
import { dispositionKeys } from "@/lib/expense-form/scope";
import { TRANSACTION_CATEGORIES } from "@/lib/expense-form/transaction-categories";
import { EXPENSE_FORM_RULE_VERSION } from "@/lib/expense-form/types";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { applyAnswers } from "@/lib/live-questions/apply";
import { loadCaseProposals } from "@/lib/live-questions/case-proposals";
import type { ArtefactOwner } from "@/lib/live-questions/owner";
import { getLiveQuestionStore } from "@/lib/live-questions/store";
import { getAuthorizationStore } from "@/lib/recompute/authorization-store";
import { authorizeRevisionEdit } from "@/lib/return-revisions/edit-guard";
import { revisionErrorResponse } from "@/lib/return-revisions/service";
import { loadAiReviewCompletion } from "@/lib/upload/ai-review-completion";
import {
  type CaseOwnership,
  parseCaseOwnership,
} from "@/lib/upload/case-ownership";

export const dynamic = "force-dynamic";

/**
 * A sane ceiling on one request. Task 12's multi-select posts a batch, and the
 * biggest honest batch is "every payment on screen"; a few hundred is far above
 * any real case (the First-20 cohort uploads ≤12 statements) and far below
 * anything that could be used to hammer one insert.
 */
const MAX_EDITS = 500;

/** One requested correction, after validation. */
interface ParsedEdit {
  lineKey: string;
  merchantKey: string;
  category: ExpenseCategoryId | null;
  workUsePercent: number;
}

/** Accept only active transaction categories, never retired household costs. */
function isRoutableCategory(v: unknown): v is ExpenseCategoryId {
  return (
    typeof v === "string" && TRANSACTION_CATEGORIES.some((c) => c.id === v)
  );
}

/** 0..100 inclusive, whole numbers only — the column holds an integer share. */
function isWorkUsePercent(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 100;
}

/**
 * Which lines this lead may correct, and which group each belongs to.
 *
 * ⛔ BUILT FROM THE LEAD'S OWN PROPOSALS, WHICH IS THE OWNERSHIP CHECK. A
 * `lineKey` is a hash of a statement line's own fields, so it is guessable in
 * principle and copyable in practice (it is rendered into the ledger's markup).
 * Membership in THIS map is the only thing that makes it this subbie's line.
 *
 * ⛔ EVERY LINE IS PRESENT, WITH A REASON WHERE IT MAY NOT BE CORRECTED. The two
 * questions are separate and must stay so: "is this line yours" is the ownership
 * check above, and "would a decision about it be read" is
 * `notEditableReasonFor`. Collapsing them would report a legitimate line of a
 * group-decided merchant as though it belonged to someone else.
 *
 * The merchant key comes from the group, never from the request: it is
 * denormalised onto the row and read back by the group view, so a body-supplied
 * one that disagreed would file a real correction under a merchant it did not
 * happen at.
 */
function editableLines(
  proposals: readonly Proposal[],
  lineEditableMerchantKeys: ReadonlySet<string>,
): ReadonlyMap<
  string,
  { merchantKey: string; notEditableReason: NotEditableReason | null }
> {
  const lines = new Map<
    string,
    { merchantKey: string; notEditableReason: NotEditableReason | null }
  >();
  for (const proposal of proposals) {
    // ⛔ THE SAME CALL THE LEDGER RENDERS FROM, imported rather than re-spelled,
    // so the screen and this route cannot disagree about which payments may be
    // corrected. `outcome` is never null here: a proposal exists, so the
    // "never classified" reason belongs to groups this loop does not see, whose
    // lines are simply absent from the map and refused as unknown.
    const notEditableReason = notEditableReasonFor(
      proposal.outcome,
      lineEditableMerchantKeys,
      proposal.group.merchantKey,
    );
    for (const lineKey of dispositionKeys(proposal.group.lines)) {
      lines.set(lineKey, {
        merchantKey: proposal.group.merchantKey,
        notEditableReason,
      });
    }
  }
  return lines;
}

export async function POST(request: Request) {
  // The regulated gate, checked before anything else and before either
  // ownership branch — this route records the per-line decisions a return is
  // built from, so if the taxonomy sign-off were withdrawn it must stop
  // recording them rather than carry on. A 404, not a 403: the route must not
  // confirm that it exists while it is off. Same posture as the answers route.
  if (!EXPENSE_TAXONOMY_SIGNED_OFF) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  let body: { ownership?: unknown; edits?: unknown; revisionId?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  // ⛔ NO LEGACY `{ leadId }` FALLBACK. The answers route carries one as a
  // deploy-window shim for tabs holding a pre-deploy bundle; this route is new,
  // so no such tab can exist and the explicit discriminant is the only shape.
  // `parseCaseOwnership` does not read `body.leadId` on the token branch at all.
  const ownership: CaseOwnership | null = parseCaseOwnership(body.ownership);
  if (!ownership) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const rawEdits = body.edits;
  if (!Array.isArray(rawEdits) || rawEdits.length === 0) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  if (rawEdits.length > MAX_EDITS) {
    return NextResponse.json({ error: "too_many_edits" }, { status: 400 });
  }

  // ==========================================================================
  //  THE OWNERSHIP BRANCH — the only place the two proofs differ.
  // ==========================================================================
  // Each branch leaves the same two facts behind and NOTHING below consults
  // `ownership` again: which lead, and who (if anyone) is attributable.
  let leadId: string;
  /** NULL on the token path — nobody's identity has been proved. */
  let decidedByProfileId: string | null;
  /**
   * WHOSE method locks and vehicles. Per PERSON on a session, per LEAD on a
   * token, because a token proves the CASE and never the PERSON — the same
   * split `POST /api/dashboard/answers` and `loadCaseFigure` make. It matters
   * here because `applyAnswers` reads both to decide whether a motor group is
   * attributed, which is one of the states that governs the refusal below.
   */
  let artefactOwner: ArtefactOwner;

  switch (ownership.kind) {
    case "session": {
      // The dashboard flag gates THIS branch only, exactly as on the answers
      // route: the token journey must not go dark when the dashboard does.
      if (!CUSTOMER_DASHBOARD_ENABLED) {
        return NextResponse.json({ error: "not_found" }, { status: 404 });
      }

      const gate = await requireCustomerApiSession();
      if (gate.status === "signed-out") {
        return NextResponse.json({ error: "unauthorized" }, { status: 401 });
      }
      if (gate.status === "mfa-required") return gate.response;
      const { profile } = gate;

      // Re-derived from the VERIFIED session email, never from this request.
      const cases = profile.email
        ? await findAdoptableCases(profile.email)
        : [];
      const ownedCase = cases.find((c) => c.leadId === ownership.leadId);
      if (!ownedCase) {
        // 404, not 403: this must not confirm or deny that the claimed lead
        // exists at all, only that it isn't reachable from this session.
        return NextResponse.json({ error: "not_found" }, { status: 404 });
      }

      leadId = ownedCase.leadId;
      decidedByProfileId = profile.id;
      artefactOwner = { kind: "profile", profileId: profile.id };
      break;
    }
    case "token": {
      // ⛔ NO DASHBOARD FLAG AND NO SESSION on this branch — the campaign
      // journey ends on the token surface, and requiring a session would
      // reintroduce the email round-trip it exists to remove.
      const resolved = await getCisDocumentStore().findLeadForUnexpiredToken(
        ownership.token,
      );
      if (!resolved) {
        // ⛔ THE SAME 404, WITH THE SAME BODY, FOR UNKNOWN AND EXPIRED ALIKE.
        // `findLeadForUnexpiredToken` already collapses unknown / expired /
        // bogus into one null, and this preserves that: a caller cannot use the
        // response to learn that a token was ever real. Distinguishing them
        // would turn this route into an oracle for "that link existed",
        // which is a case-enumeration primitive against the campaign's own
        // links.
        return NextResponse.json({ error: "not_found" }, { status: 404 });
      }

      // ⛔ `body.leadId` IS NOT READ ON THIS PATH, and `parseCaseOwnership`
      // carries none through either. The lead comes from the token and only
      // from the token.
      leadId = resolved;
      // Nobody's identity has been proved, so nobody is attributable. Recorded
      // as NULL rather than guessed at from the lead's (unverified) email, and
      // NEVER backfilled on a later sign-in — see `SaveDispositionInput`.
      decidedByProfileId = null;
      artefactOwner = { kind: "lead", leadId: resolved };
      break;
    }
  }

  if (body.revisionId !== undefined && typeof body.revisionId !== "string")
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const edit = await authorizeRevisionEdit(
    { leadId },
    body.revisionId as string | undefined,
  );
  if (edit.kind === "error") return revisionErrorResponse(edit);
  const returnRevisionId = edit.kind === "draft" ? edit.draftId : undefined;

  if (!(await loadAiReviewCompletion(leadId))) {
    return NextResponse.json(
      { error: "ai_review_incomplete" },
      { status: 409 },
    );
  }

  // ⛔ AN AUTHORISATION IS A SNAPSHOT. Letting either a signed-in customer or
  // a token holder change dispositions afterwards would leave the live case
  // disagreeing with the return they approved. The UI removes its controls too,
  // but this route is the boundary and must refuse a direct POST independently.
  const authorizationStatus =
    await getAuthorizationStore().authorizationStatus(leadId);
  if (authorizationStatus === "unavailable") {
    return NextResponse.json(
      { error: "authorization_unavailable" },
      { status: 503 },
    );
  }
  if (authorizationStatus === "present" && edit.kind !== "draft") {
    return NextResponse.json({ error: "already_authorized" }, { status: 409 });
  }

  // ── The lines this lead actually owns ────────────────────────────────────
  const loaded = await loadCaseProposals(leadId, {
    allowIncompleteForQuestions: true,
  });
  if (loaded.kind === "unavailable") {
    // ⚠️ NOT A 400. "We could not read this case's lines" must never be
    // reported as "that line is not yours": the caller would be told their own
    // correction was illegitimate, and a retry is the right answer to our own
    // outage. Same 503 shape the authorise route uses for a failed scopes read.
    return NextResponse.json(
      { error: "proposals_unavailable" },
      { status: 503 },
    );
  }
  if (loaded.kind === "awaiting_processing") {
    // A real state the case is in, and it clears on its own once the
    // categorise pass runs. 409, not 400: nothing about the request is wrong.
    return NextResponse.json(
      { error: "statements_awaiting_processing" },
      { status: 409 },
    );
  }
  const proposals = loaded.kind === "ready" ? loaded.proposals : [];
  // The batch a row is scoped to. Only a `ready` load carries one, and a lead
  // with no batch has no editable line either, so every edit below is refused
  // before this is read.
  const batchId = loaded.kind === "ready" ? loaded.batchId : null;

  // ── Which groups a per-line decision would actually be READ for ──────────
  // ⛔ RE-DERIVED BY RUNNING `applyAnswers`, NOT INFERRED FROM THE PROPOSAL.
  // The first version of this route asked `outcome.kind === "proposed"`, which
  // names the BRANCH that reads dispositions but not the STATE: an unattributed
  // motor group, a mileage-lock refusal, a declined group and a use-of-home
  // refusal all sit inside that branch and all `continue` before the lines are
  // consulted. So the route accepted four kinds of edit that nothing would ever
  // read. `applyAnswers` now reports the answer itself
  // (`lineEditableMerchantKeys`), built at the exact points its own guards fall
  // through, and the ledger renders from the identical call — which is what
  // makes the refusal unbypassable rather than merely mirrored.
  //
  // These are the same five reads `POST /api/dashboard/answers` already makes
  // for its own visibility rebuild, with the same artefact-owner split.
  const questionStore = getLiveQuestionStore();
  const [storedAnswers, locks, knownVehicles, answerScopes, dispositions] =
    await Promise.all([
      questionStore.listAnswers(leadId),
      questionStore.listMethodLocks(artefactOwner),
      questionStore.listVehicles(artefactOwner),
      questionStore.listAnswerScopes(leadId),
      getDispositionStore().listDispositions(leadId),
    ]);
  // ⚠️ REFUSED, NOT DEFAULTED, ON EITHER FAILED READ — and 503 rather than 400
  // for the same reason as the proposals read above. An empty scopes map would
  // apply every stored answer as still current, and an empty disposition map
  // would hide this lead's own earlier corrections; both change which groups
  // come back line-editable, so either would refuse a legitimate edit or accept
  // one nothing reads.
  //
  // ⛔ AND THE THIRD READ, WHICH CANNOT REPORT ITS OWN FAILURE. `listAnswers`
  // SWALLOWS a Supabase error and returns `[]` (lib/live-questions/store.ts),
  // and `[]` is the one value that WIDENS this predicate: every group then
  // looks unanswered, takes the "outstanding, not refused" branch, and comes
  // back line-editable. A blip would turn a correctly-declined control into an
  // offered one, which is fail-OPEN on a predicate whose entire job is
  // refusing.
  //
  // `answerScopes` is the cross-check, and it is an exact one rather than a
  // heuristic: `listAnswerScopes` runs the SAME query, over the SAME table,
  // with the SAME ordering, and its own doc requires the two to agree about
  // which row is current — so it returns exactly one key per current answer
  // row. A non-empty scopes map beside an empty answer list is therefore not a
  // state a healthy pair of reads can produce; it means the answers read failed
  // while the scopes read did not. A lead with genuinely no answers has both
  // empty and passes, and a failure of both is already caught by the null above.
  //
  // ⚠️ `listMethodLocks` and `listVehicles` swallow errors the same way and are
  // deliberately NOT guarded here, because an empty result from either CANNOT
  // widen this predicate: inside `applyAnswers` both reach nothing but the
  // final `buildQuestions` call that produces `outstanding`, which this route
  // does not read. `lineEditableMerchantKeys` is derived entirely from the
  // proposals, the answers and the dispositions. The smallest honest fix if
  // that ever stops being true is to give those two store methods a nullable
  // return like `listAnswerScopes` has, which is a change across every caller
  // of both and does not belong inside a fix round.
  if (
    answerScopes === null ||
    dispositions === null ||
    (answerScopes.size > 0 && storedAnswers.length === 0)
  ) {
    return NextResponse.json(
      { error: "case_state_unavailable" },
      { status: 503 },
    );
  }
  const { inScope: scopedAnswers } = splitByScope(
    storedAnswers,
    proposals,
    answerScopes,
  );
  const applied = applyAnswers(
    proposals,
    scopedAnswers,
    locks,
    knownVehicles,
    dispositions,
  );

  const lines = editableLines(proposals, applied.lineEditableMerchantKeys);

  // ── Validate EVERY edit before writing ANY of it ─────────────────────────
  const parsed: ParsedEdit[] = [];
  const seenLineKeys = new Set<string>();
  for (const raw of rawEdits) {
    if (typeof raw !== "object" || raw === null) {
      return NextResponse.json({ error: "bad_request" }, { status: 400 });
    }
    const edit = raw as {
      lineKey?: unknown;
      merchantKey?: unknown;
      category?: unknown;
      workUsePercent?: unknown;
    };

    if (typeof edit.lineKey !== "string" || edit.lineKey.length === 0) {
      return NextResponse.json({ error: "bad_request" }, { status: 400 });
    }
    // ⛔ TWO EDITS FOR ONE LINE IN ONE BATCH IS REFUSED, not silently
    // last-wins. Every row in one insert shares a `decided_at`, so which of the
    // two won would be decided by `seq` — an implementation detail the customer
    // never chose. A confused client is better told than quietly obeyed.
    if (seenLineKeys.has(edit.lineKey)) {
      return NextResponse.json({ error: "duplicate_line" }, { status: 400 });
    }
    seenLineKeys.add(edit.lineKey);

    const known = lines.get(edit.lineKey);
    if (!known) {
      // ⛔ THE OWNERSHIP CHECK ON THE LINE ITSELF. Unknown to this lead's own
      // parsed batches, so it is not theirs to correct — whether it belongs to
      // a stranger's case or to nothing at all.
      return NextResponse.json({ error: "unknown_line" }, { status: 400 });
    }
    if (known.notEditableReason !== null) {
      // ADDITION 3: a group `applyAnswers` claims group-wide would store this
      // row and never read it. Refused rather than accepted-and-ignored, and
      // the ledger declines to offer the control for the same groups using the
      // same predicate, so a subbie sees a reason rather than a dead button.
      return NextResponse.json(
        { error: "group_not_line_editable" },
        { status: 409 },
      );
    }
    // ⚠️ THE MERCHANT KEY IS THE GROUP'S, NEVER THE BODY'S — but a body that
    // disagrees is refused rather than silently corrected, because a mismatch
    // means the client is looking at something other than what it is posting.
    if (
      edit.merchantKey !== undefined &&
      edit.merchantKey !== known.merchantKey
    ) {
      return NextResponse.json({ error: "merchant_mismatch" }, { status: 400 });
    }

    // `null` is the customer saying "not for the business" — a real answer, not
    // an absent one, so it is accepted while `undefined` is not.
    if (edit.category !== null && !isRoutableCategory(edit.category)) {
      return NextResponse.json({ error: "bad_request" }, { status: 400 });
    }
    if (!isWorkUsePercent(edit.workUsePercent)) {
      return NextResponse.json({ error: "bad_request" }, { status: 400 });
    }

    parsed.push({
      lineKey: edit.lineKey,
      merchantKey: known.merchantKey,
      category: edit.category,
      workUsePercent: edit.workUsePercent,
    });
  }

  // Unreachable: `lines` is empty when there is no `ready` batch, so every edit
  // was already refused as `unknown_line` above. Kept as a fail-closed floor
  // rather than a cast, since the alternative is writing rows with no batch.
  if (batchId === null) {
    return NextResponse.json(
      { error: "statements_awaiting_processing" },
      { status: 409 },
    );
  }

  const inputs: SaveDispositionInput[] = parsed.map((edit) => ({
    ...(returnRevisionId ? { returnRevisionId } : {}),
    leadId,
    profileId: decidedByProfileId,
    batchId,
    lineKey: edit.lineKey,
    merchantKey: edit.merchantKey,
    category: edit.category,
    workUsePercent: edit.workUsePercent,
    // ⚠️ `"declined"` ONLY WHERE THE CUSTOMER DECLINED. A null category on this
    // route can mean exactly one thing — they looked at this payment and said it
    // was not for the business — so the reason is theirs, not a classifier's.
    // Never `personal`/`never_allowable`, which are the AI's own readings.
    exclusionReason: edit.category === null ? "declined" : null,
    // ⛔ `"line"` MEANS GENUINE FRESH PER-LINE INPUT, AND THIS IS THE ONLY
    // PLACE IN PRODUCTION THAT MINTS ONE. `reconcileGroupLines`
    // (lib/live-questions/apply.ts) EXEMPTS a `"line"` row from the cap that
    // protects against a stale group share being over-claimed, on the reasoning
    // that such a row can only be an explicit, later, narrower statement by the
    // customer about one payment. Every row written here is exactly that: a
    // person standing in the ledger looking at one payment. Stamping it on a
    // mechanical value — a default, a copy-forward of an existing row, a
    // migration — would silently turn that exemption into an over-claim route.
    //
    // ⚠️ ONE OTHER PLACE WRITES A `"line"` ROW, AND IT CAN ONLY EVER REDUCE ONE.
    // The group-answer fan-out in app/api/dashboard/answers/route.ts caps a
    // PRE-EXISTING `"line"` row's share down to the group's own share
    // (`Math.min`), preserving its category and exclusion reason. That is not
    // the mechanical stamp this rule forbids: it mints nothing, it raises
    // nothing, and it exists because the exemption above assumes an ordering
    // ("later than the group answer") that a fresh case violates. Read the two
    // rules together as: FRESH per-line input comes from here, and a `"line"`
    // row's share may be reduced from there. Nothing else may touch either.
    decidedBy: "line",
    ruleVersion: EXPENSE_FORM_RULE_VERSION,
  }));

  const saved = await getDispositionStore().saveDispositions(inputs);
  if (!saved) {
    // ⚠️ A REAL FAILURE, REPORTED. Unlike the answers route's fan-out — which
    // swallows a disposition write failure because the customer's ANSWER is
    // already safely saved and the rows are repairable — this request IS the
    // customer's decision. Reporting success for a write that did not land
    // would leave their screen showing a correction the return does not carry.
    return NextResponse.json({ error: "save_failed" }, { status: 500 });
  }

  return NextResponse.json({ ok: true }, { status: 200 });
}
