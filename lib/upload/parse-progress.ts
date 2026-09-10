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
  };
}
