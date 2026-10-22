/**
 * Start the pipeline for a freshly uploaded batch.
 *
 * AWAITED, NOT FIRE-AND-FORGET, and swallowing everything — the idiom
 * submit-by-token already uses for the ops SMS ("Awaited so the Worker isn't torn
 * down mid-request"). A bare fire-and-forget fetch can be discarded before it is even
 * dispatched. This is cheap to await because the step route answers 202 before doing
 * any work.
 *
 * ⚠️ IT MUST NEVER FAIL AN UPLOAD. By the time this runs, the files are in the bucket
 * and the row is inserted. Every missing ingredient — flag off, no token, no
 * BASE_URL — is a silent no-op, so tests and local dev behave exactly like
 * production-with-automation-off. A hop 0 that is DISPATCHED and REFUSED, THROWN, or
 * ACCEPTED-BUT-NEVER-SCHEDULED is different: automation was meant to run and did not,
 * so each of those three alerts ops (fail-soft) rather than only logging — mirroring
 * `dispatchNextHop`'s three reasons exactly, because for hop 0 specifically a dropped
 * dispatch means the batch never starts at all (zero files parsed, not one), which is
 * worse than a later hop dying mid-batch. See the branches below.
 *
 * Deliberately NOT the same function as `dispatchNextHop` (lib/bank-statements/
 * pipeline-runner.ts), even though the request they send is identical apart from
 * `hop`: importing PIPELINE_STEP_PATH from the runner would make store.ts →
 * pipeline-kickoff.ts → pipeline-runner.ts → store.ts a real import cycle, since the
 * runner already imports the store to read a batch. Both read the path from the leaf
 * config module instead.
 */
import {
  AUTO_PIPELINE_ENABLED,
  isDurableStatementQueueEnabled,
  PIPELINE_STEP_PATH,
} from "@/config/auto-pipeline";
import { readEnv } from "@/lib/env";
import { getPipelineBaseUrl } from "@/lib/pipeline/base-url";
import { enqueueStatementWork } from "@/lib/pipeline/queue-dispatch";
import { preparePipelineDispatch } from "./pipeline-queue";

export async function kickOffStatementPipeline(batchId: string): Promise<void> {
  // Off by default in every environment — see AUTO_PIPELINE_ENABLED's own doc.
  if (!AUTO_PIPELINE_ENABLED) return;

  if (isDurableStatementQueueEnabled()) {
    try {
      const dispatch = await preparePipelineDispatch(batchId);
      if (dispatch.kind !== "ready") return;
      if (
        !(await enqueueStatementWork({
          version: 1,
          kind: "bank_card_batch",
          batchId,
          hop: 0,
        }))
      )
        console.error("[pipeline] queue kickoff failed", { batchId });
    } catch (error) {
      console.error("[pipeline] queue kickoff threw", {
        batchId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return;
  }

  const base = await getPipelineBaseUrl();
  const token = readEnv("PIPELINE_TOKEN");
  // Unset ⇒ never an unauthenticated POST and never a relative URL guessed at.
  // Nothing has been transmitted yet, so stopping here costs an admin click.
  if (!base || !token) return;

  try {
    const dispatch = await preparePipelineDispatch(batchId);
    if (dispatch.kind !== "ready") return;
    const response = await fetch(`${base}${PIPELINE_STEP_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ batchId, hop: 0, chainDepth: 0 }),
    });
    if (!response.ok) {
      // ALERTED as well as logged, and never surfaced to the upload response.
      //
      // Hop 0 is the dispatch most likely to fail on enablement day — a wrong
      // PIPELINE_TOKEN (401), or the flag set in one environment and not the other
      // (404) — and it was the ONLY hop that failed silently: every later one already
      // alerts through `dispatchNextHop`. A silent hop 0 means the whole automatic
      // journey never starts for that customer while every screen says their upload
      // succeeded, which is precisely the stall these alerts exist for.
      //
      // No lead id: this function is deliberately given only a batch id (see the
      // header), and `notifyOpsPipelineStalled` renders that as "unknown" rather than
      // omitting the field. Fail-soft like everything else on this path.
      console.error("[pipeline] kickoff dispatch refused", {
        batchId,
        status: response.status,
      });
      return;
    }

    // ⚠️ A 202 IS NOT YET PROOF HOP 0 WILL RUN — same risk `dispatchNextHop` guards
    // against, and read IDENTICALLY: the route answers before scheduling any work, so
    // an accepted-but-unscheduled hop (no Cloudflare `ctx`, or a runtime that drops
    // `waitUntil`) looks exactly like a healthy one at the status line. Anything other
    // than a definite `scheduled: true` — a body that will not parse, one missing the
    // field, or an explicit `false` — is treated as NOT scheduled: "we could not tell"
    // and "it did not run" cost the same thing here, and only one of them is safe to
    // assume. Unlike every later hop, an unscheduled hop 0 means ZERO files parse and
    // the batch never even starts — see this function's header.
    let scheduled = false;
    try {
      const body = (await response.json()) as { scheduled?: unknown };
      scheduled = body?.scheduled === true;
    } catch {
      scheduled = false;
    }
    if (!scheduled) {
      console.error("[pipeline] kickoff accepted but not scheduled", {
        batchId,
      });
    }
  } catch (err) {
    // Logged only since the SMS alerts went: this used to raise a "kickoff_threw"
    // alert, DISTINCT from "kickoff_failed" (the route responded but refused), so an
    // operator can tell a dispatch that never reached the route apart from one that
    // did and said no — the fix is different in each case (network/DNS vs. token or
    // flag configuration).
    console.error("[pipeline] kickoff dispatch threw", {
      batchId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
