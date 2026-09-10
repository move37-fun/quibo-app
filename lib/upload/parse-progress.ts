/**
 * What a subbie may be told about their own statements being read.
 *
 * ---------------------------------------------------------------------------
 * THIS IS A PRIVACY BOUNDARY, AND A NARROWER ONE THAN THE ADMIN VIEW'S.
 * ---------------------------------------------------------------------------
 * `lib/admin/parse-view.ts` is the operator projection, and its `detail` field is
 * documented as one that "MAY name a transcribed figure — that is what makes a
 * failure actionable, and the staff member reading it is already entitled to the
 * source document." THAT ARGUMENT DOES NOT TRANSFER. This shape feeds a page reached
 * from a tokenised link with no account behind it, so it carries a name and a state
 * and nothing else: no storage path, no recon code, no operator detail, and no money.
 *
 * It is a SEPARATE MODULE from the admin view rather than an extra function in it,
 * so the customer route cannot import the wider shape by reaching one field further.
 *
 * ⚠️ The `reconciled` variant of `FileParseStatus` carries the WHOLE transcription —
 * every transaction and every balance — so this file must never widen its output to
 * include a statement, and its tests assert that no transcribed figure survives.
 *
 * ---------------------------------------------------------------------------
 * NO PERCENTAGE, EVER.
 * ---------------------------------------------------------------------------
 * A file is unparsed or parsed. There is no fraction inside a file to report, and
 * inventing one would promise precision the pipeline cannot produce. Counts of files,
 * spend lines and merchants are the honest units, and they are also the ones that
 * carry the product's actual claim: we read these, we found this much, we grouped it.
 *
 * PURE, so the boundary is testable with no database and no render.
 */

import {
  assessBatchForGrouping,
  type FileParseStatus,
} from "@/lib/bank-statements/parsed-status";
import { candidateLinesForVerdict } from "@/lib/expense-categorise/candidate-lines";
import { groupCandidates } from "@/lib/expense-categorise/merchant";

/**
 * One file, as its owner sees it.
 *
 * FOUR STATES, one per `FileParseStatus` kind, and none of them collapsed. `missing`
 * and `unreadable` in particular are different facts that send the subbie to do
 * different things: one document never arrived, the other arrived and could not be
 * read. Both are answered by sending that file again — never by retrying the parse,
 * which would fail identically.
 */
export type CustomerFileState = "waiting" | "read" | "unreadable" | "missing";

export interface CustomerFileView {
  /** The name the subbie's own file had. NEVER a storage path. */
  name: string;
  state: CustomerFileState;
}

/**
 * How far the AI has got with sorting the payments it found.
 *
 * ---------------------------------------------------------------------------
 * DELIBERATELY BATCH-LEVEL, NEVER PER FILE.
 * ---------------------------------------------------------------------------
 * Categorisation does not run file by file. It runs once over the WHOLE batch's
 * grouped merchant lines, and `assessBatchForGrouping` only reaches `ready` when
 * every file has reconciled AND the balance chain joins up. So there is no such
 * thing as "this statement has been categorised", and a per-row badge claiming
 * otherwise would be inventing a state the pipeline cannot report — the same
 * mistake as a percentage, one level up.
 *
 * FOUR STATES, each backed by an artefact we can point at — or by the honest
 * admission that we could not look:
 *   • `pending`  — grouping is not ready, so categorising cannot have started
 *   • `running`  — grouping is ready and no proposal row exists yet
 *   • `done`     — proposal rows exist
 *   • `unknown`  — the proposal table could not be read
 *
 * ⚠️ `unknown` EXISTS SO A FAILED READ IS NOT A CLAIM. Collapsing it into `pending`
 * would tell a subbie whose payments were sorted last week that nothing had started,
 * and into `running` that work is under way we cannot see. It renders as no line at
 * all — the same null-is-never-zeros rule the parsed rows follow, one table across.
 *
 * ⚠️ `done` means PROPOSED, never confirmed. Categorisation emits `Proposal` values
 * and never a claim; only the live-questions step produces `Confirmed`. Copy driven
 * by this must not imply anything has been agreed.
 */
export type CategoriseState = "pending" | "running" | "done" | "unknown";

export interface ParseProgress {
  files: readonly CustomerFileView[];
  /** Files read and reconciled. */
  read: number;
  /** Files in the batch. */
  total: number;
  /**
   * Spend lines found across the batch, once it reconciles and chains — the "we
   * found this much for you" half of the claim. A COUNT, never an amount.
   */
  spendLines: number;
  /** Merchants those lines grouped into. A COUNT. */
  merchants: number;
  /** How far the categorising has got. See `CategoriseState`. */
  categorised: CategoriseState;
}

const STATE_FOR: Record<FileParseStatus["kind"], CustomerFileState> = {
  unparsed: "waiting",
  reconciled: "read",
  failed: "unreadable",
  no_file: "missing",
};

/**
 * Project a batch's files and parse statuses into the customer shape.
 *
 * `statuses` is index-aligned with `files` — that is what `summariseParsedFiles`
 * returns — and the alignment is preserved rather than compacted, for the same
 * reason the admin projection preserves it: dropping an entry shifts every later
 * index and pairs a name with a different file's state.
 */
export function buildParseProgress(
  files: readonly { name?: string }[],
  statuses: readonly FileParseStatus[],
  /**
   * Whether any proposal row exists for this batch, as `proposalsAttempted` reads it
   * — or NULL when the proposal table could not be read at all.
   *
   * PASSED IN RATHER THAN READ, so this module stays pure and the boundary stays
   * testable with no database — the same reason the statuses arrive as an argument.
   * Defaults to null, the state that claims nothing.
   */
  proposalsExist: boolean | null = null,
): ParseProgress {
  const views = files.map((file, i) => ({
    name: file.name ?? `File ${i + 1}`,
    // A missing status is `no_file`: an index the summariser had nothing for is an
    // entry with nothing to read, which is exactly what that state means.
    state: STATE_FOR[statuses[i]?.kind ?? "no_file"],
  }));

  // ONLY over the statuses the batch's own file list accounts for. A mismatched pair
  // would otherwise let the grouping see files that are not in the list rendered
  // beside it.
  const aligned = statuses.slice(0, files.length);

  // Costs no model call and no read — arithmetic over statements already in memory
  // (see assessBatchForGrouping's own note). `ready` requires every file reconciled
  // AND the chain to join up, so both counts stay 0 until the batch is complete: a
  // partial figure would move as later files parsed, which reads as a number being
  // revised rather than a total being reached.
  const verdict = assessBatchForGrouping(aligned);
  let spendLines = 0;
  let merchants = 0;
  if (verdict.kind === "ready") {
    const lines = candidateLinesForVerdict(verdict);
    spendLines = lines.length;
    merchants = groupCandidates(lines).length;
  }

  return {
    files: views,
    read: views.filter((v) => v.state === "read").length,
    total: views.length,
    spendLines,
    merchants,
    // ORDERED SO THE EVIDENCE WINS, and so the absence of evidence is not mistaken
    // for evidence of absence. An unreadable table answers `unknown` BEFORE
    // anything else is consulted. Then a stored proposal row is a fact about work
    // that has happened, so it decides `done` on its own; the grouping verdict only
    // separates "cannot have started" from "should be under way". Reading the
    // verdict first would let a batch that grouped, categorised and then had its
    // chain re-assessed report itself as still running.
    categorised:
      proposalsExist === null
        ? "unknown"
        : proposalsExist
          ? "done"
          : verdict.kind === "ready"
            ? "running"
            : "pending",
  };
}
