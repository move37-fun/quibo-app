/**
 * POST /api/admin/bank-statements/[batchId]/categorise — classify one batch's money-out
 * lines into Aaron's HMRC expense categories.
 *
 * ---------------------------------------------------------------------------
 * WHY ONE REQUEST PER BATCH, THE OPPOSITE OF THE PARSE ROUTE.
 * ---------------------------------------------------------------------------
 * Parse splits per file because twelve sequential Opus calls cannot finish inside
 * Cloudflare's ~100s origin timeout. Categorise is ONE call over the merged group
 * list for the whole year, so it both fits comfortably and is the only granularity
 * at which grouping is correct: a merchant's spend is spread across statements, so
 * grouping per file would split one merchant into twelve unrelated questions.
 *
 * ---------------------------------------------------------------------------
 * WHY A PARTIAL BATCH IS REFUSED (409 batch_incomplete), NOT PROCESSED — AND WHY
 * "EVERY FILE RECONCILED" IS NOT THE SAME QUESTION (409 batch_unchained).
 * ---------------------------------------------------------------------------
 * Grouping money-out is only meaningful over the whole year: categorising against
 * an incomplete set of statements produces a box 20 total quietly missing months,
 * reconciling against nothing that would reveal it. A read FAILURE on the way to
 * that check is 503 read_failed — distinct from "no rows yet", because collapsing
 * the two would let a transient blip authorise re-transmitting data already stored.
 *
 * Per-file reconciliation alone does NOT establish that. A subbie who uploads
 * April–June and August–March passes every individual gate, and the same statement
 * uploaded twice under two filenames reconciles twice — so the batch CHAIN
 * (`reconcileBankBatch`, reached through `assessBatchForGrouping`) is what catches
 * the missing month and the double count. Both are refused as 409 batch_unchained,
 * because a hole under-claims and an overlap over-claims, and neither leaves
 * anything on screen looking wrong.
 *
 * A batch of ONE whose period dates could not be read takes its own code, 409
 * batch_period_unreadable: it is refused for the same conservative reason (nothing
 * proves that statement covers the year), but no join failed and none could, so
 * the missing-month message would be a false lead.
 *
 * ---------------------------------------------------------------------------
 * WHY A SUPERSEDED BATCH IS REFUSED (409 batch_superseded).
 * ---------------------------------------------------------------------------
 * The customer-facing read takes the NEWEST batch only (`loadCaseProposals`), so
 * categorising an older one transmits every merchant narrative to Anthropic —
 * irreversibly, audited and chargeable — for a set of proposals no screen will
 * ever read. The admin sees a success report while the customer's dashboard says
 * "we're still reading your statements" forever, and that spend is then never
 * asked about: an invisible under-claim behind two healthy-looking surfaces. The
 * refusal lives HERE and not only in the UI because curl works and a stale tab is
 * a second caller.
 *
 * ---------------------------------------------------------------------------
 * WHY THE AUDIT ROW IS WRITTEN BEFORE THE TRANSMISSION, AND FAILS CLOSED.
 * ---------------------------------------------------------------------------
 * Same reasoning as the parse route: the transmission IS the disclosure and cannot
 * be recalled, so no audit row means no transmission. This one is a NARRATIVE
 * disclosure (customer transaction descriptions), a separate action
 * (categorise_proposed) from statements_parsed's document disclosure — enabling
 * one flag must never imply the other is safe to transmit under.
 *
 * ---------------------------------------------------------------------------
 * WHY A MISSING TAX YEAR IS A REFUSAL (409 lead_missing_tax_year), NEVER A DEFAULT.
 * ---------------------------------------------------------------------------
 * A subbie can claim four years back and the UI never displays the year, so a
 * guessed year would be an invisible misattribution on every proposal row this
 * batch produces. This route refuses rather than guessing.
 *
 * That gap is now closed at the source — `leads.tax_year` is NOT NULL as of
 * 20260812120000, mandatory at capture, and backfilled for the historical
 * cohort/Meta-import rows that lacked one. The refusal is KEPT anyway, and not as
 * dead code: this route reads the year through `fetchById` (untyped
 * `Record<string, unknown>`), so nothing between the column and here re-checks it,
 * and a batch whose `leadId` is null still has no year to read. Belt and braces on
 * a value that decides which year's rules a proposal was made under.
 *
 * DEVIATION FROM THE PLAN: the plan/brief named `getLeadStore` (from
 * lib/leads/store.ts) as the way to read the lead's tax year. That store exposes
 * only `save()` — it is the CUSTOMER capture seam (POST /api/leads), deliberately
 * narrow so every capture call site never branches on Supabase-vs-stub. Widening
 * it to serve an internal admin reader would give every capture call site a
 * method it has no use for. Every other admin surface reads `leads` through
 * `lib/admin/data.ts` (see lib/admin/lead-detail.ts:129's `fetchById("leads", id,
 * "*")`), so this route does the same. `fetchById` THROWS on a Supabase error
 * rather than distinguishing "not found" from "read failed" the way
 * getParsedStatementsForBatch/getProposalsForBatch do, so it is wrapped below and
 * given its own discriminant (503 lead_read_failed) rather than surfacing as an
 * unhandled 500 among a set of otherwise deliberate error codes.
 *
 * KNOWN LIMIT: the step-9 "already attempted" guard is unlocked, same as the
 * parse route's equivalent (see .claude/rules/document-intake.md). Two admin
 * tabs can both pass it before either has written a row, and both will
 * transmit. Recorded as a known limit rather than fixed here.
 *
 * IMPORTANT: never log a merchant key, a transaction narrative, or an amount.
 */

import { type NextRequest, NextResponse } from "next/server";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { EXPENSE_CATEGORISE_ENABLED } from "@/config/expense-categorise";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { fetchById } from "@/lib/admin/data";
import {
  CATEGORISE_MODEL,
  sendGroupsForCategorise,
} from "@/lib/anthropic/categorise-groups";
import {
  assessBatchForGrouping,
  summariseParsedFiles,
} from "@/lib/bank-statements/parsed-status";
import { getParsedStatementsForBatch } from "@/lib/bank-statements/parsed-store";
import { summariseProposals } from "@/lib/bank-statements/proposal-status";
import {
  getProposalsForBatch,
  type ProposalRow,
  recordProposals,
} from "@/lib/bank-statements/proposal-store";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { readEnv } from "@/lib/env";
import { categoriseGroups } from "@/lib/expense-categorise/categorise";
import { groupMoneyOut } from "@/lib/expense-categorise/merchant";

export const dynamic = "force-dynamic";

/** Report handed back on a successful categorise run. */
export interface CategoriseReport {
  batchId: string;
  merchants: number;
  proposed: number;
  /**
   * Merchants the classifier read as private or household spending. Reviewed
   * against the first real batch: this is the number that says whether the
   * classifier is reaching for the exclusion sensibly or over-eagerly.
   */
  personal: number;
  unplaceable: number;
  neverAllowable: number;
  /**
   * Whether the proposal rows were actually written — see recordProposals.
   * False means the work happened — and the narratives WERE transmitted — but
   * nothing persisted. Reporting the outcome without this would be a success
   * claim with no row behind it.
   */
  stored: boolean;
}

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
  if (!EXPENSE_CATEGORISE_ENABLED) {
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

  // Step 4: the transport's credential.
  const apiKey = readEnv("ANTHROPIC_API_KEY");
  if (!apiKey) {
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }

  // Step 5: the batch itself.
  const { batchId } = await context.params;
  const store = getBankStatementStore();
  const batch = await store.getBatch(batchId);
  if (!batch) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  // Step 6: the lead's tax year, never defaulted. A batch with no lead cannot
  // have a tax year, so it takes the same refusal — no separate code, and no
  // fetchById call with a null id.
  if (!batch.leadId) {
    return NextResponse.json(
      { error: "lead_missing_tax_year" },
      { status: 409 },
    );
  }
  // Step 6b: this batch must be the lead's CURRENT one. listBatchIdsForLead is
  // newest-first and returns null (never []) on a read failure, so a transient
  // blip is 503 rather than a confident refusal — the same null-vs-empty rule the
  // parsed and proposal reads follow, and for the same reason: the wrong answer
  // here either blocks a legitimate run or authorises a pointless disclosure.
  const batchIds = await store.listBatchIdsForLead(batch.leadId);
  if (batchIds === null) {
    return NextResponse.json({ error: "batches_read_failed" }, { status: 503 });
  }
  if (batchIds[0] !== batchId) {
    return NextResponse.json({ error: "batch_superseded" }, { status: 409 });
  }

  let leadRow: Record<string, unknown> | null;
  try {
    leadRow = await fetchById("leads", batch.leadId, "tax_year");
  } catch {
    // fetchById throws on a Supabase error; caught here so this route keeps one
    // error vocabulary instead of an unhandled 500. Message deliberately not
    // surfaced — it can name the table and the query.
    return NextResponse.json({ error: "lead_read_failed" }, { status: 503 });
  }
  const taxYear = (leadRow?.tax_year as string | null | undefined) ?? null;
  if (!taxYear) {
    return NextResponse.json(
      { error: "lead_missing_tax_year" },
      { status: 409 },
    );
  }

  // Step 7: EVERY file must be reconciled AND the batch must chain. Both live in
  // `assessBatchForGrouping` (lib/bank-statements/parsed-status.ts), shared with
  // `loadCaseProposals` and `categoriseDisabledReason` so the three cannot disagree
  // about whether a customer's spend figures are complete. It RE-DERIVES
  // reconciliation rather than trusting the stored `outcome` column, and a
  // zero-file batch is reported `incomplete` rather than passing vacuously.
  const rows = await getParsedStatementsForBatch(batchId);
  if (rows === null) {
    return NextResponse.json({ error: "read_failed" }, { status: 503 });
  }
  const statuses = summariseParsedFiles(
    batch.files.map((f) => f.path ?? null),
    rows,
  );
  const verdict = assessBatchForGrouping(statuses);
  if (verdict.kind === "incomplete") {
    return NextResponse.json(
      {
        error: "batch_incomplete",
        reconciled: verdict.reconciled,
        files: verdict.files,
      },
      { status: 409 },
    );
  }
  if (verdict.kind === "unchained") {
    // No detail in the body: a chain issue's `detail` quotes a closing balance and
    // its `discrepancyPence` is a figure, and this route's vocabulary is
    // closed-set codes throughout. The admin batch-chain route is where an
    // operator reads which files do not join up.
    //
    // Two codes, because they mean different work. `batch_period_unreadable` is a
    // lone statement whose period line we could not read — there is no join to
    // fail, so telling an operator the statements do not join up sends them
    // hunting a missing month that does not exist. Still a refusal: without the
    // period we cannot prove the statement covers the year.
    return NextResponse.json(
      {
        error:
          verdict.reason === "period_unreadable"
            ? "batch_period_unreadable"
            : "batch_unchained",
      },
      { status: 409 },
    );
  }

  // Step 8: group every money-out line across the whole batch.
  const groups = groupMoneyOut(verdict.statements);
  if (groups.length === 0) {
    return NextResponse.json({ error: "no_money_out" }, { status: 409 });
  }

  // Step 9: already attempted, and not forced? Refuse — with a best-effort
  // (NOT fail-closed) denied audit row, matching the parse route's own
  // already-reconciled guard: a refusal discloses nothing, so withholding it
  // protects nothing.
  const proposalRows = await getProposalsForBatch(batchId);
  if (proposalRows === null) {
    // Same "read failure, never []" contract as getParsedStatementsForBatch.
    // Not named in the brief, but required for correctness: without this
    // branch a read failure here would crash summariseProposals rather than
    // refuse, and — worse — a transient blip would fall through as "never
    // attempted" and authorise a fresh transmission.
    return NextResponse.json(
      { error: "proposals_read_failed" },
      { status: 503 },
    );
  }
  const summary = summariseProposals(groups, proposalRows);
  if (summary.attempted && !force) {
    // subjectId is `batch.leadId` (proven non-null above), NOT a fallback to
    // batchId — that fallback was dead code. batchId instead goes in metadata
    // on every row this route writes: a lead can have several batches, and a
    // denied/failed row has no categorise_proposals rows to correlate
    // against, so batchId is what makes THIS disclosure attempt identifiable.
    await logAdminAction({
      action: "categorise_proposed",
      actor: profile,
      subjectType: "lead",
      subjectId: batch.leadId,
      leadId: batch.leadId,
      outcome: "denied",
      metadata: { merchants: groups.length, model: CATEGORISE_MODEL, batchId },
    });
    return NextResponse.json({ error: "already_categorised" }, { status: 409 });
  }

  // Step 10: audit BEFORE transmitting, and fail closed. See the header.
  const recorded = await logAdminAction({
    action: "categorise_proposed",
    actor: profile,
    subjectType: "lead",
    subjectId: batch.leadId,
    leadId: batch.leadId,
    // Metadata: the group count, the model, and the batch id (a uuid — never
    // a merchantKey, never a narrative, never an amount). batchId is what
    // lets this row be matched to a specific disclosure when a lead has more
    // than one batch.
    metadata: { merchants: groups.length, model: CATEGORISE_MODEL, batchId },
  });
  if (!recorded) {
    console.error(
      "[audit] categorise withheld — audit row could not be written",
      { actor: profile.email, batchId },
    );
    return NextResponse.json({ error: "audit_unavailable" }, { status: 503 });
  }

  const sent = await sendGroupsForCategorise({ groups, apiKey });
  if (!sent.ok) {
    // The transmission already happened (or was attempted) by the time this
    // branch runs, so the audit row above stands; this second row records that
    // the attempt failed, mirroring the parse route's failed-transport logging.
    await logAdminAction({
      action: "categorise_proposed",
      actor: profile,
      subjectType: "lead",
      subjectId: batch.leadId,
      leadId: batch.leadId,
      outcome: "failed",
      metadata: { merchants: groups.length, model: CATEGORISE_MODEL, batchId },
    });
    // sent.error is deliberately DISCARDED here, not surfaced to the client or
    // logged: the transport's error strings are operator diagnostics, not
    // proven narrative-free by contract in the way a merchantKey is, and this
    // route's error vocabulary is closed-set codes throughout. An operator who
    // needs to tell a token-ceiling truncation from a network blip should read
    // the Worker's own request logs, not this response.
    return NextResponse.json({ error: "transport_failed" }, { status: 502 });
  }

  // Step 11: validate the model's response against the groups it was asked
  // about. A structural failure here means the model was not answering the
  // question asked, so it fails the whole batch rather than persisting a
  // partial answer.
  const parsed = categoriseGroups(groups, sent.text);
  if (!parsed.ok) {
    await logAdminAction({
      action: "categorise_proposed",
      actor: profile,
      subjectType: "lead",
      subjectId: batch.leadId,
      leadId: batch.leadId,
      outcome: "failed",
      metadata: { merchants: groups.length, model: CATEGORISE_MODEL, batchId },
    });
    return NextResponse.json({ error: "invalid_response" }, { status: 502 });
  }
  const proposals = parsed.value;

  // Step 12: persist one row per merchant, then report the counts.
  const rowsToStore: ProposalRow[] = proposals.map((proposal) => {
    const { group, outcome } = proposal;
    const common = {
      batchId,
      leadId: batch.leadId,
      taxYear,
      merchantKey: group.merchantKey,
      model: CATEGORISE_MODEL,
      usage: sent.usage,
    };
    if (outcome.kind === "proposed") {
      return {
        ...common,
        outcome: "proposed" as const,
        category: outcome.category,
        confidence: outcome.confidence,
        reason: outcome.reason,
        matched: null,
      };
    }
    if (outcome.kind === "unplaceable") {
      return {
        ...common,
        outcome: "unplaceable" as const,
        category: null,
        confidence: null,
        reason: outcome.reason,
        matched: null,
      };
    }
    if (outcome.kind === "personal") {
      return {
        ...common,
        outcome: "personal" as const,
        // No category: `personal` is deliberately not an ExpenseCategoryId.
        category: null,
        confidence: outcome.confidence,
        reason: outcome.reason,
        // No deny-list entry fired — this is the classifier's reading, and the
        // customer confirms it. `matched` belongs to never_allowable alone.
        matched: null,
      };
    }
    return {
      ...common,
      outcome: "never_allowable" as const,
      category: null,
      confidence: null,
      reason: null,
      matched: outcome.matched,
    };
  });

  const stored = await recordProposals(rowsToStore);

  const report: CategoriseReport = {
    batchId,
    merchants: groups.length,
    proposed: proposals.filter((p) => p.outcome.kind === "proposed").length,
    personal: proposals.filter((p) => p.outcome.kind === "personal").length,
    unplaceable: proposals.filter((p) => p.outcome.kind === "unplaceable")
      .length,
    neverAllowable: proposals.filter(
      (p) => p.outcome.kind === "never_allowable",
    ).length,
    stored,
  };
  return NextResponse.json(report);
}
