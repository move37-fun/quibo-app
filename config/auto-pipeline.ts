/**
 * ============================================================================
 *  AUTOMATIC PARSE AND CATEGORISE — GATE AND SPEND CEILINGS
 * ============================================================================
 *
 *  Whether a customer's bank-statement upload drives the pipeline with no
 *  operator click, and the ceilings that bound what that can cost.
 *
 *  ⚠️ THIS IS THE FIRST UNBOUNDED SPEND PATH IN THE APPLICATION. Nothing in the
 *  app rate-limits anything today — the admin click has been doubling as the
 *  spend gate. Worse, the trampoline is SELF-INVOKING, so a bug here is a loop
 *  rather than a slow leak. The caps are therefore not polish: they are the
 *  reason this is safe to enable at all.
 *
 *  The ceilings are plain constants rather than env vars ON PURPOSE — they are
 *  reviewable in a diff and asserted by unit test, where an env var would be
 *  changeable without review and untestable. Only the on/off gate is env-driven.
 * ----------------------------------------------------------------------------
 */

import { readEnv } from "@/lib/env";
import { MAX_BANK_STATEMENT_FILES } from "./uploads";

/**
 * Global gate. Set the non-secret var AUTO_PIPELINE_ENABLED="true" per
 * environment in wrangler.jsonc. Unset ⇒ false, so every environment is dark by
 * default and "on for staging" stays a separate decision from "on for production".
 *
 * While false the kickoff is a no-op and the internal step route 404s, so the
 * admin routes remain the only way a document reaches a model.
 */
export const AUTO_PIPELINE_ENABLED =
  readEnv("AUTO_PIPELINE_ENABLED") === "true";

/**
 * Steps one batch may ever claim: every file parsed, then categorise, plus two
 * spare.
 *
 * There is no `chain` step — the chain ROUTE is read-only and exists for the admin
 * UI; what it computes is assessBatchForGrouping, which the pipeline calls in
 * process. The two spare cover a manual admin retry or a lease takeover, each of
 * which appends a claim row. This build has no automatic retry.
 */
export const MAX_PIPELINE_STEPS_PER_BATCH = MAX_BANK_STATEMENT_FILES + 3;

/**
 * Batches per lead per day. A subbie re-uploading repeatedly must not re-run the
 * pipeline unboundedly — re-uploading is a normal response to "that didn't work",
 * so this is an expected path rather than an abusive one.
 */
export const MAX_PIPELINE_BATCHES_PER_LEAD_PER_DAY = 3;

/**
 * Global steps per rolling 24 hours: roughly 20 full batches. Far above expected
 * launch volume (28 leads arrived in six weeks) and low enough that a runaway loop
 * stops on its own rather than being noticed on an invoice.
 */
export const MAX_PIPELINE_STEPS_PER_DAY = 300;

/**
 * How long a claimed step may be held before another runner may take it over.
 *
 * A crashed runner would otherwise hold a step forever — including against the
 * admin fallback, which is the thing meant to rescue it. Ten minutes is well above
 * the ~90-second model call it guards, so a slow-but-alive parse is never stolen.
 */
export const PIPELINE_LEASE_TTL_MS = 600_000;

export interface PipelineCapCounts {
  /** Claim rows already recorded for this batch, at any outcome. */
  stepsForBatch: number;
  /** Distinct batches of this lead that have claimed a step in the last 24h. */
  batchesForLeadToday: number;
  /** Claim rows recorded across all leads in the last 24h. */
  stepsToday: number;
}

export type PipelineCapVerdict =
  | { kind: "within" }
  | {
      kind: "exceeded";
      cap: "batch_steps" | "lead_batches_today" | "steps_today";
    };

/**
 * Pure predicate over counts, so every ceiling is testable without a database.
 *
 * Precedence is fixed and narrowest-first, so an ops alert can name ONE cause. A
 * verdict of "some cap was hit" would send someone to read three queries.
 */
export function isWithinPipelineCaps(
  counts: PipelineCapCounts,
): PipelineCapVerdict {
  if (counts.stepsForBatch >= MAX_PIPELINE_STEPS_PER_BATCH) {
    return { kind: "exceeded", cap: "batch_steps" };
  }
  if (counts.batchesForLeadToday >= MAX_PIPELINE_BATCHES_PER_LEAD_PER_DAY) {
    return { kind: "exceeded", cap: "lead_batches_today" };
  }
  if (counts.stepsToday >= MAX_PIPELINE_STEPS_PER_DAY) {
    return { kind: "exceeded", cap: "steps_today" };
  }
  return { kind: "within" };
}
