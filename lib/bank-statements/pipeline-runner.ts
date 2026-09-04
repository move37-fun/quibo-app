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
 * unusable file and an unchained batch each end the run and hand over to the admin
 * fallback, because re-sending is a fresh disclosure of a customer's document to a
 * third-party processor and that is a human decision.
 *
 * NO ENTITLEMENT CHECK LIVES HERE OR BELOW. `runParseFile`/`runCategorise` inherit
 * their flag, credential and re-send guards to any caller but deliberately do NOT
 * decide who may run them, so authentication is owned entirely by the internal step
 * route's PIPELINE_TOKEN bearer check. Anything else that ever calls `advancePipeline`
 * must bring its own.
 */

import {
  AUTO_PIPELINE_ENABLED,
  isWithinPipelineCaps,
  MAX_PIPELINE_STEPS_PER_BATCH,
  PIPELINE_STEP_PATH,
} from "@/config/auto-pipeline";
import { readEnv } from "@/lib/env";
import { notifyOpsPipelineStalled } from "@/lib/ops/notify";
import { summariseParsedFiles } from "./parsed-status";
import { getParsedStatementsForBatch } from "./parsed-store";
import { runCategorise, runParseFile } from "./pipeline";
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
 * ⚠️ IT AWAITS RESPONSE HEADERS, NOT THE WORK. That is the whole mechanism: if the
 * step route ever performed its work before responding, every hop would nest inside
 * its predecessor and a twelve-file batch would collapse back into one ~100-second
 * edge budget — the 524 the per-file parse split exists to fix. See the route's
 * ordering test.
 *
 * Unset BASE_URL or PIPELINE_TOKEN ⇒ the chain stops, logged. Never an
 * unauthenticated POST, and never a relative URL guessed at: nothing has been
 * transmitted at this point, so stopping costs an admin click.
 */
export async function dispatchNextHop(input: {
  batchId: string;
  hop: number;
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
      body: JSON.stringify({ batchId: input.batchId, hop: input.hop }),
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
 * Perform at most ONE pipeline step for `batchId`, then ask for the next.
 *
 * `hop` is the position in the chain, minted by the kickoff at 0 and incremented on
 * every dispatch. It is NOT read from a caller's body by the route — see the route's
 * validation — so it can only ever be this function's own successor.
 */
export async function advancePipeline(input: {
  batchId: string;
  hop: number;
}): Promise<void> {
  const { batchId, hop } = input;

  // Held so the catch below can release a lease this function claimed, and alert
  // against the lead it had resolved. A lease left "claimed" after a throw would
  // block the admin fallback for the whole TTL.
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

    const batch = await getBankStatementStore().getBatch(batchId);
    if (!batch) {
      // null means "no such batch" OR "the read failed", and neither is a state to
      // transmit a customer's document from.
      await notifyOpsPipelineStalled({
        batchId,
        leadId: null,
        reason: "batch_missing",
      });
      return;
    }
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
    // TTL — including against the admin fallback that exists to rescue it.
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

    const statuses = summariseParsedFiles(
      // Index-aligned, keeping a pathless file as null rather than dropping it —
      // dropping one shifts every later index and pairs an index with a different
      // file's path, which in the parse step means transmitting the WRONG document.
      batch.files.map((f) => f.path ?? null),
      parsedRows,
    );
    // `attempted` is the whole of BatchProposalSummary that nextStep asks for, and
    // `proposalsAttempted` (lib/bank-statements/proposal-status.ts) is its one
    // definition — shared with `summariseProposals` rather than re-typed here, so
    // the two can never disagree about whether a batch was attempted. This still
    // deliberately does NOT call `summariseProposals` itself, which would need the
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
      await notifyOpsPipelineStalled({
        batchId,
        leadId,
        reason: decision.reason,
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
      // SILENT on both. "already_claimed" is the lock working — a racing admin click
      // or a duplicated hop — and "unavailable" has already been logged by the lease.
      // Neither is a stall to wake someone for, and neither holds a lease to release.
      return;
    }
    claimId = claim.id;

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
        : await runCategorise({
            batchId,
            force: false,
            actor: null,
            systemActor: true,
          });

    const ok = result.kind === "ok";
    // Released on BOTH outcomes, before anything else: a lease held after a refusal
    // blocks the admin fallback until the TTL expires.
    await finishPipelineStep(
      claimId,
      ok ? "succeeded" : "failed",
      ok ? null : result.code,
    );
    claimId = null;

    if (!ok) {
      await notifyOpsPipelineStalled({ batchId, leadId, reason: result.code });
      return;
    }

    // ON SUCCESS ONLY. A dispatch after a terminal decision or a refusal is the loop
    // this whole module is arranged to prevent. `leadId` is already resolved here,
    // so a `dispatch_failed` alert can name it instead of "unknown".
    await dispatchNextHop({ batchId, hop: hop + 1, leadId });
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
