/**
 * What the pipeline should do next for one batch.
 *
 * PURE, so the whole state machine is testable with no network, no clock and no
 * model. It reads the SAME derived predicates the admin routes already use —
 * summariseParsedFiles and assessBatchForGrouping — rather than adding a sixth
 * opinion about whether a batch is ready. There is no persisted batch status to
 * consult: bank_statement_uploads has no status column, and state is re-derived on
 * every read by design.
 *
 * There is no `chain` step. The chain ROUTE is read-only, writes nothing and takes no
 * audit row; what it computes is assessBatchForGrouping, called here in process.
 *
 * IT STOPS RATHER THAN RETRYING. A failed parse, a pathless file and an unchained
 * batch each end the run and hand over to the admin fallback. Re-sending is a fresh
 * disclosure of a customer's document to a third-party processor, so it is a human
 * decision, not a loop's.
 */

import { assessBatchForGrouping, type FileParseStatus } from "./parsed-status";
import type { PipelineStepName } from "./pipeline-lease";
import type { BatchProposalSummary } from "./proposal-status";

// The literals come from pipeline-lease's PipelineStepName — the type the lease
// insert is keyed on — rather than being re-declared here. A second declaration
// would typecheck on both sides and only fail at the lease insert.
export type PipelineStep =
  | { kind: Extract<PipelineStepName, "parse">; fileIndex: number }
  | { kind: Extract<PipelineStepName, "categorise"> };

export type PipelineStopReason =
  | "no_files"
  | "file_unusable"
  | "parse_failed"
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

  // Nothing outstanding, so any non-reconciled file is terminal for this run.
  if (statuses.some((status) => status.kind === "no_file")) {
    return { kind: "stop", reason: "file_unusable" };
  }
  if (statuses.some((status) => status.kind === "failed")) {
    return { kind: "stop", reason: "parse_failed" };
  }

  const verdict = assessBatchForGrouping(statuses);
  if (verdict.kind !== "ready") {
    // `incomplete` is unreachable here — every file reconciled — but a non-ready
    // verdict must never fall through to categorise, which would group a batch that
    // does not join up.
    return { kind: "stop", reason: "batch_unchained" };
  }

  return proposals.attempted
    ? { kind: "done" }
    : { kind: "run", step: { kind: "categorise" } };
}
