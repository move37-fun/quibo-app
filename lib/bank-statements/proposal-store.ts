import { isBankSourceValidationEnabled } from "@/config/bank-source-validation";
import { getCurrentBankValidations } from "./source-validation-store";
/**
 * Persistence for categorise proposals: append (recordProposals) and read back
 * (getProposalsForBatch).
 *
 * Server-side only (service-role client). One row per MERCHANT GROUP — see the
 * migration header for why a batch-level row would be the wrong shape.
 *
 * The row-building half is split out as a pure function so the column mapping is
 * unit-testable without a database, in particular the assertion that no amount
 * and no raw model response ever reaches a column.
 *
 * WHY THIS LIVES IN lib/bank-statements/ AND NOT lib/expense-categorize/. The
 * categorise library is PURE — no network, no secrets, no server-only — and this
 * module imports the service-role Supabase client, so putting it there would break
 * that guarantee for every consumer and every test that relies on it. The parse
 * step already set the precedent: lib/statement-parse/ is pure and its storage
 * lives here as parsed-store.ts. A reader looking for "where do categorise rows
 * get written" therefore finds it next to the parse equivalent rather than in a
 * library documented as sending nothing.
 */

import type { ExpenseCategoryId } from "@/config/expense-categories";
import { aiEvidenceFor } from "@/lib/ai/evidence";
import {
  missingAiReviewColumn,
  withoutAiReviewColumns,
} from "@/lib/ai/schema-compat";
import type {
  ConfidenceBand,
  ProposalOutcome,
} from "@/lib/expense-categorize/types";
import { getServiceSupabase } from "@/lib/supabase/server";

export interface ProposalRow {
  /** Exact automatic source evidence used by this categorisation. */
  bankSourceValidationIds?: readonly string[];
  batchId: string;
  leadId: string | null;
  /** e.g. "2025/26". Never defaulted — see the migration header. */
  taxYear: string;
  /** Normalised merchant key. Transcribed narrative: never goes in an audit row. */
  merchantKey: string;
  outcome: "proposed" | "unplaceable" | "never_allowable" | "personal";
  /** Null unless `outcome` is "proposed". */
  category: ExpenseCategoryId | null;
  /** Set for "proposed" and "personal"; null otherwise. */
  confidence: ConfidenceBand | null;
  /** The model's customer-safe sentence. Null for never_allowable. */
  reason: string | null;
  personalReason?:
    | Extract<ProposalOutcome, { kind: "personal" }>["personalReason"]
    | null;
  /** The deny-list entry that matched. Null unless never_allowable. */
  matched: string | null;
  model: string;
  usage: { inputTokens: number; outputTokens: number } | null;
  promptText?: string;
  testRunId?: string;
  modelCategory?: string | null;
  modelConfidence?: ConfidenceBand | null;
  modelReason?: string | null;
  modelPersonalReason?: string | null;
  codeOverride?: string | null;
  /**
   * Email of the admin who overrode this proposal, or null when the MODEL produced
   * it — which is every row the categorise route writes.
   *
   * ⚠️ An override amends the PROPOSAL, never the claim. The customer still confirms
   * it: `Confirmed` is unconstructible outside the live-questions step, which is what
   * stops any suggested category — a model's or a staff member's — reaching a return
   * unconfirmed. Optional here so the categorise route's own inserts are unchanged.
   */
  proposedBy?: string | null;
  /** Exact row replaced by a human correction, plus the model's own baseline. */
  sourceProposalId?: string | null;
  modelProposalId?: string | null;
  reviewErrorType?: string | null;
  reviewNote?: string | null;
}

/** Map the domain shape to the table's columns. Pure, so the mapping is testable. */
export function buildProposalInsert(row: ProposalRow): Record<string, unknown> {
  const evidence = row.proposedBy
    ? null
    : aiEvidenceFor("categorize", row.promptText);
  return {
    ...(row.bankSourceValidationIds
      ? { bank_source_validation_ids: row.bankSourceValidationIds }
      : {}),
    batch_id: row.batchId,
    lead_id: row.leadId,
    tax_year: row.taxYear,
    merchant_key: row.merchantKey,
    outcome: row.outcome,
    category: row.category,
    confidence: row.confidence,
    reason: row.reason,
    personal_reason: row.personalReason ?? null,
    matched: row.matched,
    model: row.model,
    usage: row.usage,
    // Undefined and null both mean "the model proposed this", and both must land as
    // NULL: the column's whole point is that a human edit is distinguishable.
    proposed_by: row.proposedBy ?? null,
    prompt_sha256: evidence?.promptSha256 ?? null,
    schema_sha256: evidence?.schemaSha256 ?? null,
    rule_version: evidence?.ruleVersion ?? null,
    test_run_id: row.testRunId ?? null,
    model_category: row.modelCategory ?? null,
    model_confidence: row.modelConfidence ?? null,
    model_reason: row.modelReason ?? null,
    model_personal_reason: row.modelPersonalReason ?? null,
    code_override: row.codeOverride ?? null,
    source_proposal_id: row.sourceProposalId ?? null,
    model_proposal_id: row.modelProposalId ?? null,
    review_error_type: row.reviewErrorType ?? null,
    review_note: row.reviewNote ?? null,
  };
}

/**
 * Append every proposal row for one batch, in a single insert.
 *
 * Never throws: a persistence failure must not turn a completed categorise into
 * a 500, because the narratives have already been transmitted by that point and
 * the caller needs to report that truthfully. Mirrors recordParsedStatement.
 *
 * ONE insert for the whole batch rather than a loop: a partial write would leave
 * some merchants proposed and others silently absent, and the summariser would
 * then read the missing ones as never attempted.
 */
export async function recordProposals(
  rows: readonly ProposalRow[],
): Promise<boolean> {
  if (rows.length === 0) return true;
  try {
    const svc = getServiceSupabase();
    if (!svc) {
      console.error(
        "[categorise] Supabase not configured; results not recorded",
      );
      return false;
    }

    const inserts = rows.map(buildProposalInsert);
    const { error } = await svc.from("categorize_proposals").insert(inserts);

    if (
      missingAiReviewColumn(error) &&
      rows.every((row) => !row.proposedBy && !row.testRunId)
    ) {
      // A feature branch can run before its migration reaches the shared DB.
      // Preserve model proposals needed by the customer's return. Human edits
      // require their new provenance fields and must stay closed until migration.
      const legacy = await svc
        .from("categorize_proposals")
        .insert(inserts.map(withoutAiReviewColumns));
      if (!legacy.error) return true;
      console.error(
        "[categorise] legacy proposal insert failed",
        legacy.error.message,
      );
      return false;
    }

    if (error) {
      // Message only — never the rows, which hold transcribed narrative.
      console.error(
        "[categorise] categorize_proposals insert failed",
        error.message,
      );
      return false;
    }
    return true;
  } catch (err) {
    console.error(
      "[categorise] unexpected failure",
      err instanceof Error ? err.message : String(err),
    );
    return false;
  }
}

/** One row read back, plus when it was written. */
export interface ProposalRecord extends ProposalRow {
  id?: string;
  seq?: number;
  /** Needed to pick the LATEST row per merchant when a re-run has appended. */
  proposedAt: string;
  /** Original proposal copied after removal, without a new AI disclosure. */
  reusedFromProposalId?: string | null;
  /** Always present on a read, unlike the write shape. Null = the model. */
  proposedBy: string | null;
}

/**
 * Read every categorize_proposals row for a batch, oldest first.
 *
 * The table is append-only, so more than one row can share a `merchantKey`. This
 * function deliberately does NOT dedupe — that decision belongs to
 * `summarizeProposals`, which also holds the rule about what "latest" means.
 *
 * ⚠️ The rows this returns are PLAIN JSON: nothing here is a branded `Proposal`.
 * The brand cannot survive a round trip through the database, so a caller must
 * re-brand through `asProposal` — which `summarizeProposals` is the one place to do.
 *
 * Returns `null` when the read itself could not be performed — NEVER an empty
 * array. The distinction is load-bearing for exactly the reason
 * getParsedStatementsForBatch documents: collapsing a transient read failure into
 * the empty array a fresh batch returns would drive a re-transmission of data
 * that was already stored successfully.
 */
export async function getProposalsForBatch(
  batchId: string,
  testRunId?: string,
): Promise<ProposalRecord[] | null> {
  try {
    const svc = getServiceSupabase();
    if (!svc) {
      console.error(
        "[categorise] Supabase not configured; cannot read proposals",
      );
      return null;
    }

    const sourceEnabled = isBankSourceValidationEnabled();
    const columns =
      "id, seq, batch_id, lead_id, tax_year, merchant_key, outcome, category, confidence, reason, personal_reason, matched, model, usage, proposed_at, proposed_by, prompt_sha256, schema_sha256, rule_version, source_proposal_id, model_proposal_id, review_error_type, review_note, reused_from_proposal_id";
    const currentQuery = svc
      .from("categorize_proposals")
      .select(`${columns}, bank_source_validation_ids`)
      .eq("batch_id", batchId);
    const withSource = await (testRunId
      ? currentQuery.eq("test_run_id", testRunId)
      : currentQuery
    ).order("proposed_at", { ascending: true });
    const sourceColumnMissing =
      !sourceEnabled &&
      withSource.error?.message?.includes("bank_source_validation_ids");
    const oldQuery = sourceColumnMissing
      ? svc.from("categorize_proposals").select(columns).eq("batch_id", batchId)
      : null;
    const beforeSource = oldQuery
      ? await (testRunId
          ? oldQuery.eq("test_run_id", testRunId)
          : oldQuery
        ).order("proposed_at", { ascending: true })
      : null;
    const current = beforeSource ?? withSource;
    if (sourceEnabled && current.error) return null;
    // Run evidence must never fall back to a legacy query without run isolation.
    if (testRunId && current.error) return null;
    // A feature branch may precede the reuse migration. Keep existing review
    // evidence and sequence ordering when only this newest column is absent.
    const beforeReuse =
      !testRunId &&
      missingAiReviewColumn(current.error) &&
      current.error?.message?.includes("reused_from_proposal_id")
        ? await svc
            .from("categorize_proposals")
            .select(
              "id, seq, batch_id, lead_id, tax_year, merchant_key, outcome, category, confidence, reason, personal_reason, matched, model, usage, proposed_at, proposed_by, prompt_sha256, schema_sha256, rule_version, source_proposal_id, model_proposal_id, review_error_type, review_note",
            )
            .eq("batch_id", batchId)
            .order("proposed_at", { ascending: true })
        : null;
    const compatible = beforeReuse ?? current;
    const legacy = missingAiReviewColumn(compatible.error)
      ? await svc
          .from("categorize_proposals")
          .select(
            "id, batch_id, lead_id, tax_year, merchant_key, outcome, category, confidence, reason, personal_reason, matched, model, usage, proposed_at, proposed_by",
          )
          .eq("batch_id", batchId)
          .order("proposed_at", { ascending: true })
      : null;
    const { data, error } = legacy ?? compatible;

    if (error) {
      console.error(
        "[categorise] categorize_proposals read failed",
        error.message,
      );
      return null;
    }

    const validations = sourceEnabled
      ? await getCurrentBankValidations(batchId, testRunId)
      : [];
    if (validations === null) return null;
    const currentIds = validations
      .filter((v) => v.result.kind === "verified")
      .map((v) => v.id)
      .sort();
    const eligible = (data ?? []).filter((row) => {
      const ids = (row as Record<string, unknown>).bank_source_validation_ids;
      if (
        ids != null &&
        (!Array.isArray(ids) || !ids.every((id) => typeof id === "string"))
      )
        return false;
      return (
        JSON.stringify([...((ids as string[]) ?? [])].sort()) ===
        JSON.stringify(currentIds)
      );
    });
    return eligible.map((row) => {
      const evidence = row as typeof row &
        Partial<{
          seq: number;
          source_proposal_id: string;
          model_proposal_id: string;
          review_error_type: string;
          review_note: string;
          reused_from_proposal_id: string;
          bank_source_validation_ids: string[];
        }>;
      return {
        ...(evidence.bank_source_validation_ids
          ? { bankSourceValidationIds: evidence.bank_source_validation_ids }
          : {}),
        id: row.id,
        seq: evidence.seq,
        batchId: row.batch_id,
        leadId: row.lead_id,
        taxYear: row.tax_year,
        merchantKey: row.merchant_key,
        outcome: row.outcome as ProposalRow["outcome"],
        category: row.category as ExpenseCategoryId | null,
        confidence: row.confidence as ConfidenceBand | null,
        reason: row.reason,
        personalReason: row.personal_reason ?? null,
        matched: row.matched,
        model: row.model,
        usage: row.usage as {
          inputTokens: number;
          outputTokens: number;
        } | null,
        proposedAt: row.proposed_at,
        // Null = the model proposed it. An email = that admin overrode it.
        proposedBy: row.proposed_by ?? null,
        sourceProposalId: evidence.source_proposal_id ?? null,
        modelProposalId: evidence.model_proposal_id ?? null,
        reviewErrorType: evidence.review_error_type ?? null,
        reviewNote: evidence.review_note ?? null,
        ...(evidence.reused_from_proposal_id
          ? { reusedFromProposalId: evidence.reused_from_proposal_id }
          : {}),
      };
    });
  } catch (err) {
    console.error(
      "[categorise] unexpected failure reading categorize_proposals",
      err instanceof Error ? err.message : String(err),
    );
    return null;
  }
}
