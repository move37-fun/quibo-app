/**
 * POST /api/admin/bank-statements/[batchId]/proposals — an admin corrects a category
 * the model proposed.
 *
 * ⚠️ THIS AMENDS THE PROPOSAL, NEVER THE CLAIM, and that distinction is the whole
 * design. If the model puts TRAVIS PERKINS in `motor_and_fuel`, the subbie is asked a
 * wrong question; an override means they are asked the RIGHT one — and they still
 * answer it. `Confirmed` stays unconstructible outside the live-questions step, so no
 * suggested category, a model's or a staff member's, reaches a tax return unconfirmed.
 * Writing a claim directly from here would cross the software-not-agent line: Quibo
 * prepares figures, the subbie files them.
 *
 * IT APPENDS, IT DOES NOT UPDATE. `categorize_proposals` is append-only by trigger, and
 * `summarizeProposals` already resolves LATEST ROW PER MERCHANT KEY WINS — so one new
 * row is the entire mechanism and every existing reader picks it up unchanged. That
 * also makes an override reversible by appending again, and leaves the model's original
 * proposal in place as evidence of what was changed and when.
 *
 * NO TRANSPORT GATE. This is deliberately NOT behind `EXPENSE_CATEGORIZE_ENABLED`: that
 * flag gates SENDING a customer's transaction narratives to a third-party model, and
 * this route sends nothing anywhere. It IS behind `EXPENSE_TAXONOMY_SIGNED_OFF`, for
 * the same reason the categorise route is — a proposal is expressed in Aaron's
 * categories, so proposing against an unsigned taxonomy would be a regulated assertion
 * nobody can stand behind, however it was produced.
 *
 * NOT FAIL-CLOSED ON AUDIT, unlike the parse and categorise routes. Those transmit, and
 * a transmission cannot be recalled, so an untraced one must not exist. Nothing leaves
 * the system here, and the provenance that matters is on the row itself:
 * `proposed_by` records WHO in the same insert. A failed audit row therefore loses
 * nothing that the evidence chain depends on.
 */

import { type NextRequest, NextResponse } from "next/server";
import {
  EXPENSE_TAXONOMY_SIGNED_OFF,
  type ExpenseCategoryId,
  expenseCategoryById,
} from "@/config/expense-categories";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { fetchById } from "@/lib/admin/data";
import {
  getProposalsForBatch,
  type ProposalRecord,
  recordProposals,
} from "@/lib/bank-statements/proposal-store";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { loadBatchReview } from "@/lib/categorize-review/load";

export const dynamic = "force-dynamic";

/** What an admin may set. */
type Override =
  | { outcome: "proposed"; category: ExpenseCategoryId }
  /** Reclassify as private spend — a proposal to EXCLUDE, which the customer still confirms. */
  | { outcome: "personal" }
  /**
   * Put the merchant back to whatever the MODEL concluded.
   *
   * Carries no category, deliberately: the server reads the model's own stored row and
   * replays it. That is what makes it a revert rather than a coincidence, and it is the
   * only reason `never_allowable` can be restored at all (see below) — the value is
   * never taken from the client, so this cannot be used to declare fresh spend
   * never-allowable.
   */
  | { outcome: "revert" };

/**
 * `never_allowable` cannot be SET by hand, and can only be RESTORED.
 *
 * It is Aaron's signed-off deny list, applied in code before the model's answer is
 * honoured, and it is STATED to the customer rather than asked. Letting a staff member
 * declare spend never-allowable by hand would put a regulated judgement outside the
 * list that is supposed to be the single source of it. So `outcome: "never_allowable"`
 * is not accepted from a request body, and never will be.
 *
 * ⚠️ WHAT CHANGED, AND WHY IT IS NOT THE SAME THING. This route used to say that
 * correcting spend the deny list caught wrongly was "a change to NEVER_ALLOWABLE,
 * reviewed in a PR — not a click", and the review table hid its override control on
 * such a row to match. That conflated two different faults. The RULE being wrong is a
 * PR. The rule matching the wrong MERCHANT is not: the list matches narrative
 * substrings, so `"national insurance"` also matches NATIONAL INSURANCE BROKERS LTD —
 * a genuine, allowable business expense with no route to being claimed. An admin may
 * now override such a row, because what they are correcting is the match.
 *
 * That opened a hole this `revert` verb closes: for a deny-listed merchant the model's
 * own conclusion IS `never_allowable`, so "put it back" was unreachable through a
 * category-carrying override. Replaying the stored row keeps the invariant (no human
 * types that outcome) while making the undo work.
 *
 * `unplaceable` is not settable either, for a plainer reason: it means "we could not
 * tell", and an admin who wants the customer asked can already achieve that by leaving
 * the proposal alone.
 */
function readOverride(
  body: unknown,
): { ok: true; value: Override } | { ok: false; error: string } {
  const raw = body as { outcome?: unknown; category?: unknown } | null;
  if (raw?.outcome === "revert")
    return { ok: true, value: { outcome: "revert" } };
  if (raw?.outcome === "personal")
    return { ok: true, value: { outcome: "personal" } };
  if (raw?.outcome !== "proposed") {
    return {
      ok: false,
      error: 'outcome must be "proposed", "personal", or "revert"',
    };
  }
  // Resolved through the registry rather than cast: the id must be one this build
  // actually knows, or the override appends a row `summarizeProposals` then DROPS as
  // unusable — silently leaving the model's original proposal standing.
  const resolved =
    typeof raw.category === "string"
      ? expenseCategoryById(raw.category)
      : undefined;
  if (!resolved) {
    return { ok: false, error: "category must be a known expense category" };
  }
  return { ok: true, value: { outcome: "proposed", category: resolved.id } };
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ batchId: string }> },
) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { profile } = gate.session;

  if (!EXPENSE_TAXONOMY_SIGNED_OFF) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const { batchId } = await context.params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  const merchantKey = (body as { merchantKey?: unknown })?.merchantKey;
  if (typeof merchantKey !== "string" || merchantKey.trim().length === 0) {
    return NextResponse.json(
      { error: "invalid_merchant_key" },
      { status: 400 },
    );
  }

  const override = readOverride(body);
  if (!override.ok) {
    return NextResponse.json({ error: override.error }, { status: 400 });
  }
  const errorType = (body as { errorType?: unknown }).errorType;
  const reviewNote = (body as { reviewNote?: unknown }).reviewNote;
  if (
    ![
      "wrong_category",
      "private_spend",
      "merchant_identity",
      "other",
      "restored",
    ].includes(String(errorType)) ||
    typeof reviewNote !== "string" ||
    reviewNote.trim().length < 10 ||
    reviewNote.trim().length > 500
  ) {
    return NextResponse.json(
      { error: "invalid_review_evidence" },
      { status: 400 },
    );
  }

  const batch = await getBankStatementStore().getBatch(batchId);
  if (batch === null)
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (!batch.leadId) {
    return NextResponse.json({ error: "batch_without_lead" }, { status: 409 });
  }

  // THE MERCHANT KEY MUST EXIST IN THE LIVE BATCH. It arrives in the request body, so
  // it is a claim: accepting an unknown one would append a row that joins to nothing,
  // which is invisible — `summarizeProposals` only ever looks up keys the live parse
  // produced, so a typo would land silently and change nothing anyone could see.
  const review = await loadBatchReview(batchId);
  if (review.kind === "unavailable") {
    return NextResponse.json({ error: "read_failed" }, { status: 503 });
  }
  if (review.kind === "awaiting_processing") {
    return NextResponse.json({ error: "batch_not_ready" }, { status: 409 });
  }
  const group = review.review.groups.find((g) => g.merchantKey === merchantKey);
  if (!group) {
    return NextResponse.json({ error: "unknown_merchant" }, { status: 404 });
  }

  // The tax year is the lead's, exactly as the categorise route reads it. A row
  // without one could never be matched to the right year's claim.
  const lead = await fetchById("leads", batch.leadId, "tax_year");
  const taxYear = lead?.tax_year;
  if (typeof taxYear !== "string" || taxYear.length === 0) {
    return NextResponse.json(
      { error: "lead_missing_tax_year" },
      { status: 409 },
    );
  }

  // A REVERT'S VALUES COME FROM THE MODEL'S OWN ROW, never from the request body —
  // that is the whole mechanism. It keeps `never_allowable` unreachable by hand (a
  // client cannot name it) while still letting a deny-list match be undone, and it
  // means a revert restores the model's category, confidence and reason together
  // rather than a human's approximation of them.
  //
  // `proposedBy === null` is the model. The LATEST such row wins, matching how
  // buildCategorizeReview derives `modelStatus`, so what the button offers and what
  // this writes cannot drift.
  const rows = await getProposalsForBatch(batchId);
  if (rows === null) {
    return NextResponse.json({ error: "read_failed" }, { status: 503 });
  }
  const merchantRows = rows
    .filter((row) => row.merchantKey === merchantKey)
    .sort(
      (a, b) =>
        a.proposedAt.localeCompare(b.proposedAt) || (a.seq ?? 0) - (b.seq ?? 0),
    );
  const source = merchantRows.at(-1);
  const model = merchantRows.filter((row) => row.proposedBy === null).at(-1);
  if (!source?.id || !model?.id) {
    return NextResponse.json({ error: "no_model_proposal" }, { status: 409 });
  }
  let replay: ProposalRecord | null = null;
  if (override.value.outcome === "revert") {
    replay = model;
    if (replay === null) {
      // Nothing of the model's to go back to. 409 rather than 400: the request was
      // well-formed, the batch simply has no model proposal for this merchant.
      return NextResponse.json({ error: "no_model_proposal" }, { status: 409 });
    }
  }

  /**
   * The conclusion to append. One branch per verb rather than a chain of ternaries —
   * a revert copies FIVE fields off the model's row together, and mixing them with a
   * human's would produce a row that is neither (the model's category carrying a
   * staff member's reason prose, say).
   */
  const conclusion = replay
    ? {
        outcome: replay.outcome,
        category: replay.category,
        confidence: replay.confidence,
        reason: replay.reason,
        matched: replay.matched,
        // The CONTENT is this model's, so the column names it. `proposedBy` below is
        // what records that a human put it back — the two together are exactly the
        // "restored to the AI's category by X" state the review surface derives.
        model: replay.model,
      }
    : {
        // Each arm names its own literal `outcome`. Widening it to
        // `override.value.outcome` would carry "revert" into a type that cannot hold it
        // — and a revert never reaches here, because it either resolved a `replay` row
        // above or already returned 409.
        ...(override.value.outcome === "proposed"
          ? {
              outcome: "proposed" as const,
              category: override.value.category,
              reason: "Reviewed and set by Quibo.",
            }
          : {
              outcome: "personal" as const,
              category: null,
              reason: "Reviewed by Quibo and treated as personal spending.",
            }),
        // A human is certain in a way a confidence band does not describe, and the band
        // only ever decides how the question is ASKED (high confidence batches into one
        // sweep). "high" keeps an overridden merchant in the quick path, which is the
        // point of correcting it.
        confidence: "high" as const,
        matched: null,
        // Attribution: not a model, and the column is NOT NULL, so it says so plainly
        // rather than naming one that did not produce this row.
        model: "admin-override",
      };

  const stored = await recordProposals([
    {
      batchId,
      leadId: batch.leadId,
      taxYear,
      merchantKey,
      ...conclusion,
      usage: null,
      proposedBy: profile.email,
      sourceProposalId: source.id,
      modelProposalId: model.id,
      reviewErrorType: String(errorType),
      reviewNote: reviewNote.trim(),
    },
  ]);

  if (!stored) {
    return NextResponse.json({ error: "write_failed" }, { status: 503 });
  }

  await logAdminAction({
    action: "categorise_overridden",
    actor: profile,
    subjectType: "lead",
    subjectId: batch.leadId,
    leadId: batch.leadId,
    // No merchant key and no narrative: `merchant_key` is transcribed customer
    // narrative, and the audit trail's no-PII rule is real. The row in
    // categorize_proposals already records which merchant, and who.
    metadata: {
      batchId,
      // The VERB the admin used, kept alongside the resulting outcome so the trail
      // distinguishes "set this to materials" from "put this back to what the model
      // said" even when both land on the same category. Deriving it later from the
      // rows is possible but needs the model's row too; recording it is one word.
      verb: override.value.outcome,
      outcome: conclusion.outcome,
      ...(conclusion.category ? { category: conclusion.category } : {}),
      // Names the deny-list rule an override is stepping past. Not customer
      // narrative — it is our own constant from NEVER_ALLOWABLE — and it is the one
      // fact that makes such a row's history reviewable: "which rule was overruled".
      ...(group.status.kind === "never_allowable"
        ? { overrodeDenyListRule: group.status.matched }
        : {}),
    },
  });

  return NextResponse.json({ ok: true });
}
