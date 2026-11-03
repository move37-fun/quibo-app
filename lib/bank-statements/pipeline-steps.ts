/**
 * What the pipeline should do next for one batch.
 *
 * PURE, so the whole state machine is testable with no network, no clock and no
 * model. It reads the SAME derived predicates the admin routes already use —
 * summarizeParsedFiles and assessBatchForGrouping — rather than adding a sixth
 * opinion about whether a batch is ready. There is no persisted batch status to
 * consult: bank_statement_uploads has no status column, and state is re-derived on
 * every read by design.
 *
 * There is no `chain` step. The chain ROUTE is read-only, writes nothing and takes no
 * audit row; what it computes is assessBatchForGrouping, called here in process.
 *
 * IT STOPS RATHER THAN RETRYING. A pathless file, and a batch with no USABLE family,
 * each end the run and hand over to the admin fallback. Re-sending is a fresh
 * disclosure of a customer's document to a third-party processor, so it is a human
 * decision, not a loop's.
 *
 * ⚠️ A FAILED PARSE NO LONGER STOPS THE WHOLE BATCH (Task 3, 15 Sep 2026). It used to:
 * a single `statuses.some(kind === "failed")` check ended every run regardless of which
 * family failed. That was the bug Task 2's per-family `assessBatchForGrouping` verdict
 * fixed at the source — a family holding a failure is blocked, but a SIBLING family
 * that reconciled and chains is still usable, so this now falls through to the verdict
 * check below rather than stopping early. A batch stops only when the verdict itself
 * reports nothing usable (`incomplete`/`unchained`, both surfaced here as
 * `batch_unchained` — see the check below).
 */

import { assessBatchForGrouping, type FileParseStatus } from "./parsed-status";
import type { PipelineStepName } from "./pipeline-lease";
import type { BatchProposalSummary } from "./proposal-status";

// The literals come from pipeline-lease's PipelineStepName — the type the lease
// insert is keyed on — rather than being re-declared here. A second declaration
// would typecheck on both sides and only fail at the lease insert.
export type PipelineStep =
  | { kind: "verify_bank_source"; fileIndex: number }
  | { kind: Extract<PipelineStepName, "parse">; fileIndex: number }
  | { kind: Extract<PipelineStepName, "categorise"> };

export type PipelineStopReason =
  | "no_files"
  | "file_unusable"
  | "batch_unchained";

export type PipelineDecision =
  | { kind: "run"; step: PipelineStep }
  | { kind: "done" }
  | { kind: "stop"; reason: PipelineStopReason };

export function nextStep(
  statuses: readonly FileParseStatus[],
  proposals: Pick<BatchProposalSummary, "attempted">,
): PipelineDecision {
  if (statuses.length === 0) return { kind: "stop", reason: "no_files" };

  // Outstanding parses come first, IN ORDER, even when a later file has already
  // failed: stopping early would leave a half-parsed batch and an alert that blames
  // the wrong file.
  const unparsed = statuses.findIndex((status) => status.kind === "unparsed");
  if (unparsed !== -1) {
    return { kind: "run", step: { kind: "parse", fileIndex: unparsed } };
  }

  const sourcePending = statuses.findIndex(
    (status) => status.kind === "source_verification_pending",
  );
  if (sourcePending !== -1)
    return {
      kind: "run",
      step: { kind: "verify_bank_source", fileIndex: sourcePending },
    };

  // `no_file` is still terminal on its own, unconditionally: it carries no `source`
  // (see FileParseStatus's own comment), so it can never be a per-family question —
  // a batch with a pathless file cannot complete, whatever any family's chain says.
  if (statuses.some((status) => status.kind === "no_file")) {
    return { kind: "stop", reason: "file_unusable" };
  }

  // A `failed` file is NOT checked here any more — see the header. It is left for
  // `assessBatchForGrouping` to read (it already reads every status), so a failure
  // that leaves at least one sibling family usable falls through to `ready` below.
  const verdict = assessBatchForGrouping(statuses);
  if (verdict.kind !== "ready") {
    // `incomplete` IS reachable here now, unlike before Task 3: a batch whose only
    // family holds a failure (or whose every family does) reaches this branch as
    // `incomplete` rather than being caught by the deleted batch-wide check. It
    // shares `batch_unchained`'s reason code with `unchained` deliberately —
    // `PipelineStopReason` has no separate code for "no family was usable", and the
    // admin fallback's message is the same either way: go look at the batch in
    // /admin. Either way, a non-ready verdict must never fall through to categorise,
    // which would group a batch that does not join up.
    return { kind: "stop", reason: "batch_unchained" };
  }

  if (verdict.chains.length === 0) return { kind: "done" };

  return proposals.attempted
    ? { kind: "done" }
    : { kind: "run", step: { kind: "categorise" } };
}
