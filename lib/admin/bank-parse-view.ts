/**
 * Narrow a batch's files + parse statuses to the shape the admin client component
 * receives.
 *
 * ⚠️ This is a PRIVACY BOUNDARY, not just a convenience. `FileParseStatus`'s reconciled
 * variant carries the whole transcribed statement — every transaction, every balance —
 * and props cross to the browser. Only the operator-facing summary belongs there: the
 * transcription itself has no use in this UI, and the staff member who needs the figures
 * can open the source document through FileLink, which mints a 60s signed URL and writes
 * a `file_opened` audit row.
 *
 * Pure, so the boundary is testable without a database or a render.
 */

import type { BankFile } from "@/lib/admin/lead-detail";
import type { ParseFileView } from "@/lib/admin/parse-view";
import type { FileParseStatus } from "@/lib/bank-statements/parsed-status";

/**
 * One bank file as the runner sees it. An alias — the shape is shared with the CIS card,
 * and the privacy note now lives on ParseFileView.
 */
export type BankParseFile = ParseFileView;

/** A batch's files, plus whether their state could be read at all. */
export interface BankBatchParse {
  batchId: string;
  files: BankParseFile[];
  /**
   * True when `parsed_statements` could not be read. The runner then shows nothing and
   * offers no Parse button: without knowing what already reconciled, the only options are
   * to guess — which risks re-transmitting — or to say so. Mirrors the parse route's own
   * 503 `read_failed`.
   */
  readFailed: boolean;
  /**
   * Whether ANY categorize_proposals row exists for this batch — i.e.
   * summarizeProposals(...).attempted (lib/bank-statements/proposal-status.ts), which is
   * itself derived from nothing but the row count, so no group list is needed to compute
   * it. Drives CategorizeButton's confirm-before-force gate; never carries a merchant key
   * or narrative, only this boolean.
   */
  alreadyCategorized: boolean;
  /** Proposal reads failed; absence of data must not assert "not categorised". */
  proposalReadFailed?: boolean;
  /**
   * Whether the batch CHAINS as well as reconciling file by file, and when it does not,
   * which of the two refusals applies — from `assessBatchForGrouping`.
   *
   * A CLOSED SET OF LABELS, not the verdict itself: the verdict carries the reconciled
   * statements, i.e. the whole transcription, which must not cross this boundary (see the
   * privacy note at the top of this file). Each label maps to prose that names no file,
   * date or balance.
   *
   * It replaced a `chainHeld` boolean because "does not chain" was being reported to
   * operators as a missing month even when the batch held a single statement whose period
   * line simply could not be read — nothing to join, so nothing that could fail to join.
   * A second boolean alongside the first would have let the two disagree; one field
   * cannot.
   *
   * `unknown` whenever the state could not be read, so a batch of unknown shape never
   * offers the categorise button.
   *
   * ⚠️ `partial` IS DISTINCT FROM `held` IN THE DATA, NOT ON SCREEN (Task 4 of the
   * partial-categorisation plan, 15 Sep 2026). Once `assessBatchForGrouping` started
   * returning `ready` for a batch where only SOME families chain (Task 2/3 of the same
   * plan), `held` silently started covering both "every family usable" and "one family
   * usable, another blocked" — an admin behaviour change with no code change here, since
   * `summarizeBatchParse` never moved. The two are still equally categorisable
   * (`categorizeDisabledReason` returns `null` for both, opening the button the same
   * way), so this split is a LABEL correction, not a new gate — it exists so THE DATA can
   * tell a fully clean batch from one still missing a family, rather than collapsing both
   * into "held". ⛔ **No screen prints `partial` today**: `app/admin/leads/[id]/page.tsx`
   * reads `parse.chain` only through `categorizeDisabledReason`, which returns the same
   * `null` for `partial` as for `held` and therefore renders nothing different for
   * either. Do not build an admin UI for this distinction on the strength of this
   * comment — if an operator needs to see it, that is new work, not already-shipped work.
   */
  chain: "held" | "partial" | "broken" | "period_unreadable" | "unknown";
  /**
   * Whether this is the lead's CURRENT batch (newest by `uploaded_at`). A re-upload
   * supersedes an earlier attempt, and the customer-facing read takes the newest batch
   * only, so categorising an older one transmits every merchant narrative for proposals
   * no screen will read — see the categorise route's 409 `batch_superseded`, which is the
   * actual enforcement. This flag only keeps the button from inviting it.
   */
  isNewest: boolean;
}

/** Map files + statuses (index-aligned) to the client shape. Never compacts. */
export function toBankParseFiles(
  files: readonly BankFile[],
  statuses: readonly FileParseStatus[],
): BankParseFile[] {
  return files.map((file, i) => {
    const status = statuses[i] ?? { kind: "no_file" as const };
    return {
      path: file.path ?? null,
      name: file.name ?? `File ${i + 1}`,
      status: status.kind,
      reconCode:
        status.kind === "failed" || status.kind === "source_verification_failed"
          ? status.reconCode
          : null,
      detail:
        status.kind === "failed" || status.kind === "source_verification_failed"
          ? status.detail
          : null,
    };
  });
}
