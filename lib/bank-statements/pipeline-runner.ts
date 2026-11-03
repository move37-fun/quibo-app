import {
  readCustomerProcessing,
  statusesWithRequestedRetries,
} from "./customer-processing";
import { retirePipelineBatch } from "./pipeline-queue";
import { runBankSourceValidation } from "./source-validation";
/**
 * ONE STEP of the automatic parse-and-categorise pipeline, plus the hop that asks for
 * the next one.
 *
 * This is the loop body of a SELF-INVOKING chain with a third-party model bill behind
 * it, so read the refusals before the happy path. `advancePipeline` is called from
 * inside `ctx.waitUntil` by the internal step route, which has already answered 202 —
 * so there is no request left to fail, and every failure here is a LOGGED stop and
 * nothing more. IT NEVER THROWS AND NEVER REJECTS.
 *
 * ⚠️ Every stop here used to also raise an ops SMS. Those alerts were removed with
 * the rest of the SMS notifications (Sep 2026), so a stall is now visible only in
 * `console.error` — and a Worker's console is gone in minutes, which is exactly why
 * the alerts existed. Nothing watches this chain automatically any more.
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
  isAutoPipelineEnabled,
  isBankCardAiAdmissionEnabled,
  MAX_CHAIN_DEPTH,
  MAX_PIPELINE_STEPS_PER_BATCH,
  PIPELINE_STEP_PATH,
} from "@/config/auto-pipeline";
import { readEnv } from "@/lib/env";
import { runStatementAiStep } from "@/lib/pipeline/ai-step-deadline";
import { cancelUnusedAiAdmission } from "@/lib/pipeline/ai-transmission-guard";
import { getPipelineBaseUrl } from "@/lib/pipeline/base-url";
import { enqueueStatementWork } from "@/lib/pipeline/queue-dispatch";
import { summarizeParsedFiles } from "./parsed-status";
import { getParsedStatementsForBatch } from "./parsed-store";
import { runCategorize, runParseFile } from "./pipeline";
import {
  BATCH_WIDE_FILE_INDEX,
  claimPipelineStep,
  expireStalePipelineClaims,
  finishPipelineStep,
} from "./pipeline-lease";
import { nextStep } from "./pipeline-steps";
import { batchCategorizationAttempted } from "./proposal-status";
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
  /** Captured dev request origin, before the background request context expires. */
  origin?: string;
}): Promise<void> {
  const base = await getPipelineBaseUrl(input.origin);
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
      // LOGGED ONLY, since the SMS alerts went: a step has already succeeded, so
      // the batch is part-way through and the chain has died where nothing else is
      // watching. This is the silent stall the removed alert existed for.
      console.error("[pipeline] next hop refused", {
        batchId: input.batchId,
        hop: input.hop,
        status: response.status,
      });
      return;
    }

    // ⚠️ A 202 IS NOT YET PROOF THE HOP WILL RUN. The route answers before doing any
    // work, so an accepted-but-unscheduled hop — no Cloudflare `ctx`, or a runtime
    // that drops `waitUntil` — is indistinguishable from a healthy one at the status
    // line. That is the single unproven production risk in this design, and a chain
    // that dies this way dies SILENTLY, mid-batch, with a customer waiting. The route
    // therefore echoes `scheduled`, and anything other than a definite `true` is
    // logged: a body that will not parse, or one missing the field, is read as NOT
    // scheduled, because "we could not tell" and "it did not run" cost the same thing
    // here and only one of them is safe to assume. ⚠️ Logged, not alerted, since the
    // SMS removal — so this risk is now unmonitored rather than merely unproven.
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
    }
  } catch (err) {
    console.error("[pipeline] next hop threw", {
      batchId: input.batchId,
      hop: input.hop,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Perform at most ONE pipeline step for `batchId`, then ask for the next.
 *
 * `hop` is the position in the chain, minted by the kickoff at 0 and incremented on
 * every dispatch. It is NOT read from a caller's body by the route — see the route's
 * validation — so it can only ever be this function's own successor.
 */
type PipelineInput = {
  batchId: string;
  hop: number;
  /** Position in this chain. Absent ⇒ 0, for a caller that predates the bound. */
  chainDepth?: number;
};
type QueueOutcome = "done" | "next" | "review" | "retry";
export function advancePipeline(
  input: PipelineInput & { queueMode: true },
): Promise<QueueOutcome>;
export function advancePipeline(
  input: PipelineInput & { queueMode?: false },
): Promise<undefined>;
export async function advancePipeline(
  input: PipelineInput & { queueMode?: boolean },
): Promise<QueueOutcome | undefined> {
  const { batchId, hop } = input;
  const queueMode = input.queueMode === true;
  const outcome = (value: "done" | "next" | "review" | "retry") =>
    queueMode ? value : undefined;
  const origin = queueMode ? undefined : await getPipelineBaseUrl();
  const chainDepth = input.chainDepth ?? 0;

  // Held so the catch below can release a lease this function claimed, and alert
  // against the lead it had resolved. A lease left "claimed" after a throw would
  // block any later automatic attempt at that step for the whole TTL. (Not the admin
  // fallback — that takes no lease; see pipeline-lease.ts's header.)
  let claimId: string | null = null;
  let reservedAdmissionId: string | null = null;
  let leadId: string | null = null;

  try {
    // Read here as well as in the route, for the same reason runParseFile reads
    // AI_PARSE_ENABLED itself: any non-HTTP caller inherits the gate rather than
    // having to remember it. Both reads are of one const, so they cannot disagree.
    if (!(queueMode ? isAutoPipelineEnabled() : AUTO_PIPELINE_ENABLED))
      return outcome("retry");

    if (hop >= MAX_PIPELINE_STEPS_PER_BATCH) {
      // Checked BEFORE any read, so a runaway chain costs nothing per hop. The cap it
      // mirrors is named, but the lead is not yet known — the batch has not been read.
      console.error("[pipeline] hop ceiling reached; stopping", {
        batchId,
        hop,
      });
      return outcome("done");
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
      return outcome("retry");
    }
    if (read.kind === "absent") {
      return outcome("done");
    }
    const batch = read.batch;
    leadId = batch.leadId;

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
      return outcome("retry");
    }

    const statuses = summarizeParsedFiles(
      // Index-aligned, keeping a pathless file as null rather than dropping it —
      // dropping one shifts every later index and pairs an index with a different
      // file's path, which in the parse step means transmitting the WRONG document.
      batch.files.map((f) => f.path ?? null),
      parsedRows,
    );
    // Reused categories cover only unchanged groups. Rebuild grouping for those
    // replacements so a partial cache cannot retire a batch prematurely.
    const processing = await readCustomerProcessing(batchId);
    if (!processing) return outcome("retry");
    const decision = nextStep(
      statusesWithRequestedRetries(statuses, processing.retries),
      {
        attempted: batchCategorizationAttempted(statuses, proposalRows),
      },
    );

    if (decision.kind === "done") {
      await retirePipelineBatch(batchId);
      return outcome("done");
    }
    if (decision.kind === "stop") {
      await retirePipelineBatch(batchId);
      // ⛔ A STOP IS NOW SILENT TO EVERYONE. Reconciliation is zero-tolerance by
      // design, so stopping is a normal outcome rather than an error — but a
      // customer cannot tell it apart from "uploaded thirty seconds ago", and the
      // ops alert that used to fire here went with the SMS notifications (Sep 2026).
      // Nothing wakes a human, so a subbie stopped one step short of paying waits
      // until someone opens /admin. This is the single biggest consequence of that
      // removal; see the PR that made it.
      return outcome("done");
    }

    const step = decision.step;
    if (step.kind === "verify_bank_source") {
      const checked = await runBankSourceValidation({
        batchId,
        index: step.fileIndex,
      });
      if (
        checked.kind === "busy" ||
        checked.kind === "unavailable" ||
        checked.kind === "stale"
      )
        return outcome("retry");
      // Its own durable claim and two-attempt budget cover local computation.
      // Keep the AI hop unchanged; Queue and legacy HTTP share this branch.
      if (queueMode) {
        const queued = await enqueueStatementWork({
          version: 1,
          kind: "bank_card_batch",
          batchId,
          hop,
        });
        return outcome(queued ? "next" : "retry");
      }
      if (chainDepth < MAX_CHAIN_DEPTH)
        await dispatchNextHop({
          batchId,
          hop,
          chainDepth: chainDepth + 1,
          leadId,
          origin,
        });
      return outcome("done");
    }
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
      return outcome(claim.kind === "unavailable" ? "retry" : "done");
    }
    claimId = claim.id;
    if (isBankCardAiAdmissionEnabled()) reservedAdmissionId = claim.id;

    // ⚠️ A PARTIAL RUN IS STILL NOT A CLEAN RUN — NOBODY IS TOLD ANY MORE.
    // `nextStep` selects `categorise` as soon as ANY family is usable, so the batch
    // may still be carrying a family that never reconciled or never chained. An ops
    // alert used to name the excluded families here; the SMS notifications were
    // removed (Sep 2026) and it went with them. The CUSTOMER-facing half survives
    // untouched — `BlockedDocumentsNotice` on both question doors still names every
    // blocked family — so the subbie is told; no operator is. Finding a batch that
    // needs re-uploading now depends on someone opening /admin.
    //
    // `assessBatchForGrouping` is no longer called here either: that alert was its
    // only consumer at this point, and `runCategorize` derives its own verdict.

    // `actor: null, systemActor: true` — this run has no human operator, and
    // `systemActor` is what tells the audit trail that apart from "identity could
    // not be resolved" (a bare `actor: null` on its own). Without it this row
    // would be indistinguishable on /admin/audit from a broken lookup. See
    // AuditEntry.systemActor (lib/admin/audit.ts) for the full reasoning.
    let result:
      | Awaited<ReturnType<typeof runParseFile>>
      | Awaited<ReturnType<typeof runCategorize>>;
    if (step.kind === "parse") {
      const file = batch.files[step.fileIndex];
      if (!file?.id || !leadId) {
        await finishPipelineStep(
          claimId,
          "failed",
          "file_identity_unavailable",
        );
        claimId = null;
        return outcome("retry");
      }
      const execution = await runStatementAiStep({
        documentId: file.id,
        leadId,
        family: file.sourceType ?? "bank",
        sha256: file.sha256 ?? null,
        claimId,
        // The database assessment checks for a parsed payload saved after the
        // most recent AI request; a caller's in-memory report is not that proof.
        hasSavedResult: async () => false,
        work: (signal) =>
          runParseFile({
            batchId,
            ...(isBankCardAiAdmissionEnabled()
              ? { admissionId: claimId ?? undefined }
              : {}),
            index: step.fileIndex,
            force: false,
            actor: null,
            systemActor: true,
            signal,
          }),
      });
      if (execution.kind === "needs_review") {
        await finishPipelineStep(claimId, "held", "uncertain_ai");
        claimId = null;
        return outcome("review");
      }
      result = execution.value;
    } else {
      result = await runCategorize({
        batchId,
        ...(isBankCardAiAdmissionEnabled() ? { admissionId: claimId } : {}),
        force: false,
        actor: null,
        systemActor: true,
      });
    }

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
    let stopReason: string | null = null;
    if (result.kind === "refused") {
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
      return outcome("done");
    }

    // ⚠️ THE CASE GOES QUIET HERE. The categorise insert is the first point at which
    // the whole case may be ready, and a "your statement review is ready" text used
    // to go out from this spot. It went with the SMS notifications (Sep 2026), so
    // nothing now tells a subbie their questions are waiting: they find out by
    // reopening their own link. Re-adding a nudge means picking a channel that is
    // not SMS (a WhatsApp template needs approval — see lib/whatsapp/templates.ts).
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
    if (!queueMode && chainDepth >= MAX_CHAIN_DEPTH) {
      console.log(
        "[pipeline] chain depth reached; leaving the rest to the sweep",
        {
          batchId,
          hop,
          chainDepth,
        },
      );
      return outcome("done");
    }

    if (queueMode) {
      const queued = await enqueueStatementWork({
        version: 1,
        kind: "bank_card_batch",
        batchId,
        hop: hop + 1,
      });
      return outcome(queued ? "next" : "retry");
    }

    await dispatchNextHop({
      batchId,
      hop: hop + 1,
      chainDepth: chainDepth + 1,
      leadId,
      origin,
    });
    return;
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
    return outcome("retry");
  } finally {
    // Validation, signed-URL and audit refusals happen after the atomic claim but
    // before the SDK middleware begins. A prepared reservation must not occupy
    // capacity until its crash expiry on these no-send paths.
    if (reservedAdmissionId) await cancelUnusedAiAdmission(reservedAdmissionId);
  }
}

export async function advanceBankCardQueueStep(input: {
  batchId: string;
  hop: number;
}): Promise<"done" | "next" | "review" | "retry"> {
  return advancePipeline({ ...input, queueMode: true });
}
