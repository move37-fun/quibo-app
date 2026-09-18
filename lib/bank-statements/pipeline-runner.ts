/**
 * ONE STEP of the automatic parse-and-categorise pipeline, plus the hop that asks for
 * the next one.
 *
 * This is the loop body of a SELF-INVOKING chain with a third-party model bill behind
 * it, so read the refusals before the happy path. `advancePipeline` is called from
 * inside `ctx.waitUntil` by the internal step route, which has already answered 202 —
 * so there is no request left to fail, and every failure here is either a logged stop
 * or an ops alert. IT NEVER THROWS AND NEVER REJECTS.
 *
 * THE ORDER IS THE CONTRACT, and each position earns its place:
 *
 *   flag → hop ceiling → batch → CAPS → expire → derived state → step → CLAIM → work
 *   → release → next hop
 *
 * CAPS BEFORE CLAIMS, and a claim before any transmission. A cap check after the
 * claim would record spend it then refused, and a transmission before the claim would
 * let two runners send the same customer document twice.
 *
 * THE HOP COUNTER IS NOT A DUPLICATE OF THE LEASE. The lease (a partial unique index)
 * stops the SAME step running twice; the hop counter stops a MUTATING loop that keeps
 * selecting genuinely new steps, which no unique index can catch. They fail in
 * different directions, so both are here.
 *
 * IT STOPS RATHER THAN RETRYING — `nextStep`'s rule, inherited. A failed parse, an
 * unusable file, an unchained batch, and a step whose result did NOT PERSIST
 * (`report.stored === false`) each end the run and hand over to the admin fallback,
 * because re-sending is a fresh disclosure of a customer's document to a third-party
 * processor and that is a human decision. The last of those is the one that looks like
 * a success — see the two-kinds-of-stop comment below.
 *
 * NO ENTITLEMENT CHECK LIVES HERE OR BELOW. `runParseFile`/`runCategorize` inherit
 * their flag, credential and re-send guards to any caller but deliberately do NOT
 * decide who may run them, so authentication is owned entirely by the internal step
 * route's PIPELINE_TOKEN bearer check. Anything else that ever calls `advancePipeline`
 * must bring its own.
 */

import {
  AUTO_PIPELINE_ENABLED,
  isWithinPipelineCaps,
  MAX_CHAIN_DEPTH,
  MAX_PIPELINE_STEPS_PER_BATCH,
  PIPELINE_STEP_PATH,
} from "@/config/auto-pipeline";
import { readEnv } from "@/lib/env";
import { sendParseReadyText } from "@/lib/leads/parse-ready";
import { notifyOpsPipelineStalled } from "@/lib/ops/notify";
import {
  assessBatchForGrouping,
  type BatchGroupingVerdict,
  type FileParseStatus,
  summarizeParsedFiles,
} from "./parsed-status";
import { getParsedStatementsForBatch } from "./parsed-store";
import { runCategorize, runParseFile } from "./pipeline";
import {
  BATCH_WIDE_FILE_INDEX,
  claimPipelineStep,
  countPipelineClaims,
  expireStalePipelineClaims,
  finishPipelineStep,
} from "./pipeline-lease";
import { nextStep } from "./pipeline-steps";
import { proposalsAttempted } from "./proposal-status";
import { getProposalsForBatch } from "./proposal-store";
import { getBankStatementStore } from "./store";

/**
 * Ask the trampoline for one more step.
 *
 * A NAMED EXPORT rather than a local closure so the chain is one visible edge in the
 * codebase — and AWAITED, though what it awaits is only the 202 the step route answers
 * before doing any work. A bare fire-and-forget fetch inside `waitUntil` can be
 * discarded before it is even dispatched, which would end the chain silently.
 *
 * ⚠️ IT AWAITS THE RESPONSE, NOT THE WORK. That is the whole mechanism: if the
 * step route ever performed its work before responding, every hop would nest inside
 * its predecessor and a twelve-file batch would collapse back into one ~100-second
 * edge budget — the 524 the per-file parse split exists to fix. See the route's
 * ordering test. Reading the small JSON body (for `scheduled`, below) does NOT change
 * this: the route writes it before scheduling anything, so it arrives with the 202 and
 * waits on no work.
 *
 * Unset BASE_URL or PIPELINE_TOKEN ⇒ the chain stops, logged. Never an
 * unauthenticated POST, and never a relative URL guessed at: nothing has been
 * transmitted at this point, so stopping costs an admin click.
 */
export async function dispatchNextHop(input: {
  batchId: string;
  hop: number;
  /**
   * Position in THIS chain — see MAX_CHAIN_DEPTH. Required here rather than optional,
   * because every caller knows the answer: a fresh chain passes 0, and a continuing
   * one passes its own depth plus one. An optional field would let a caller forget and
   * silently restart the count, which is exactly the bug the bound exists to prevent.
   */
  chainDepth: number;
  /**
   * The batch's lead, when the caller has already resolved it — `advancePipeline`
   * always has, so the "unknown" fallback below is now reserved for a caller with
   * none to give. Optional rather than required so a future non-`advancePipeline`
   * caller compiles without inventing one.
   */
  leadId?: string | null;
}): Promise<void> {
  const base = readEnv("BASE_URL")?.replace(/\/+$/, "");
  const token = readEnv("PIPELINE_TOKEN");
  if (!base || !token) {
    console.error("[pipeline] cannot dispatch the next hop; not configured", {
      batchId: input.batchId,
      hop: input.hop,
      hasBaseUrl: Boolean(base),
      hasToken: Boolean(token),
    });
    return;
  }

  try {
    const response = await fetch(`${base}${PIPELINE_STEP_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        batchId: input.batchId,
        hop: input.hop,
        chainDepth: input.chainDepth,
      }),
    });
    if (!response.ok) {
      // ALERTED, not merely logged: a step has already succeeded, so the batch is
      // part-way through and the chain has died where nothing else is watching —
      // exactly the silent stall this alert exists for. `input.leadId` names it
      // when the caller has one (advancePipeline always does); the "unknown"
      // fallback inside notifyOpsPipelineStalled is now for a caller with none.
      console.error("[pipeline] next hop refused", {
        batchId: input.batchId,
        hop: input.hop,
        status: response.status,
      });
      await notifyOpsPipelineStalled({
        batchId: input.batchId,
        leadId: input.leadId ?? null,
        reason: "dispatch_failed",
      });
      return;
    }

    // ⚠️ A 202 IS NOT YET PROOF THE HOP WILL RUN. The route answers before doing any
    // work, so an accepted-but-unscheduled hop — no Cloudflare `ctx`, or a runtime
    // that drops `waitUntil` — is indistinguishable from a healthy one at the status
    // line. That is the single unproven production risk in this design, and a chain
    // that dies this way dies SILENTLY, mid-batch, with a customer waiting. The route
    // therefore echoes `scheduled`, and anything other than a definite `true` is
    // alerted: a body that will not parse, or one missing the field, is read as NOT
    // scheduled, because "we could not tell" and "it did not run" cost the same thing
    // here and only one of them is safe to assume.
    let scheduled = false;
    try {
      const body = (await response.json()) as { scheduled?: unknown };
      scheduled = body?.scheduled === true;
    } catch {
      scheduled = false;
    }
    if (!scheduled) {
      console.error("[pipeline] next hop accepted but not scheduled", {
        batchId: input.batchId,
        hop: input.hop,
      });
      await notifyOpsPipelineStalled({
        batchId: input.batchId,
        leadId: input.leadId ?? null,
        reason: "hop_not_scheduled",
      });
    }
  } catch (err) {
    console.error("[pipeline] next hop threw", {
      batchId: input.batchId,
      hop: input.hop,
      error: err instanceof Error ? err.message : String(err),
    });
    await notifyOpsPipelineStalled({
      batchId: input.batchId,
      leadId: input.leadId ?? null,
      reason: "dispatch_failed",
    });
  }
}

/**
 * The `detail` for a `batch_unchained` STOP alert (review fix B, Task 3, 15 Sep 2026).
 *
 * `nextStep` collapses two different verdicts into the SAME `"batch_unchained"`
 * reason — `incomplete` (a document could not be read, blocking its own family) and
 * `unchained` (every document read fine, but no family's chain joined) — because
 * `PipelineStopReason` has no separate code for either (see nextStep's own comment).
 * Without this, an operator gets a byte-identical SMS for "go read a document again"
 * and "go find a missing month", which the pipeline used to distinguish for free
 * before Task 3 folded per-family failures into one verdict check.
 *
 * `incomplete` here does NOT carry a family list of its own (see
 * `BatchGroupingVerdict`'s own comment on that variant) — this call site is ONLY
 * ever reached after `nextStep`'s `no_file`/`unparsed` guards have already passed
 * (see `nextStep`'s own ordering), so the sole way an `incomplete` verdict reaches
 * HERE is a family holding a `failed` file. That is derived directly from `statuses`
 * — the same array `assessBatchForGrouping` itself partitions by `source` — rather
 * than from the verdict, which does not expose it for this variant.
 */
function stopDetailFor(
  statuses: readonly FileParseStatus[],
  verdict: BatchGroupingVerdict,
): string | undefined {
  if (verdict.kind === "unchained") {
    return `chain: ${verdict.reason}`;
  }
  if (verdict.kind !== "incomplete") return undefined; // Unreachable: nextStep only stops on a non-ready verdict.
  const failedSources = new Set(
    statuses.flatMap((status) =>
      status.kind === "failed" ? [status.source] : [],
    ),
  );
  return failedSources.size > 0
    ? [...failedSources].map((source) => `${source}:unreadable`).join(", ")
    : `${verdict.reconciled}/${verdict.files} files reconciled`;
}

/**
 * Perform at most ONE pipeline step for `batchId`, then ask for the next.
 *
 * `hop` is the position in the chain, minted by the kickoff at 0 and incremented on
 * every dispatch. It is NOT read from a caller's body by the route — see the route's
 * validation — so it can only ever be this function's own successor.
 */
export async function advancePipeline(input: {
  batchId: string;
  hop: number;
  /** Position in this chain. Absent ⇒ 0, for a caller that predates the bound. */
  chainDepth?: number;
}): Promise<void> {
  const { batchId, hop } = input;
  const chainDepth = input.chainDepth ?? 0;

  // Held so the catch below can release a lease this function claimed, and alert
  // against the lead it had resolved. A lease left "claimed" after a throw would
  // block any later automatic attempt at that step for the whole TTL. (Not the admin
  // fallback — that takes no lease; see pipeline-lease.ts's header.)
  let claimId: string | null = null;
  let leadId: string | null = null;

  try {
    // Read here as well as in the route, for the same reason runParseFile reads
    // AI_PARSE_ENABLED itself: any non-HTTP caller inherits the gate rather than
    // having to remember it. Both reads are of one const, so they cannot disagree.
    if (!AUTO_PIPELINE_ENABLED) return;

    if (hop >= MAX_PIPELINE_STEPS_PER_BATCH) {
      // Checked BEFORE any read, so a runaway chain costs nothing per hop. The cap it
      // mirrors is named, but the lead is not yet known — the batch has not been read.
      console.error("[pipeline] hop ceiling reached; stopping", {
        batchId,
        hop,
      });
      await notifyOpsPipelineStalled({
        batchId,
        leadId: null,
        reason: "hop_ceiling",
        cap: "batch_steps",
      });
      return;
    }

    // `readBatch`, NOT `getBatch`: the two outcomes below need different
    // investigations and must not share a reason. This used to be one `if (!batch)`
    // reporting `batch_missing`, and every long staging batch stopped here with its
    // row present and readable the whole time — sending whoever read the alert
    // looking for a deleted row while the real failure stayed invisible.
    // Neither outcome is a state to transmit a customer's document from.
    const read = await getBankStatementStore().readBatch(batchId);
    if (read.kind === "unreadable") {
      // The error travels with the alert because that is the DURABLE record — see
      // `detail` on notifyOpsPipelineStalled. The console line below is gone in
      // minutes, and the failing invocations are precisely the ones a live
      // `wrangler tail` was observed to drop.
      console.error("[pipeline] batch unreadable; stopping", {
        batchId,
        hop,
        error: read.error,
      });
      await notifyOpsPipelineStalled({
        batchId,
        leadId: null,
        reason: "batch_unreadable",
        detail: read.error,
      });
      return;
    }
    if (read.kind === "absent") {
      await notifyOpsPipelineStalled({
        batchId,
        leadId: null,
        reason: "batch_missing",
      });
      return;
    }
    const batch = read.batch;
    leadId = batch.leadId;

    const counts = await countPipelineClaims(batchId, leadId);
    if (!counts) {
      // FAIL-CLOSED. Zero-filling a failed read would disable every ceiling exactly
      // when the database is unhealthy — the moment a loop is most likely.
      //
      // ALERTED, not merely logged: this is a silent stop like `state_unreadable`
      // below, and the same argument applies — with the operator click removed, a
      // customer stuck here has nobody told unless this alert exists. (The reason
      // code was already named in lib/ops/notify.ts's header, for a call that was
      // never made — this is that call.)
      console.error("[pipeline] claim counts unavailable; stopping", {
        batchId,
      });
      await notifyOpsPipelineStalled({
        batchId,
        leadId,
        reason: "counts_unavailable",
      });
      return;
    }
    const verdict = isWithinPipelineCaps(counts);
    if (verdict.kind === "exceeded") {
      // NOTHING IS TRANSMITTED on this path — the ceilings are checked before the
      // claim, so an exceeded cap costs a stopped chain and one SMS naming which one.
      await notifyOpsPipelineStalled({
        batchId,
        leadId,
        reason: "cap_exceeded",
        cap: verdict.cap,
      });
      return;
    }

    // Immediately before the claim, so a crashed runner cannot hold a step past the
    // TTL against a later automatic attempt at it.
    await expireStalePipelineClaims(batchId);

    const parsedRows = await getParsedStatementsForBatch(batchId);
    const proposalRows = await getProposalsForBatch(batchId);
    if (parsedRows === null || proposalRows === null) {
      // null is never the empty array: collapsing a transient read failure into "this
      // batch has nothing yet" would drive a re-parse of files already stored, and a
      // re-transmission with it.
      //
      // ALERTED, not merely logged — the same reasoning as every other stop in this
      // function: with the operator click removed, a customer stalled here has
      // nobody told unless this fires.
      console.error("[pipeline] batch state unreadable; stopping", { batchId });
      await notifyOpsPipelineStalled({
        batchId,
        leadId,
        reason: "state_unreadable",
      });
      return;
    }

    const statuses = summarizeParsedFiles(
      // Index-aligned, keeping a pathless file as null rather than dropping it —
      // dropping one shifts every later index and pairs an index with a different
      // file's path, which in the parse step means transmitting the WRONG document.
      batch.files.map((f) => f.path ?? null),
      parsedRows,
    );
    // `attempted` is the whole of BatchProposalSummary that nextStep asks for, and
    // `proposalsAttempted` (lib/bank-statements/proposal-status.ts) is its one
    // definition — shared with `summarizeProposals` rather than re-typed here, so
    // the two can never disagree about whether a batch was attempted. This still
    // deliberately does NOT call `summarizeProposals` itself, which would need the
    // batch's merchant groups rebuilt to answer a question that does not depend on
    // them.
    const decision = nextStep(statuses, {
      attempted: proposalsAttempted(proposalRows),
    });

    if (decision.kind === "done") return;
    if (decision.kind === "stop") {
      // A normal outcome, not an error — reconciliation is zero-tolerance by design.
      // But a customer cannot tell it apart from "uploaded thirty seconds ago", so
      // without this alert they wait forever one step short of paying.
      //
      // `detail` distinguishes WHY, for the one reason that needs it (review fix B,
      // Task 3, 15 Sep 2026 — see `stopDetailFor`'s own comment). Re-derived from
      // the SAME already-in-memory `statuses` rather than trusted from `nextStep`'s
      // decision, which carries no verdict detail to relay instead — the same
      // constraint the categorise-time partial-block alert above is already under.
      await notifyOpsPipelineStalled({
        batchId,
        leadId,
        reason: decision.reason,
        detail:
          decision.reason === "batch_unchained"
            ? stopDetailFor(statuses, assessBatchForGrouping(statuses))
            : undefined,
      });
      return;
    }

    const step = decision.step;
    const claim = await claimPipelineStep({
      batchId,
      leadId,
      step: step.kind,
      // Categorise covers the whole batch, so it claims the sentinel index the unique
      // index is keyed on rather than a file's.
      fileIndex: step.kind === "parse" ? step.fileIndex : BATCH_WIDE_FILE_INDEX,
      hop,
    });
    if (claim.kind !== "claimed") {
      // SILENT on both. "already_claimed" is the lock working — another AUTOMATIC hop
      // holds this step (a duplicated or replayed dispatch); it is never a racing
      // admin click, because the admin routes take no lease. "unavailable" has already
      // been logged by the lease. Neither is a stall to wake someone for, and neither
      // holds a lease to release.
      return;
    }
    claimId = claim.id;

    // A PARTIAL RUN IS NOT A CLEAN RUN (Task 3, 15 Sep 2026). `nextStep` selects
    // `categorise` as soon as ANY family is usable (Task 2), so the batch may still
    // be carrying a family that never reconciled or never chained. The subbie gets
    // what we could honestly produce, and a human still gets told that some of their
    // documents did not make it, because re-uploading is something we may have to
    // ask them to do.
    //
    // `assessBatchForGrouping` is called again here, deliberately. `nextStep` already
    // ran it internally to reach this decision, but `PipelineDecision` carries no
    // verdict detail — see its own test asserting a bare `{ kind: "run", step: {
    // kind: "categorise" } }` — so the blocked list is re-read from the SAME pure,
    // already-in-memory `statuses` rather than invented a second way. This is NOT a
    // stop: the alert fires ALONGSIDE the categorise step below, never instead of it.
    if (step.kind === "categorise") {
      const groupingVerdict = assessBatchForGrouping(statuses);
      if (
        groupingVerdict.kind === "ready" &&
        groupingVerdict.blocked.length > 0
      ) {
        await notifyOpsPipelineStalled({
          batchId,
          leadId,
          reason: "batch_partially_blocked",
          detail: groupingVerdict.blocked
            .map((family) => `${family.source}:${family.reason}`)
            .join(", "),
        });
      }
    }

    // `actor: null, systemActor: true` — this run has no human operator, and
    // `systemActor` is what tells the audit trail that apart from "identity could
    // not be resolved" (a bare `actor: null` on its own). Without it this row
    // would be indistinguishable on /admin/audit from a broken lookup. See
    // AuditEntry.systemActor (lib/admin/audit.ts) for the full reasoning.
    const result =
      step.kind === "parse"
        ? await runParseFile({
            batchId,
            index: step.fileIndex,
            // NEVER force. nextStep only ever selects an unparsed file, and forcing
            // would re-send a statement that already reconciled — a fresh,
            // irreversible disclosure with nothing to gain.
            force: false,
            actor: null,
            systemActor: true,
          })
        : await runCategorize({
            batchId,
            force: false,
            actor: null,
            systemActor: true,
          });

    // TWO KINDS OF STOP, and the second one is the subtle one.
    //
    // A refusal (`kind: "refused"`) is the obvious one and names its own code.
    //
    // ⚠️ `kind: "ok"` WITH `report.stored === false` IS ALSO A STOP. It means the work
    // RAN — the customer's document, or their transaction narratives, were transmitted
    // — and the row did not persist (`recordParsedStatement`/`recordProposals`
    // returning false: an insert error, no service client, or a throw). Treating that
    // as success and dispatching is the worst bug this module can have: the next hop
    // re-derives its state from `parsed_statements` / `categorize_proposals`, where the
    // row is ABSENT, so `nextStep` selects the SAME file again and it is transmitted
    // again — once per hop, up to MAX_PIPELINE_STEPS_PER_BATCH, each one a fresh
    // irreversible disclosure of one customer's bank statement and a fresh bill, with
    // no human involved. It also violates this function's own rule: IT STOPS RATHER
    // THAN RETRYING, because re-sending is a human decision.
    //
    // So the lease is released `failed` with a `persist_failed` detail and ops is
    // alerted — the admin fallback (which takes no lease) is how it gets picked up.
    const ok = result.kind === "ok";
    let stopReason: string | null = null;
    if (!ok) {
      stopReason = result.code;
    } else if (!result.report.stored) {
      stopReason = "persist_failed";
    }

    // Released on EVERY outcome, before anything else: a lease held after a stop
    // blocks any later automatic attempt at that step until the TTL expires.
    await finishPipelineStep(
      claimId,
      stopReason ? "failed" : "succeeded",
      stopReason,
    );
    claimId = null;

    if (stopReason) {
      await notifyOpsPipelineStalled({ batchId, leadId, reason: stopReason });
      return;
    }

    // The categorise insert is the first point at which the whole case may be
    // ready. The helper re-checks every batch before sending, so a second account
    // still in flight suppresses the text. Best-effort: delivery can never turn a
    // successful pipeline step into a failed one.
    if (step.kind === "categorise" && leadId) {
      try {
        await sendParseReadyText(leadId);
      } catch {
        console.error("[pipeline] parse-ready text threw", { lead: leadId });
      }
    }

    // ON SUCCESS ONLY. A dispatch after a terminal decision or a refusal is the loop
    // this whole module is arranged to prevent. `leadId` is already resolved here,
    // so a `dispatch_failed` alert can name it instead of "unknown".
    //
    // ⚠️ AND ONLY WHILE THERE IS CHAIN LEFT. Cloudflare refuses a self-invocation
    // chain past 16 (error 1019), so a chain that keeps dispatching does not run
    // longer — it dies, and before this guard existed it died as an unreadable batch
    // read that alerted ops. Stopping here leaves the batch with no live claim, which
    // is precisely what the cron sweep looks for, so the next leg starts within a
    // minute. NOT ALERTED: this is the normal end of a leg, not a fault.
    if (chainDepth >= MAX_CHAIN_DEPTH) {
      console.log(
        "[pipeline] chain depth reached; leaving the rest to the sweep",
        {
          batchId,
          hop,
          chainDepth,
        },
      );
      return;
    }

    await dispatchNextHop({
      batchId,
      hop: hop + 1,
      chainDepth: chainDepth + 1,
      leadId,
    });
  } catch (err) {
    // Nothing above is documented to throw, so reaching here is a bug — but it runs
    // inside waitUntil, where a rejection is an unattributable background crash AND
    // (if a claim is held) a step locked for the full TTL.
    console.error("[pipeline] step threw", {
      batchId,
      hop,
      error: err instanceof Error ? err.message : String(err),
    });
    if (claimId) await finishPipelineStep(claimId, "failed", "runner_threw");
    await notifyOpsPipelineStalled({ batchId, leadId, reason: "runner_threw" });
  }
}
