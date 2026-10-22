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
import { MAX_BANK_STATEMENT_FILES, MAX_CARD_STATEMENT_FILES } from "./uploads";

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

/** Queue handlers run without OpenNext's fetch context, so read these at invocation time. */
export function isAutoPipelineEnabled(): boolean {
  return readEnv("AUTO_PIPELINE_ENABLED") === "true";
}

export function isDurableStatementQueueEnabled(): boolean {
  return readEnv("DURABLE_STATEMENT_QUEUE_ENABLED") === "true";
}

/** Enables the new bank/card admission RPC only after its migration is applied. */
export function isBankCardAiAdmissionEnabled(): boolean {
  return readEnv("BANK_CARD_AI_ADMISSION_ENABLED") === "true";
}

/** CIS joins the shared AI permits only in its separate Phase 2 rollout. */
export function isCisAiAdmissionEnabled(): boolean {
  return readEnv("CIS_AI_ADMISSION_ENABLED") === "true";
}

/**
 * The internal endpoint each pipeline hop POSTs to.
 *
 * IT LIVES HERE, IN A LEAF MODULE, ON PURPOSE. Both the runner (dispatching hop N+1)
 * and the upload store's kickoff (dispatching hop 0) need it, and the runner imports
 * the statement store to read a batch — so exporting it from the runner would make
 * store → kickoff → runner → store a genuine import cycle. config/auto-pipeline.ts is
 * already the one module every part of the pipeline imports and it depends on nothing
 * but readEnv, so it is the only place all callers can reach without one.
 *
 * A CONSTANT, not a literal typed twice: the route directory and the dispatcher must
 * agree, and a typo would look exactly like a chain that silently stops after hop 0.
 */
export const PIPELINE_STEP_PATH = "/api/internal/statement-pipeline/step";

/**
 * The sweep endpoint, for the same reason PIPELINE_STEP_PATH is a constant: the route
 * directory and every caller must agree, and a typo looks exactly like a sweep that
 * finds nothing.
 *
 * The Worker's cron entry deliberately does NOT import this — it keeps its own literal
 * so the entry bundle stays free of the app's module graph — but a test pins the two
 * together, so they cannot drift silently.
 */
export const PIPELINE_SWEEP_PATH = "/api/internal/statement-pipeline/sweep";

export const CIS_PIPELINE_STEP_PATH =
  "/api/internal/cis-statement-pipeline/step";
export const CIS_PIPELINE_SWEEP_PATH =
  "/api/internal/cis-statement-pipeline/sweep";

/**
 * How many hops one CHAIN may run before it stops and leaves the rest to the cron.
 *
 * ⚠️ THIS IS NOT MAX_PIPELINE_STEPS_PER_BATCH, and the two must never be merged.
 * That one bounds the WORK a batch may ever do, counted in claim rows. This one bounds
 * how deep a single self-invoking chain goes, and resets every time a fresh chain
 * starts. A batch of 25 steps runs as multiple legs, each with MAX+1 hops.
 *
 * WHY 10. Cloudflare's `CF-EW-Via` header tracks self-invocation depth and refuses
 * at invocation 16 (error 1019, "Worker hit loop limit"). Observed on staging: hop 13
 * succeeded and hop 14 was refused, meaning 15 usable invocations per chain.
 *
 * General rule: if N invocations are spent before the first hop, then:
 *   first hop is invocation N + 1
 *   hop at chainDepth d is invocation N + 1 + d
 *   last hop (d = MAX) is invocation N + 1 + MAX
 *
 * The two entry paths spend different counts before the first hop:
 *
 *   upload  1 invocation spent  -> last hop at 2 + MAX = 12 (for MAX = 10)
 *   cron    2 invocations spent -> last hop at 3 + MAX = 13 (for MAX = 10)
 *
 * The cron path is the one every batch over ~14 files actually takes. Keeping the
 * last hop at 3 + 10 = 13 leaves a 2-hop margin: 15 − 13 = 2. Sizing against the
 * upload path alone would look safe and be wrong.
 *
 * It is a plain constant rather than an env var for the reason the ceilings above give:
 * reviewable in a diff, and asserted by a unit test.
 */
export const MAX_CHAIN_DEPTH = 10;

/**
 * Steps one batch may ever claim: every file parsed, then categorise, plus two
 * spare.
 *
 * There is no `chain` step — the chain ROUTE is read-only and exists for the admin
 * UI; what it computes is assessBatchForGrouping, which the pipeline calls in
 * process. The two spare cover a manual admin retry or a lease takeover, each of
 * which appends a claim row.
 *
 * ⚠️ IT IS ALSO THE CEILING A RESUME CONVERGES ON, so it is no longer only a
 * runaway-loop bound. `resumeBatch` takes the hop it re-dispatches from the batch's
 * CLAIM ROW COUNT — the same number `stepsForBatch` counts for the `batch_steps` cap
 * below — so a batch that keeps stalling walks up to this number and then refuses
 * with an ops alert, rather than restarting at hop 0 forever. Raising this raises
 * both the loop bound and how many times a stalled batch may be retried, which is
 * the property to think about before changing it. (This comment used to end "this
 * build has no automatic retry"; bounded DISPATCH retry now exists — a failed parse
 * is still never re-run, which is `nextStep`'s rule and unchanged.)
 *
 * ⚠️ MUST count BOTH families, not just MAX_BANK_STATEMENT_FILES. A batch can now hold
 * bank AND credit-card statements together (page 5, "also/instead") — a batch that used
 * only the bank cap here would let a full 13+13 batch run out of steps partway through,
 * stopping the chain at `hop_ceiling` with the rest unparsed and the batch reading
 * `incomplete` with nothing on screen to explain why. This constant and
 * MAX_CARD_STATEMENT_FILES move together for exactly that reason.
 */
export const MAX_PIPELINE_STEPS_PER_BATCH =
  MAX_BANK_STATEMENT_FILES + MAX_CARD_STATEMENT_FILES + 3;

/** Shared bank/card processing attempts per claim per rolling 24 hours.
 * Preserves the former maximum envelope: three full 29-step batches.
 * Upload grouping and account creation do not reset this allowance.
 * Failed and expired reservations count; rejected duplicate uploads do not.
 * Mirrored by claim_bank_pipeline_step in the budget migration.
 */
export const MAX_PIPELINE_STEPS_PER_LEAD_PER_DAY = 87;

/**
 * Temporary campaign ceiling: roughly 31 full batches per rolling 24 hours.
 * The per-lead and per-batch guards remain in force until a concurrency and
 * provider-spend design replaces this global stop.
 */
export const MAX_PIPELINE_STEPS_PER_DAY = 900;

/**
 * How long a claimed step may be held before another runner may take it over.
 *
 * A crashed runner would otherwise hold a step forever against every later AUTOMATIC
 * attempt at it. It is not what rescues a stalled batch for a human — the admin
 * routes take no lease and are never blocked by one. Ten minutes is well above the
 * ~90-second model call it guards, so a slow-but-alive parse is never stolen.
 */
export const PIPELINE_LEASE_TTL_MS = 840_000;

/** Leave two minutes after the AI deadline to persist a result or review hold. */
export const AI_STEP_DEADLINE_MS = 720_000;

/**
 * How long a batch must go with NOTHING HAPPENING before a resume may act on it.
 *
 * ⚠️ THIS IS NOT A SECOND LEASE TTL, and the difference is the whole reason it is
 * one minute and not ten. `PIPELINE_LEASE_TTL_MS` is how long a RUNNING step may
 * hold its lease — so a live claim is, by itself, proof the chain is in flight, and
 * a resume that sees one does nothing. This constant measures the OTHER gap: the
 * time between one step releasing its lease and the next claiming one, which in a
 * healthy chain is a single server-to-server round trip. Milliseconds.
 *
 * A minute is therefore ~40× the observed healthy cadence (a parse step ran roughly
 * every 90 seconds on the staging batch that stalled) while still recovering a
 * dropped hop in a minute rather than ten. Reusing the lease TTL here would make a
 * customer who is watching their statements being read wait ten minutes for a gap
 * that is detectable in one.
 */
export const PIPELINE_STALL_AFTER_MS = 60_000;

/**
 * How long the sweep keeps trying a batch that is making NO progress at all.
 *
 * ⛔ THIS EXISTS BECAUSE A FAILED DISPATCH WRITES NO CLAIM ROW, which is what made
 * the sweep an infinite loop. `MAX_PIPELINE_STEPS_PER_BATCH` bounds a batch that is
 * advancing, and `listStalledPipelineBatches` excludes a batch that has reached it
 * (#537). Neither helps when `dispatchNextHop` fails: nothing is claimed, so
 * `stepCount` is frozen below the ceiling and the batch stays a candidate on EVERY
 * sweep for the whole 24-hour scan window. At a one-minute cron that is ~1,440
 * identical attempts a day, each of which used to send an ops SMS. That is the
 * loop that produced 8,000+ messages and $500+ in September 2026.
 *
 * THIRTY MINUTES IS A DELIBERATE MIDDLE. It is long enough to ride out a transient
 * fault (a redeploy, a brief 503) with ~29 attempts, and short enough that a
 * systemic one (a wrong PIPELINE_TOKEN, a route returning 404 because a flag is
 * unset in one environment) stops costing anything within the half hour. It is
 * measured from the batch's LAST CLAIM ROW, the same clock `PIPELINE_STALL_AFTER_MS`
 * reads, so a batch that genuinely advances resets it by claiming a step.
 *
 * ⚠️ GIVING UP HERE IS NOT ABANDONING THE CUSTOMER. It ends the AUTOMATIC retry
 * only. The batch stays fully visible to the admin fallback, which takes no lease
 * and reads the claim table directly rather than going through the sweep, and which
 * is the human path every stop in this pipeline already hands over to.
 */
export const PIPELINE_RESUME_GIVE_UP_AFTER_MS = 30 * 60_000;

/**
 * How many stalled batches one sweep may resume.
 *
 * A sweep dispatches AT MOST ONE HOP PER BATCH, so this bounds a run at ten new
 * claim rows however many stalled batches it finds — a hard stop on the pathological
 * case where a systemic fault (a wrong PIPELINE_TOKEN, say) has left every batch of
 * the day stalled and each sweep would otherwise try to restart all of them.
 *
 * Ten is generous against real volume: 28 leads arrived in six weeks before launch,
 * and MAX_PIPELINE_STEPS_PER_LEAD_PER_DAY is 87. It is also small against
 * MAX_PIPELINE_STEPS_PER_DAY (900), so a frequent sweep cannot spend the day's step
 * budget on retries and starve a genuine upload — the ceiling a resume must never
 * compete with, because a customer waiting on a fresh batch outranks one waiting on
 * a retry.
 */
export const MAX_PIPELINE_RESUMES_PER_SWEEP = 10;

export interface PipelineCapCounts {
  /** Claim rows already recorded for this batch, at any outcome. */
  stepsForBatch: number;
  /** Attempts across every bank/card batch belonging to this lead. */
  stepsForLeadToday: number;
  /** Claim rows recorded across all leads in the last 24h. */
  stepsToday: number;
}

export type PipelineCapVerdict =
  | { kind: "within" }
  | {
      kind: "exceeded";
      cap: "batch_steps" | "lead_steps_today" | "steps_today";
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
  if (counts.stepsForLeadToday >= MAX_PIPELINE_STEPS_PER_LEAD_PER_DAY) {
    return { kind: "exceeded", cap: "lead_steps_today" };
  }
  if (counts.stepsToday >= MAX_PIPELINE_STEPS_PER_DAY) {
    return { kind: "exceeded", cap: "steps_today" };
  }
  return { kind: "within" };
}
