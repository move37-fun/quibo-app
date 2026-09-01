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
 * IT APPENDS, IT DOES NOT UPDATE. `categorise_proposals` is append-only by trigger, and
 * `summariseProposals` already resolves LATEST ROW PER MERCHANT KEY WINS — so one new
 * row is the entire mechanism and every existing reader picks it up unchanged. That
 * also makes an override reversible by appending again, and leaves the model's original
 * proposal in place as evidence of what was changed and when.
 *
 * NO TRANSPORT GATE. This is deliberately NOT behind `EXPENSE_CATEGORISE_ENABLED`: that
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
import { recordProposals } from "@/lib/bank-statements/proposal-store";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { loadBatchReview } from "@/lib/categorise-review/load";

export const dynamic = "force-dynamic";

/** What an admin may set. */
type Override =
  | { outcome: "proposed"; category: ExpenseCategoryId }
  /** Reclassify as private spend — a proposal to EXCLUDE, which the customer still confirms. */
  | { outcome: "personal" };

/**
 * `never_allowable` is deliberately NOT settable.
 *
 * It is Aaron's signed-off deny list, applied in code before the model's answer is
 * honoured, and it is STATED to the customer rather than asked. Letting a staff member
 * declare spend never-allowable by hand would put a regulated judgement outside the
 * list that is supposed to be the single source of it. Correcting spend the deny list
 * caught wrongly is a change to `NEVER_ALLOWABLE`, reviewed in a PR — not a click.
 *
 * `unplaceable` is not settable either, for a plainer reason: it means "we could not
 * tell", and an admin who wants the customer asked can already achieve that by leaving
 * the proposal alone.
 */
function readOverride(
  body: unknown,
): { ok: true; value: Override } | { ok: false; error: string } {
  const raw = body as { outcome?: unknown; category?: unknown } | null;
  if (raw?.outcome === "personal")
    return { ok: true, value: { outcome: "personal" } };
  if (raw?.outcome !== "proposed") {
    return { ok: false, error: 'outcome must be "proposed" or "personal"' };
  }
  // Resolved through the registry rather than cast: the id must be one this build
  // actually knows, or the override appends a row `summariseProposals` then DROPS as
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

  const batch = await getBankStatementStore().getBatch(batchId);
  if (batch === null)
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (!batch.leadId) {
    return NextResponse.json({ error: "batch_without_lead" }, { status: 409 });
  }

  // THE MERCHANT KEY MUST EXIST IN THE LIVE BATCH. It arrives in the request body, so
  // it is a claim: accepting an unknown one would append a row that joins to nothing,
  // which is invisible — `summariseProposals` only ever looks up keys the live parse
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

  const stored = await recordProposals([
    {
      batchId,
      leadId: batch.leadId,
      taxYear,
      merchantKey,
      outcome: override.value.outcome,
      category:
        override.value.outcome === "proposed" ? override.value.category : null,
      // A human is certain in a way a confidence band does not describe, and the band
      // only ever decides how the question is ASKED (high confidence batches into one
      // sweep). "high" keeps an overridden merchant in the quick path, which is the
      // point of correcting it.
      confidence: "high",
      reason:
        override.value.outcome === "personal"
          ? "Reviewed by Quibo and treated as personal spending."
          : "Reviewed and set by Quibo.",
      matched: null,
      // Attribution: not a model, and the column is NOT NULL, so it says so plainly
      // rather than naming one that did not produce this row.
      model: "admin-override",
      usage: null,
      proposedBy: profile.email,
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
    // categorise_proposals already records which merchant, and who.
    metadata: {
      batchId,
      outcome: override.value.outcome,
      ...(override.value.outcome === "proposed"
        ? { category: override.value.category }
        : {}),
    },
  });

  return NextResponse.json({ ok: true });
}
