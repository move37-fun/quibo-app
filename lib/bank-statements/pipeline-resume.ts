import {
  readCustomerProcessing,
  statusesWithRequestedRetries,
} from "./customer-processing";
import { preparePipelineDispatch, retirePipelineBatch } from "./pipeline-queue";
/**
 * Ask the pipeline for one more hop when a batch has stalled.
 *
 * ---------------------------------------------------------------------------
 * IT RETRIES DISPATCH GAPS, NEVER A FAILED PARSE.
 * ---------------------------------------------------------------------------
 * The pipeline was built with no retry at all, and that rule was RIGHT ABOUT
 * PARSES and over-broad about TRANSPORT. A password-protected PDF fails identically
 * every time, so re-running it spends an opus call at effort `high` to learn
 * nothing — and re-sending is a fresh, irreversible disclosure of a customer's
 * document to a third-party processor. A DROPPED HOP is a different animal: nothing
 * about the batch has changed, no new disclosure is implied by asking for the step
 * that was already selected, and the observed failure (staging, 9 Sep 2026: 14 of 24
 * files parsed, every one reconciled, then silence) leaves a customer waiting
 * forever.
 *
 * This function never decides WHICH step to run. `nextStep` does, server-side,
 * inside `advancePipeline` — and it already refuses to re-run a terminal file. So
 * the no-retry rule is preserved by DELEGATION rather than restated here, which is
 * also why nothing in this module may grow its own opinion about file state.
 *
 * ---------------------------------------------------------------------------
 * THE ORDER IS THE CONTRACT.
 * ---------------------------------------------------------------------------
 *   flag → activity → live claim → batch → quiet period → hop ceiling
 *        → derived state → nextStep → configured → dispatch
 *
 * Every refusal above `dispatch` costs nothing and transmits nothing. The cheap
 * checks come first: the flag reads a constant, the activity read is one query, and
 * a live claim ends it before the batch is even fetched.
 *
 * ---------------------------------------------------------------------------
 * SAFETY IS ENTIRELY MACHINERY THAT ALREADY EXISTS.
 * ---------------------------------------------------------------------------
 *   • the PARTIAL UNIQUE INDEX on live claims makes a double dispatch harmless —
 *     two racing resumes produce one claim and one silent `already_claimed`
 *   • PIPELINE_LEASE_TTL_MS makes a crashed step reclaimable, and
 *     `expireStalePipelineClaims` runs inside `advancePipeline` before its claim
 *   • MAX_PIPELINE_STEPS_PER_BATCH bounds the total, and because the hop is taken
 *     from the CLAIM ROW COUNT it is the same number the `batch_steps` cap counts —
 *     so a resumed chain cannot walk past the ceiling by restarting at hop 0
 *   • every cap and the flag are re-checked by `advancePipeline` regardless of what
 *     this function concluded
 *
 * A RESUME THAT FINDS NOTHING TO DO IS A NO-OP, NOT AN ERROR — and it does not
 * alert. `advancePipeline` already alerted when it stopped; re-alerting on every
 * sweep would turn one stall into an SMS every fifteen minutes and train ops to
 * ignore the channel. The ONE thing this function alerts on is the hop ceiling,
 * which is new information: the batch cannot be finished automatically and needs the
 * admin fallback.
 *
 * NEVER THROWS. Its callers are a route that has already decided its response and,
 * later, a customer-facing status poll.
 *
 * WHERE IT LIVES, and why not in pipeline-runner.ts: `store.ts → pipeline-kickoff.ts`
 * and `pipeline-runner.ts → store.ts` already exist, so the runner cannot be
 * imported by the store. This needs the runner (`dispatchNextHop`) AND the store
 * (`getBatch`), so it must sit downstream of both — a leaf module nothing in
 * lib/bank-statements/ imports back is the only arrangement with no cycle, the same
 * reasoning pipeline-kickoff.ts's header gives for not sharing a function with the
 * runner.
 */

import {
  AUTO_PIPELINE_ENABLED,
  isDurableStatementQueueEnabled,
  MAX_PIPELINE_STEPS_PER_BATCH,
  PIPELINE_STALL_AFTER_MS,
} from "@/config/auto-pipeline";
import { readEnv } from "@/lib/env";
import { assessStatementTransmission } from "@/lib/pipeline/ai-transmission-guard";
import { getPipelineBaseUrl } from "@/lib/pipeline/base-url";
import { enqueueStatementWork } from "@/lib/pipeline/queue-dispatch";
import { summarizeParsedFiles } from "./parsed-status";
import { getParsedStatementsForBatch } from "./parsed-store";
import { readBatchClaimActivity } from "./pipeline-lease";
import { dispatchNextHop } from "./pipeline-runner";
import { nextStep } from "./pipeline-steps";
import { batchCategorizationAttempted } from "./proposal-status";
import { getProposalsForBatch } from "./proposal-store";
import { getBankStatementStore } from "./store";

/** Nothing needed doing. Not a failure — see this module's header. */
export type ResumeIdleReason =
  /** AUTO_PIPELINE_ENABLED is off. */
  | "disabled"
  /**
   * No pipeline destination or PIPELINE_TOKEN, so dispatch would be a silent no-op.
   *
   * ⚠️ NOT THE SAME AS `disabled`. The flag can be on while the transport is not
   * configured, which `kickOffStatementPipeline` degrades to the manual journey
   * (`if (!base || !token) return;`) — so without this branch a resume would
   * return `dispatched` for a hop that never left, the sweep would report
   * `resumed` for nothing, and a watched list would tell a subbie we had picked
   * their batch back up when we had not.
   *
   * This branch was written against production's real state on 10 Sep 2026
   * (`AUTO_PIPELINE_ENABLED` set by #512, `PIPELINE_TOKEN` not yet set).
   * **PRODUCTION IS NOW FULLY CONFIGURED — #516 recorded the secret as set and
   * proven** — so this is no longer the branch production takes. It stays because
   * the state it guards is a *configuration* state, not a moment: local dev, a
   * fresh environment, and a rotated-away secret all reach it, and the failure it
   * prevents is a false claim on a customer's screen.
   */
  | "not_configured"
  /** A step is claimed and inside its lease: the chain is alive. */
  | "in_flight"
  /** Something happened recently enough that a gap cannot be distinguished yet. */
  | "too_soon"
  /** `nextStep` reports done or stop — including every terminal file. */
  | "nothing_to_do"
  | "queued";

/** Something could not be established, or the batch is beyond automatic help. */
export type ResumeBlockedReason =
  | "activity_unreadable"
  /** The row is genuinely not there. Distinct from `batch_unreadable`. */
  | "batch_missing"
  /**
   * The batch read FAILED — the row's existence is unknown, not disproved.
   *
   * Split out from `batch_missing` after five staging batches stopped on a read
   * failure and were reported as missing rows, which is a different investigation
   * entirely.
   */
  | "batch_unreadable"
  | "state_unreadable"
  | "hop_ceiling"
  | "queue_unavailable"
  | "needs_review"
  | "automatic_stop";

export type ResumeOutcome =
  | { kind: "paused"; retryAt: string }
  | { kind: "dispatched"; hop: number }
  | { kind: "idle"; reason: ResumeIdleReason }
  | { kind: "blocked"; reason: ResumeBlockedReason };

export async function resumeBatch(batchId: string): Promise<ResumeOutcome> {
  try {
    // Read here as well as in the route and in `advancePipeline`, for the reason
    // `runParseFile` reads AI_PARSE_ENABLED itself: any caller inherits the gate
    // rather than having to remember it. All three read one const.
    if (!AUTO_PIPELINE_ENABLED) return { kind: "idle", reason: "disabled" };

    const activity = await readBatchClaimActivity(batchId);
    // FAIL-CLOSED: an unreadable activity set would otherwise read as "never
    // started, nothing in flight", which is exactly the state that invites a
    // dispatch. Logged by the lease; not alerted, because a database read failure is
    // not a stall and `advancePipeline` has its own alerts for its own reads.
    if (!activity) return { kind: "blocked", reason: "activity_unreadable" };

    // Before the batch is even read: the cheapest possible "no".
    if (activity.liveClaim) return { kind: "idle", reason: "in_flight" };

    // `readBatch`, not `getBatch`: the sweep counts these outcomes, and a database
    // read failure counted as a missing row points an investigation at deleted data
    // that is sitting there intact. Neither is a state to ask for a hop from.
    const read = await getBankStatementStore().readBatch(batchId);
    if (read.kind === "unreadable") {
      // Not alerted, for the same reason `activity_unreadable` is not: a read
      // failure is not a stall, and `advancePipeline` alerts for its own reads. A
      // sweep that alerted here would page ops every fifteen minutes for one batch.
      return { kind: "blocked", reason: "batch_unreadable" };
    }
    if (read.kind === "absent") {
      return { kind: "blocked", reason: "batch_missing" };
    }
    const batch = read.batch;

    // `lastActivityAt` when the pipeline has ever touched this batch, its upload
    // time when it has not — the kickoff-never-ran case, which has no activity to
    // measure from and is the case a watching customer needs most.
    const since = activity.lastActivityAt ?? batch.uploadedAt;
    if (Date.now() - new Date(since).getTime() < PIPELINE_STALL_AFTER_MS) {
      return { kind: "idle", reason: "too_soon" };
    }

    // Checked HERE rather than left to `advancePipeline`, which would also refuse —
    // but only after a dispatch, and a sweep finding a shelf of exhausted batches
    // would burn one invocation each per run. It is also the one refusal worth an
    // alert: the batch cannot be finished automatically any more.
    if (activity.rowCount >= MAX_PIPELINE_STEPS_PER_BATCH) {
      console.error("[pipeline] resume refused at the hop ceiling", {
        batchId,
        rowCount: activity.rowCount,
      });
      return { kind: "blocked", reason: "hop_ceiling" };
    }

    const parsedRows = await getParsedStatementsForBatch(batchId);
    const proposalRows = await getProposalsForBatch(batchId);
    // null is never the empty array: collapsing a transient read failure into "this
    // batch has nothing yet" would drive a re-parse of files already stored, and a
    // re-transmission with it.
    if (parsedRows === null || proposalRows === null) {
      console.error("[pipeline] resume could not read batch state", {
        batchId,
      });
      return { kind: "blocked", reason: "state_unreadable" };
    }

    const statuses = summarizeParsedFiles(
      // Index-aligned, keeping a pathless file as null rather than dropping it —
      // dropping one shifts every later index, which in the parse step means
      // transmitting the WRONG document. The same call `advancePipeline` makes.
      batch.files.map((f) => f.path ?? null),
      parsedRows,
    );
    const processing = await readCustomerProcessing(batchId);
    if (!processing) return { kind: "blocked", reason: "state_unreadable" };
    const decision = nextStep(
      statusesWithRequestedRetries(statuses, processing.retries),
      {
        attempted: batchCategorizationAttempted(statuses, proposalRows),
      },
    );
    // `done` and every `stop` reason alike: there is nothing a hop would do. The
    // stop reasons were already alerted by the run that hit them.
    if (decision.kind !== "run") {
      await retirePipelineBatch(batchId);
      return { kind: "idle", reason: "nothing_to_do" };
    }

    // THE HOP IS THE CLAIM ROW COUNT, which is the same number the `batch_steps` cap
    // counts — so resuming can never extend a batch past
    // MAX_PIPELINE_STEPS_PER_BATCH, and a resumed chain that keeps stalling
    // converges on the ceiling instead of looping forever. Restarting at 0 would
    // disarm the counter entirely.
    const hop = activity.rowCount;

    // ⚠️ CHECKED HERE BECAUSE `dispatchNextHop` RETURNS VOID. With BASE_URL or
    // PIPELINE_TOKEN unset it logs "not configured" and returns — the right
    // behaviour (never an unauthenticated POST, never a guessed relative URL) but
    // indistinguishable from a successful dispatch to this caller. Reporting
    // `dispatched` there would make a sweep count resumes that never left and a
    // watched list tell a subbie we had picked their batch back up when we had not.
    // Reading the same two vars is duplication; claiming a dispatch that did not
    // happen is a lie on a customer's screen.
    //
    // ⚠️ DO NOT DELETE THIS AS DEAD DEFENSIVENESS. It was written when production
    // had the flag and not the secret, and #516 has since set and proven that
    // secret — but the state it guards is a CONFIGURATION state rather than a
    // moment in time: local dev, a fresh environment and a rotated-away secret all
    // reach it, and dispatchNextHop's silence is identical in every one.
    // Awaited, and it alerts ops itself on a refused, unscheduled or thrown
    // dispatch — the three reasons that already exist. Nothing is added to that
    // vocabulary here.
    //
    // 0 — a resume is a FRESH chain. Its invocation budget is new, so continuing the
    // previous leg's count would stop it early for no reason.
    const queued = await preparePipelineDispatch(batchId);
    if (queued.kind === "paused") return queued;
    if (queued.kind === "waiting") return { kind: "idle", reason: "queued" };
    if (queued.kind === "blocked")
      return { kind: "blocked", reason: "automatic_stop" };
    if (queued.kind === "unavailable")
      return { kind: "blocked", reason: "queue_unavailable" };

    if (isDurableStatementQueueEnabled()) {
      if (decision.step.kind === "parse") {
        const file = batch.files[decision.step.fileIndex];
        if (!file?.id || !batch.leadId)
          return { kind: "blocked", reason: "state_unreadable" };
        const assessment = await assessStatementTransmission({
          documentId: file.id,
          leadId: batch.leadId,
          family: file.sourceType ?? "bank",
          sha256: file.sha256 ?? null,
          hasSavedResult: false,
        });
        if (assessment === "needs_review")
          return { kind: "blocked", reason: "needs_review" };
        if (assessment === "already_done")
          return { kind: "idle", reason: "nothing_to_do" };
      }
      const enqueued = await enqueueStatementWork({
        version: 1,
        kind: "bank_card_batch",
        batchId,
        hop,
      });
      return enqueued
        ? { kind: "dispatched", hop }
        : { kind: "blocked", reason: "queue_unavailable" };
    }

    const origin = await getPipelineBaseUrl();
    if (!origin || !readEnv("PIPELINE_TOKEN")) {
      return { kind: "idle", reason: "not_configured" };
    }

    await dispatchNextHop({
      batchId,
      hop,
      chainDepth: 0,
      leadId: batch.leadId,
      origin,
    });
    return { kind: "dispatched", hop };
  } catch (err) {
    // Nothing above is documented to throw, so reaching here is a bug — but a
    // rejection would surface as an unhandled rejection in a route that has already
    // answered, or in a customer's status poll.
    console.error("[pipeline] resume threw", {
      batchId,
      error: err instanceof Error ? err.message : String(err),
    });
    return { kind: "blocked", reason: "batch_missing" };
  }
}
