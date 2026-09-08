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
 * `runParseFile`/`runCategorise` DIRECTLY and take no lease, so:
 *   - the pre-existing read-then-decide race between two admin tabs is UNCHANGED by
 *     this table (both can still pass `already_reconciled`/`already_categorised` and
 *     both can still transmit — see the KNOWN LIMIT note on `runCategorise`), and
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
  PIPELINE_LEASE_TTL_MS,
  type PipelineCapCounts,
} from "@/config/auto-pipeline";
import { getServiceSupabase } from "@/lib/supabase/server";

/** Postgres unique-violation. Here it means "someone else holds this step". */
const UNIQUE_VIOLATION = "23505";

const TABLE = "bank_statement_pipeline_steps";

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
  hop: number;
}

export type ClaimResult =
  | { kind: "claimed"; id: string }
  | { kind: "already_claimed" }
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

    const { data, error } = await svc
      .from(TABLE)
      .insert({
        batch_id: input.batchId,
        lead_id: input.leadId,
        step: input.step,
        file_index: input.fileIndex,
        hop: input.hop,
        outcome: "claimed",
      })
      .select("id")
      .single();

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
    return { kind: "claimed", id: String(data.id) };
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
  outcome: "succeeded" | "failed",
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

/**
 * Read the counts `isWithinPipelineCaps` needs, or null when any read fails.
 *
 * FAIL-CLOSED: null must stop the pipeline. Treating a failed read as zero would
 * disable every ceiling exactly when the database is unhealthy — the moment a
 * runaway loop is most likely to be happening.
 *
 * `batchesForLeadToday` counts the lead's OTHER batches — `batchId` itself is filtered
 * out, so the ceiling reads as "batches this lead has already put through today" and
 * a batch is never refused part-way through on account of its own claims.
 *
 * It needs a DISTINCT count of batch_id, which PostgREST's
 * `count: "exact", head: true` cannot express (it counts matching rows, not
 * distinct values of a column). Rather than approximate it with a raw row count —
 * which would over-count a single multi-file batch as several "batches" and wrongly
 * trip MAX_PIPELINE_BATCHES_PER_LEAD_PER_DAY after a few steps of ONE upload — this
 * fetches the (small, PII-free) batch_id column for the lead's claims in the last
 * 24h and de-duplicates in memory. The other two counts stay `head: true`, fetching
 * no rows at all.
 */
export async function countPipelineClaims(
  batchId: string,
  leadId: string | null,
): Promise<PipelineCapCounts | null> {
  try {
    const svc = getServiceSupabase();
    if (!svc) return null;

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    const [batchRes, leadRes, todayRes] = await Promise.all([
      svc
        .from(TABLE)
        .select("id", { count: "exact", head: true })
        .eq("batch_id", batchId),
      // `.limit(200)` is a TRIPWIRE, not a real constraint. Every row here comes
      // through `claimPipelineStep`, which `advancePipeline` calls only AFTER the
      // cap check, so rows per lead per 24h are bounded by the caps themselves:
      // MAX_PIPELINE_STEPS_PER_BATCH (15) × MAX_PIPELINE_BATCHES_PER_LEAD_PER_DAY
      // (3) = 45 rows, ~4.5% of PostgREST's default 1000-row page ceiling. A
      // silent truncation there would UNDER-count distinct batches and so RELAX
      // the per-lead ceiling — fail-open, the same class of bug as the null-count
      // check above — and it carries `error: null`, so nothing else here would
      // ever notice. 200 is comfortable headroom (needs the caps raised ~20× or a
      // second writer to bite); the console.error below turns a silent truncation
      // into a visible one if that ever changes.
      leadId
        ? svc
            .from(TABLE)
            .select("batch_id")
            .eq("lead_id", leadId)
            .gte("created_at", since)
            .limit(200)
        : Promise.resolve({
            data: [] as Array<{ batch_id: string }>,
            error: null,
          }),
      svc
        .from(TABLE)
        .select("id", { count: "exact", head: true })
        .gte("created_at", since),
    ]);

    if (batchRes.error || leadRes.error || todayRes.error) {
      // Message only — never a row.
      console.error("[pipeline] count failed", {
        batchId,
        error: (batchRes.error ?? leadRes.error ?? todayRes.error)?.message,
      });
      return null;
    }

    // FAIL-CLOSED, same as the error branch above: `count: "exact"` should never
    // return a null count alongside a falsy error, but IF it does, treating that as
    // zero would zero-fill a spend ceiling — exactly the failure mode this module's
    // header forbids. A defensive `?? 0` here would fail OPEN on the two count-based
    // caps, which is the one direction this module exists to rule out.
    if (batchRes.count === null || todayRes.count === null) {
      console.error("[pipeline] count returned null with no error; stopping", {
        batchId,
      });
      return null;
    }

    // EXCLUDES the batch being advanced right now. Counting it made the ceiling
    // off by one in the direction that strands a customer: batch 3 of a day passed
    // its first hop (2 other batches), its own claim then made 3, and its SECOND hop
    // stopped with cap_exceeded — leaving a half-parsed batch that only an admin
    // click could finish, on a re-upload the cap's own comment calls expected. With
    // the running batch excluded, "3 per lead per day" means three batches that
    // actually complete, and the fourth is refused at its first hop having claimed
    // and transmitted nothing.
    const leadRows = (leadRes.data ?? []) as Array<{ batch_id: string }>;
    if (leadRows.length >= 200) {
      // The tripwire: a silently truncated page under-counts distinct batches and
      // so RELAXES the per-lead ceiling with no error to notice it by. Reaching
      // the limit is a strong signal the caps have been raised well past what
      // this query was sized for — see the comment on `.limit(200)` above.
      console.error(
        "[pipeline] lead claim rows hit the read limit; count may be truncated",
        { batchId, leadId },
      );
    }
    const batchesForLeadToday = leadId
      ? new Set(
          leadRows.map((row) => row.batch_id).filter((id) => id !== batchId),
        ).size
      : 0;

    return {
      stepsForBatch: batchRes.count,
      batchesForLeadToday,
      stepsToday: todayRes.count,
    };
  } catch (err) {
    console.error("[pipeline] count threw", {
      batchId,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}
