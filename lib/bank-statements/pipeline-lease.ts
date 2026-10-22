import { queuedRecoveryCandidates } from "./pipeline-queue";
/**
 * The lease that serialises automatic pipeline steps.
 *
 * `claimPipelineStep` INSERTS BEFORE THE WORK RUNS. The partial unique index in
 * migration 20260903120001 means at most one live claim exists per (batch, step,
 * file), so a conflicting insert is not an error to report but the lock working: the
 * caller stops.
 *
 * ⚠️ WHAT IT SERIALISES: AUTOMATIC RUNS AGAINST EACH OTHER, AND NOTHING ELSE. This
 * used to claim that "because the admin routes go through the same claim, a racing
 * human click and a running pipeline are mutually exclusive". They do not, and they
 * are not. `claimPipelineStep` has exactly ONE non-test caller — `advancePipeline`
 * (lib/bank-statements/pipeline-runner.ts) — so what the index rules out is two hops
 * of the self-invoking trampoline transmitting the same file. The admin routes call
 * `runParseFile`/`runCategorize` DIRECTLY and take no lease, so:
 *   - the pre-existing read-then-decide race between two admin tabs is UNCHANGED by
 *     this table (both can still pass `already_reconciled`/`already_categorised` and
 *     both can still transmit — see the KNOWN LIMIT note on `runCategorize`), and
 *   - an admin clicking parse DURING an automatic run is NOT excluded.
 * That is deliberate, not an oversight: the admin click is the human fallback this
 * whole design leans on, and making it claim a lease would change it. The design doc's
 * §5 asserted the stronger property; §13 records why the build's narrower one is the
 * right choice.
 *
 * FAIL-CLOSED throughout this module. `claimPipelineStep` returns "already_claimed"
 * ONLY on a Postgres unique-violation (23505); every other failure is "unavailable",
 * which stops the pipeline. `countPipelineClaims` returns null on ANY read failure and
 * never zero-fills a count — counting a failed read as zero would disable every
 * ceiling exactly when the database is unhealthy. None of these functions throw:
 * they run inside a self-invoking trampoline with no request to fail cleanly, and a
 * thrown error there would surface as an unhandled rejection rather than a value the
 * caller can act on. Mirrors lib/bank-statements/parsed-store.ts's error handling.
 */

import {
  isBankCardAiAdmissionEnabled,
  MAX_PIPELINE_STEPS_PER_BATCH,
  PIPELINE_LEASE_TTL_MS,
  PIPELINE_RESUME_GIVE_UP_AFTER_MS,
  PIPELINE_STALL_AFTER_MS,
  type PipelineCapCounts,
} from "@/config/auto-pipeline";
import { listParseDocumentsForBatch } from "@/lib/documents/parse-store";
import { alertStaffForAiHold } from "@/lib/pipeline/ai-admission-alert";
import { getServiceSupabase } from "@/lib/supabase/server";

/** Postgres unique-violation. Here it means "someone else holds this step". */
const UNIQUE_VIOLATION = "23505";

const TABLE = "document_pipeline_steps";

/**
 * `file_index` for a step that covers the whole batch (categorise).
 *
 * -1 rather than NULL because Postgres treats NULLs as distinct in a unique index,
 * so NULL would let every batch-wide claim succeed — the lock silently absent for
 * exactly the step that is batch-wide.
 */
export const BATCH_WIDE_FILE_INDEX = -1;

/** The two automatic pipeline steps. The next task's step-name type imports this
 * rather than re-declaring the literals, so there is exactly one vocabulary. */
export type PipelineStepName = "parse" | "categorise";

export interface ClaimInput {
  batchId: string;
  leadId: string | null;
  step: PipelineStepName;
  fileIndex: number;
  /** Stable file identity when this is a parse step. */
  documentId?: string;
  hop: number;
}

export type ClaimResult =
  | { kind: "claimed"; id: string }
  | { kind: "already_claimed" }
  | { kind: "paused"; retryAt: string }
  | { kind: "waiting_capacity"; retryAt: string }
  | { kind: "budget_hold" }
  | { kind: "provider_hold"; retryAt: string }
  | { kind: "blocked" }
  | { kind: "unavailable" };

/**
 * Attempt to claim one pipeline step. Inserts a 'claimed' row; the partial unique
 * index on (batch_id, step, file_index) where outcome = 'claimed' is the actual
 * lock — a conflicting insert means someone else already holds this step, not that
 * something went wrong.
 *
 * Never throws: this runs inside a trampoline with no request to fail cleanly, so
 * an unexpected error must come back as a plain `unavailable` rather than reject.
 */
export async function claimPipelineStep(
  input: ClaimInput,
): Promise<ClaimResult> {
  try {
    const svc = getServiceSupabase();
    if (!svc) return { kind: "unavailable" };

    const files =
      input.step === "parse"
        ? await listParseDocumentsForBatch(input.batchId, svc)
        : [];
    const file = files.find(
      (candidate) => candidate.fileIndex === input.fileIndex,
    );
    if (
      input.step === "parse" &&
      (!file || (input.documentId && file.id !== input.documentId))
    ) {
      return { kind: "unavailable" };
    }

    const controlled = isBankCardAiAdmissionEnabled();
    const { data, error } = await svc.rpc(
      controlled
        ? "claim_budgeted_bank_pipeline_step"
        : "claim_canonical_bank_pipeline_step",
      {
        p_batch_id: input.batchId,
        p_step: input.step,
        p_document_id: input.step === "parse" ? file?.id : null,
        p_file_index: input.fileIndex,
        p_hop: input.hop,
        ...(controlled ? { p_admission_id: crypto.randomUUID() } : {}),
      },
    );

    if (error) {
      if (error.code === UNIQUE_VIOLATION) return { kind: "already_claimed" };
      // Message only — never the row, matching the sibling stores' logging contract.
      console.error("[pipeline] claim failed", {
        batchId: input.batchId,
        step: input.step,
        error: error.message,
      });
      return { kind: "unavailable" };
    }
    if (data?.kind === "claimed")
      return { kind: "claimed", id: String(data.id) };
    if (data?.kind === "paused")
      return { kind: "paused", retryAt: data.retryAt };
    if (data?.kind === "waiting_capacity")
      return { kind: "waiting_capacity", retryAt: data.retryAt };
    if (data?.kind === "budget_hold") {
      await alertStaffForAiHold("budget_hold");
      return { kind: "budget_hold" };
    }
    if (data?.kind === "provider_hold") {
      await alertStaffForAiHold("provider_hold");
      return { kind: "provider_hold", retryAt: data.retryAt };
    }
    if (data?.kind === "blocked") return { kind: "blocked" };
    if (data?.kind === "already_claimed") return { kind: "already_claimed" };
    return { kind: "unavailable" };
  } catch (err) {
    console.error("[pipeline] claim threw", {
      batchId: input.batchId,
      error: err instanceof Error ? err.message : String(err),
    });
    return { kind: "unavailable" };
  }
}

/**
 * Release a claimed step so a retry (or the next hop) can act on the result.
 *
 * Never throws: this typically runs inside `waitUntil` with no request left to
 * fail. A lease left "claimed" after a failed release blocks any further AUTOMATIC
 * attempt at that step until PIPELINE_LEASE_TTL_MS passes, so a write failure here is
 * logged loudly rather than swallowed quietly. (It does not block the admin fallback,
 * which takes no lease — see this module's header.)
 */
export async function finishPipelineStep(
  id: string,
  outcome: "succeeded" | "failed" | "held",
  detail: string | null,
): Promise<boolean> {
  try {
    const svc = getServiceSupabase();
    if (!svc) {
      console.error("[pipeline] Supabase not configured; lease not released", {
        id,
      });
      return false;
    }

    const { error } = await svc
      .from(TABLE)
      .update({ outcome, detail, finished_at: new Date().toISOString() })
      .eq("id", id);

    if (error) {
      console.error("[pipeline] release failed", { id, error: error.message });
      return false;
    }
    return true;
  } catch (err) {
    console.error("[pipeline] release threw", {
      id,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

/**
 * Expire any claim for this batch held past PIPELINE_LEASE_TTL_MS.
 *
 * Call this immediately before a claim attempt, so a crashed runner cannot hold a
 * step forever against a LATER AUTOMATIC ATTEMPT at it — a re-dispatched hop, or a
 * future automatic run over the same batch. It is not what rescues a stalled batch
 * for a human: the admin fallback takes no lease and was never blocked by one.
 * The retried insert is still protected by the unique index, so at most one racer
 * ever wins the freed slot.
 *
 * Never throws, and never returns a value to inspect: a failure here just means the
 * next claim attempt races against a claim that will look "still held" — logged, not
 * escalated, because the TTL comes round again and the (lease-free) admin fallback is
 * available throughout.
 */
export async function expireStalePipelineClaims(
  batchId: string,
): Promise<void> {
  try {
    const svc = getServiceSupabase();
    if (!svc) return;

    const cutoff = new Date(Date.now() - PIPELINE_LEASE_TTL_MS).toISOString();
    const { error } = await svc
      .from(TABLE)
      .update({
        outcome: "expired",
        detail: "lease expired",
        finished_at: new Date().toISOString(),
      })
      .eq("batch_id", batchId)
      .in("step", ["bank_parse", "bank_categorise"])
      .eq("outcome", "claimed")
      .lt("created_at", cutoff);

    if (error) {
      console.error("[pipeline] expiry failed", {
        batchId,
        error: error.message,
      });
    }
  } catch (err) {
    console.error("[pipeline] expiry threw", {
      batchId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Read-only processing counts. Atomic admission is enforced by the claim RPC. */
export async function countPipelineClaims(
  batchId: string,
  leadId: string | null,
): Promise<PipelineCapCounts | null> {
  const svc = getServiceSupabase();
  if (!svc) return null;
  try {
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const [batch, lead, global] = await Promise.all([
      svc
        .from(TABLE)
        .select("id", { count: "exact", head: true })
        .in("step", ["bank_parse", "bank_categorise"])
        .eq("batch_id", batchId),
      leadId
        ? svc
            .from(TABLE)
            .select("id", { count: "exact", head: true })
            .in("step", ["bank_parse", "bank_categorise"])
            .eq("lead_id", leadId)
            .gte("created_at", since)
        : Promise.resolve({ count: 0, error: null }),
      svc
        .from(TABLE)
        .select("id", { count: "exact", head: true })
        .in("step", ["bank_parse", "bank_categorise"])
        .gte("created_at", since),
    ]);
    if (
      batch.error ||
      lead.error ||
      global.error ||
      typeof batch.count !== "number" ||
      typeof lead.count !== "number" ||
      typeof global.count !== "number"
    )
      return null;
    return {
      stepsForBatch: batch.count,
      stepsForLeadToday: lead.count,
      stepsToday: global.count,
    };
  } catch {
    return null;
  }
}

/**
 * The three facts a resume needs about one batch, from ONE read.
 *
 * `rowCount` is the hop position. It counts claim rows at any outcome, which is the
 * SAME count `countPipelineClaims` reports as `stepsForBatch` for the `batch_steps`
 * ceiling — so a resumed hop and the cap that bounds it are measured off one number
 * and cannot disagree about how far a batch has got.
 */
export interface BatchClaimActivity {
  /** Claim rows for this batch at ANY outcome — the hop position to resume from. */
  rowCount: number;
  /**
   * A row still `claimed` and created inside PIPELINE_LEASE_TTL_MS.
   *
   * THIS IS THE "IN FLIGHT" SIGNAL, and it is why the stall threshold can be a
   * minute: a step legitimately holding its lease is visible here, so the threshold
   * never has to allow for one.
   *
   * A claim held PAST the TTL is deliberately NOT live — that is a crashed runner,
   * and `expireStalePipelineClaims` frees it on the next claim attempt, so a resume
   * must be allowed to make that attempt.
   */
  liveClaim: boolean;
  /** ISO timestamp of the most recent thing that happened, or null when nothing has. */
  lastActivityAt: string | null;
}

/**
 * Read one batch's claim activity, or null when it cannot be established.
 *
 * FAIL-CLOSED, like every other read in this module: null must stop the caller. An
 * empty `BatchClaimActivity` would read as "never started, nothing in flight" —
 * exactly the state that invites a dispatch — so a failed read may never be
 * collapsed into one.
 *
 * Never throws: callers run inside `ctx.waitUntil` or a route that has already
 * decided its response.
 */
export async function readBatchClaimActivity(
  batchId: string,
): Promise<BatchClaimActivity | null> {
  try {
    const svc = getServiceSupabase();
    if (!svc) return null;

    // Bounded by MAX_PIPELINE_STEPS_PER_BATCH (27) in practice: every row here is
    // written by `claimPipelineStep`, which `advancePipeline` calls only after the
    // `batch_steps` cap check. No limit is set because there is nothing to truncate.
    const { data, error } = await svc
      .from(TABLE)
      .select("created_at, finished_at, outcome")
      .in("step", ["bank_parse", "bank_categorise"])
      .eq("batch_id", batchId);

    if (error) {
      // Message only — never the row, matching this module's logging contract.
      console.error("[pipeline] claim activity read failed", {
        batchId,
        error: error.message,
      });
      return null;
    }

    const rows = (data ?? []) as Array<{
      created_at: string;
      finished_at: string | null;
      outcome: string;
    }>;

    const liveAfter = Date.now() - PIPELINE_LEASE_TTL_MS;
    let liveClaim = false;
    let lastActivityAt: string | null = null;

    for (const row of rows) {
      if (
        row.outcome === "claimed" &&
        new Date(row.created_at).getTime() > liveAfter
      ) {
        liveClaim = true;
      }
      // `finished_at` when the step has ended, `created_at` while it has not: the
      // question is "when did anything last happen", and a released step's release
      // is later than its claim. ISO-8601 UTC from timestamptz, so a lexicographic
      // comparison is chronological — the property `summarizeProposals` also relies
      // on.
      const at = row.finished_at ?? row.created_at;
      if (!lastActivityAt || at > lastActivityAt) lastActivityAt = at;
    }

    return { rowCount: rows.length, liveClaim, lastActivityAt };
  } catch (err) {
    console.error("[pipeline] claim activity read threw", {
      batchId,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/**
 * Batches that look stalled: nothing in flight, and quiet for longer than
 * PIPELINE_STALL_AFTER_MS. Most recently stalled first.
 *
 * Explicitly queued uploads supplement legacy claim-based candidates. This includes
 * paused and never-started uploads without enrolling unrelated historical files.
 * Budget pauses persist until capacity returns; dispatch failures still give up.
 *
 * WHETHER THERE IS ACTUALLY WORK OUTSTANDING IS NOT DECIDED HERE. This is a cheap
 * pre-filter over one table; `resumeBatch` re-derives the real answer from
 * `nextStep`, and a candidate with nothing to do is a no-op there. Deciding it here
 * would mean reading every candidate's parse rows inside a lease query.
 *
 * ORDERED MOST-RECENTLY-STALLED FIRST because the caller caps how many it resumes
 * (MAX_PIPELINE_RESUMES_PER_SWEEP): under a cap, the customer likeliest to still be
 * waiting should be served first.
 *
 * ⛔ A BATCH AT THE HOP CEILING IS EXCLUDED FROM THE CANDIDATE SET ENTIRELY. The sweep
 * exists to restart batches a fresh chain can actually finish; one that has already
 * claimed MAX_PIPELINE_STEPS_PER_BATCH steps cannot be advanced by another hop —
 * `resumeBatch` would only refuse it again and fire `notifyOpsPipelineStalled`, a
 * billed SMS with no throttling. At the old 15-minute schedule that was 96 alerts a
 * day for one exhausted batch; at this file's one-minute cron it would be 1,440 — a
 * cost that repeats forever with no chance of ever succeeding, not a genuine signal.
 * Filtering it out here, at the SOURCE of candidacy, is a fix at cause rather than a
 * throttle bolted onto the alert: the batch stays visible to the admin fallback, which
 * takes no lease and reads the claim table directly rather than going through this
 * function.
 *
 * FAIL-CLOSED and never throws, like everything else in this module.
 */
export async function listStalledPipelineBatches(): Promise<string[] | null> {
  try {
    const svc = getServiceSupabase();
    if (!svc) return null;

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    // A 24-HOUR WINDOW, matching `countPipelineClaims`'s own. Older than that, the
    // admin fallback owns the batch: a sweep reaching back indefinitely would keep
    // poking week-old batches until each burned its way to the hop ceiling.
    //
    // The legacy scan remains during rollout so older batches without a queue row
    // still recover. Controlled batches beyond this read envelope are recovered
    // from the durable queue. Log a full page because it may hide legacy work.
    const { data, error } = await svc
      .from(TABLE)
      .select("batch_id, created_at, finished_at, outcome")
      .in("step", ["bank_parse", "bank_categorise"])
      .gte("created_at", since)
      .limit(1000);

    if (error) {
      console.error("[pipeline] stalled batch scan failed", {
        error: error.message,
      });
      return null;
    }

    const rows = (data ?? []) as Array<{
      batch_id: string;
      created_at: string;
      finished_at: string | null;
      outcome: string;
    }>;
    if (rows.length >= 1000) {
      console.error(
        "[pipeline] stalled batch scan hit the read limit; some batches may be hidden",
        { rows: rows.length },
      );
    }

    const liveAfter = Date.now() - PIPELINE_LEASE_TTL_MS;
    const quietBefore = Date.now() - PIPELINE_STALL_AFTER_MS;
    // The other end of the same window. Past this, the batch has had half an hour
    // of one-a-minute attempts without claiming a single step, so the automatic
    // path has demonstrably failed and the admin fallback owns it.
    const giveUpBefore = Date.now() - PIPELINE_RESUME_GIVE_UP_AFTER_MS;

    const perBatch = new Map<
      string,
      { live: boolean; lastAt: string; stepCount: number }
    >();
    for (const row of rows) {
      const at = row.finished_at ?? row.created_at;
      const live =
        row.outcome === "claimed" &&
        new Date(row.created_at).getTime() > liveAfter;
      const seen = perBatch.get(row.batch_id);
      if (!seen) {
        perBatch.set(row.batch_id, { live, lastAt: at, stepCount: 1 });
        continue;
      }
      // A live claim anywhere in the batch wins: the chain is alive.
      if (live) seen.live = true;
      if (at > seen.lastAt) seen.lastAt = at;
      seen.stepCount += 1;
    }

    const legacy = [...perBatch.entries()]
      .filter(
        ([, s]) =>
          !s.live &&
          new Date(s.lastAt).getTime() <= quietBefore &&
          // A batch at the ceiling cannot be finished by another hop — see the
          // header comment. Excluding it here, rather than letting `resumeBatch`
          // refuse it every sweep, is what stops the unthrottled alert.
          s.stepCount < MAX_PIPELINE_STEPS_PER_BATCH &&
          // ⛔ AND IT MUST STILL BE WITHIN THE GIVE-UP WINDOW. A batch whose
          // dispatch keeps failing claims nothing, so the ceiling test above can
          // never retire it: `stepCount` is frozen. Without this the sweep retries
          // it every minute for 24 hours. See PIPELINE_RESUME_GIVE_UP_AFTER_MS.
          new Date(s.lastAt).getTime() > giveUpBefore,
      )
      .sort((a, b) => b[1].lastAt.localeCompare(a[1].lastAt))
      .map(([batchId]) => batchId);
    return await queuedRecoveryCandidates(legacy);
  } catch (err) {
    console.error("[pipeline] stalled batch scan threw", {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}
