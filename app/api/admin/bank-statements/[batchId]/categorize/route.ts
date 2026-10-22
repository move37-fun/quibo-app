/**
 * POST /api/admin/bank-statements/[batchId]/categorize — classify one batch's money-out
 * lines into Aaron's HMRC expense categories.
 *
 * A THIN WRAPPER, on purpose. Everything about *categorising* — the one-call-per-batch
 * reasoning, the partial/unchained/superseded refusals, the never-defaulted tax year,
 * the log-before-transmit ordering and the fail-closed audit row — lives in
 * lib/bank-statements/pipeline.ts `runCategorize`, because a background runner must
 * perform exactly the same categorise. Two implementations of "transmit a customer's
 * transaction narratives to a third-party model" would drift, and one of them would
 * eventually lose a guard. The reasoning for each of those positions moved with the
 * code, onto that function's own doc comment — including the recorded deviation about
 * reading `leads.tax_year` through `lib/admin/data.ts`'s `fetchById` rather than
 * `getLeadStore`. Read it before changing any of them.
 *
 * What stays here is what is genuinely about being an ADMIN request: the dashboard gate
 * and role check (`requireAdminApi()`), body validation (`readForce`), and the mapping
 * from a refusal code to an HTTP response. `runCategorize` is handed the resolved
 * `Profile` and does not know how identity was established.
 */

import { type NextRequest, NextResponse } from "next/server";
import { isBankCardAiAdmissionEnabled } from "@/config/auto-pipeline";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { EXPENSE_CATEGORIZE_ENABLED } from "@/config/expense-categorize";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminActionWithId } from "@/lib/admin/audit";
import { isUuid } from "@/lib/admin/audit-fields";
import { getAdminSupabase } from "@/lib/admin/data";
import { runCategorize } from "@/lib/bank-statements/pipeline";
import { retirePipelineBatch } from "@/lib/bank-statements/pipeline-queue";

export const dynamic = "force-dynamic";

// Re-exported so existing consumers of the route's response shape keep one import.
export type { CategorizeReport } from "@/lib/bank-statements/pipeline";

/**
 * Validate the optional `force` flag: re-send a batch that was already categorised.
 *
 * Strict boolean, never coerced — the FilingTradingPeriod precedent, mirroring the
 * parse route's own `readForce`. A truthy string silently meaning "yes" would turn
 * a typo into a fresh disclosure of a customer's transaction narratives.
 */
function readForce(
  body: unknown,
): { ok: true; force: boolean } | { ok: false; error: string } {
  const force = (body as { force?: unknown } | null)?.force;
  if (force === undefined) return { ok: true, force: false };
  if (typeof force !== "boolean") {
    return { ok: false, error: "force must be a boolean" };
  }
  return { ok: true, force };
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ batchId: string }> },
) {
  // Step 1: the dashboard gate and the admin role, in one call.
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { profile } = gate.session;

  // Step 2: the transport's own gate, separate from the dashboard's AND from
  // AI_PARSE_ENABLED — enabling parse must never silently enable this second,
  // distinct disclosure. Then the taxonomy sign-off: every proposal is expressed
  // in Aaron's categories, so proposing against an unsigned taxonomy would
  // generate regulated assertions we cannot stand behind (matches the questions
  // page's own gate).
  //
  // Deliberately read HERE as well as inside runCategorize (which answers `disabled`
  // for a non-HTTP caller): reading them BEFORE the body is what makes this endpoint
  // respond identically to one that is not deployed. Dropping these and relying on
  // the refusal alone would 400 a malformed body while categorising is off,
  // confirming the endpoint is there. Both reads are of the same consts, so they
  // cannot disagree.
  if (!EXPENSE_CATEGORIZE_ENABLED) {
    return new NextResponse("Not found", { status: 404 });
  }
  if (!EXPENSE_TAXONOMY_SIGNED_OFF) {
    return new NextResponse("Not found", { status: 404 });
  }

  // Step 3: body validation.
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }
  const parsedForce = readForce(body);
  if (!parsedForce.ok) {
    return NextResponse.json({ error: parsedForce.error }, { status: 400 });
  }
  const { force } = parsedForce;

  const { batchId } = await context.params;
  let categoryReviewAuditId: string | undefined;
  if (isBankCardAiAdmissionEnabled() && force) {
    if (!isUuid(batchId))
      return NextResponse.json({ error: "invalid_batch" }, { status: 400 });
    const evidence =
      typeof (body as { reviewEvidence?: unknown })?.reviewEvidence === "string"
        ? (body as { reviewEvidence: string }).reviewEvidence.trim()
        : "";
    if (evidence.length < 10 || evidence.length > 2000)
      return NextResponse.json(
        { error: "invalid_review_evidence" },
        { status: 400 },
      );
    const db = getAdminSupabase();
    const { data: batch, error } = await db
      .from("document_batches")
      .select("lead_id")
      .eq("id", batchId)
      .eq("intake_kind", "statement")
      .maybeSingle();
    if (error || !batch?.lead_id)
      return NextResponse.json({ error: "batch_unavailable" }, { status: 409 });
    categoryReviewAuditId =
      (await logAdminActionWithId({
        action: "ai_category_retry_approved",
        actor: profile,
        subjectType: "lead",
        subjectId: batchId,
        leadId: batch.lead_id,
        metadata: { evidence },
      })) ?? undefined;
    if (!categoryReviewAuditId)
      return NextResponse.json({ error: "audit_unavailable" }, { status: 503 });
  }
  const result = await runCategorize({
    batchId,
    force,
    actor: profile,
    categoryReviewAuditId,
  });

  if (result.kind === "refused") {
    // The gate above normally answers first, so this branch is belt-and-braces — but
    // it must map to the SAME plain-text 404, because that is what tells the two 404s
    // apart: a JSON `{"error":"not_found"}` means an unknown batch (so both flags are
    // on and the credential check passed), a bare-text 404 means a flag is off.
    // Giving the flag a JSON body would collapse that distinction — the same contract
    // the parse route keeps for scripts/probe-anthropic-key.mjs.
    if (result.code === "disabled") {
      return new NextResponse("Not found", { status: 404 });
    }
    return NextResponse.json(
      { error: result.code, ...(result.detail ?? {}) },
      { status: result.status },
    );
  }

  if (result.report.stored && isBankCardAiAdmissionEnabled())
    await retirePipelineBatch(batchId);
  return NextResponse.json(result.report);
}
