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
 * from a tokenised link with no account behind it, so it carries a name, state, and
 * opaque token-scoped file reference: no storage path, batch id, recon code, operator
 * detail, or money.
 *
 * It is a SEPARATE MODULE from the admin view rather than an extra function in it,
 * so the customer route cannot import the wider shape by reaching one field further.
 *
 * ⚠️ The `reconciled` variant of `FileParseStatus` carries the WHOLE transcription —
 * every transaction and every balance — so this file must never widen its output to
 * include a statement, and its tests assert that no transcribed figure survives.
 *
 * ---------------------------------------------------------------------------
 * NO FRACTIONAL PROGRESS INSIDE A FILE.
 * ---------------------------------------------------------------------------
 * A file is unparsed or parsed. There is no fraction inside a file to report, and
 * inventing one would promise precision the pipeline cannot produce. AI Review can
 * show the rounded percentage of whole documents read. Counts of files,
 * spend lines and merchants are the honest units, and they are also the ones that
 * carry the product's actual claim: we read these, we found this much, we grouped it.
 *
 * PURE, so the boundary is testable with no database and no render.
 */

import { expenseCategoryById } from "@/config/expense-categories";
import {
  assessBatchForGrouping,
  type BlockedFamily,
  type FileParseStatus,
  mergeBlockedFamilies,
} from "@/lib/bank-statements/parsed-status";
import type { StatementSourceType } from "@/lib/bank-statements/parsed-store";
import {
  batchCategorizationAttempted,
  summarizeProposals,
} from "@/lib/bank-statements/proposal-status";
import type { ProposalRecord } from "@/lib/bank-statements/proposal-store";
import { candidateLinesForVerdict } from "@/lib/expense-categorize/candidate-lines";
import { dedupeCandidateLines } from "@/lib/expense-categorize/dedupe-lines";
import { groupCandidates } from "@/lib/expense-categorize/merchant";
import type { CandidateLine } from "@/lib/expense-categorize/types";
import {
  failureReasonFor,
  type ParseFailureReason,
} from "@/lib/upload/parse-failure-reason";

/**
 * One file, as its owner sees it.
 *
 * FOUR STATES, one per `FileParseStatus` kind, and none of them collapsed. `missing`
 * and `unreadable` in particular are different facts that send the subbie to do
 * different things: one document never arrived, the other arrived and could not be
 * read. Both are answered by sending that file again — never by retrying the parse,
 * which would fail identically.
 */
export type CustomerFileState =
  | "waiting"
  | "reading"
  | "needs_review"
  | "read"
  | "unreadable"
  | "missing"
  | "held";

export interface CustomerFileView {
  validationMode?: "source_pending" | "running_balances" | "source_rejected";
  automaticRetryRef?: string;
  reuploadRef?: string;
  retryRef?: string;
  retryRequested?: boolean;
  /** Processing is durably paused; a waiting file should not animate as reading. */
  processingPaused?: boolean;
  /** The name the subbie's own file had. NEVER a storage path. */
  name: string;
  /** Opaque token-scoped file reference, resolved only by an ownership-checked route. */
  fileRef?: string;
  /** Opaque, path-stable handle for removing this active file. */
  removeRef?: string;
  state: CustomerFileState;
  /** Opaque action handle; contains neither a storage path nor a batch id. */
  holdRef?: string;
  /** Opaque token-scoped reference for opening this private document. */
  openRef?: string;
  /**
   * Why a `failed` file could not be used, from the closed set
   * `failureReasonFor` maps a recon code and recognised structural detail onto.
   * Null for every other state. NEVER the raw `reconCode`/`detail`: they can
   * quote transcribed statement content and must not cross this boundary.
   */
  reason: ParseFailureReason | null;
  /**
   * Which document family this file belongs to, for grouping only.
   *
   * The batch already records `sourceType` per file at upload, so this asserts
   * nothing new. It exists so the screen can group without inferring a family
   * from a filename, which would be wrong the first time someone calls a bank
   * statement "card-jan.pdf".
   */
  family: "bank" | "credit_card";
  /** Spend payments found in a reconciled statement, never their narratives or values. */
  paymentCount?: number;
  /** Printed statement period, present only after the file reconciles. */
  periodStart?: string | null;
  periodEnd?: string | null;
  /** Which arithmetic identity earned the reconciliation brand. */
  reconciliationKind?: "bank_balance" | "card_balance";
}

/** One bank/card upload, kept intact so the UI can show its own receipt date. */
export interface CustomerUploadBatchView {
  sortingState?: BatchSortingState;
  receivedAt: string | null;
  accountLabel?: string | null;
  bankAccount?: { id: string; label: string } | null;
  cardAccount?: { id: string; label: string } | null;
  files: readonly CustomerFileView[];
}

export interface SortingCount {
  key: string;
  label: string;
  /** Number of spend payments in the groups under this label. */
  payments: number;
}

/**
 * How far the AI has got with sorting the payments it found.
 *
 * ---------------------------------------------------------------------------
 * DELIBERATELY BATCH-LEVEL, NEVER PER FILE.
 * ---------------------------------------------------------------------------
 * Categorisation does not run file by file. It runs once over the grouped
 * merchant lines from whichever document family (or families) `assessBatchForGrouping`
 * finds usable — a family is usable only when every one of ITS OWN files has
 * reconciled AND ITS OWN balance chain joins up (unchanged since this module was
 * written). What changed, Task 2, 15 Sep 2026, is that one family's failure no
 * longer blocks a sibling family that did chain: no gate moved and no tolerance
 * was introduced, only that a blocked family no longer discards a usable one. So
 * there is no such thing as "this statement has been categorised", and a per-row
 * badge claiming otherwise would be inventing a state the pipeline cannot report
 * — the same mistake as estimating progress inside an individual file.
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
export type BatchSortingState =
  | "unchained"
  | "pending"
  | "queued"
  | "running"
  | "done"
  | "paused"
  | "blocked"
  | "unknown";
export type CategorizeState = BatchSortingState | "partial";

/**
 * The CIS statements we already hold, as the route reads them.
 *
 * `listCisFiles` returns a storage listing, so every entry carries a `path` — and a
 * path plus a service-role signer IS a read of the document. The input type admits it
 * so the route can hand the listing straight over, and the projection below drops it.
 * The upload token never appears here at all: it is used to build the prefix and goes
 * no further, exactly as `loadCaseDocuments` treats it one surface across.
 */
export interface CisArrivalInput {
  processingPauses?: readonly {
    retryAt: string | null;
    reason: string | null;
  }[];
  files: readonly {
    name: string;
    path?: string;
    automaticRetryRef?: string;
    reuploadRef?: string;
    state?:
      | "waiting"
      | "reading"
      | "needs_review"
      | "reconciled"
      | "failed"
      | "held";
    reason?: "unreadable" | "could_not_check" | "generic";
  }[];
  /** Whichever arrival marker fired, or null when neither carried a time. */
  receivedAt: string | null;
  /** Each CIS upload keeps its own receipt time and file references. */
  uploads?: readonly {
    receivedAt: string | null;
    files: readonly {
      name: string;
      path?: string;
      automaticRetryRef?: string;
      reuploadRef?: string;
      openRef?: string;
      removeRef?: string;
      state?:
        | "waiting"
        | "reading"
        | "needs_review"
        | "reconciled"
        | "failed"
        | "held";
      reason?: "unreadable" | "could_not_check" | "generic";
    }[];
  }[];
  processingActive?: boolean;
  stateReadFailed?: boolean;
}

/**
 * The CIS statements we hold, as their owner sees them.
 *
 * ⚠️ AN EMPTY `files` WITH A `receivedAt` IS A REAL AND WANTED STATE, not a bug: the
 * row proves the subbie sent something even when the storage listing failed, and that
 * is the more important fact. Silence would read as "we never got them".
 */
export interface CisArrivalView {
  files: readonly {
    name: string;
    openRef?: string;
    automaticRetryRef?: string;
    reuploadRef?: string;
    removeRef?: string;
    state?:
      | "waiting"
      | "reading"
      | "needs_review"
      | "reconciled"
      | "failed"
      | "held";
    reason?: "unreadable" | "could_not_check" | "generic";
  }[];
  receivedAt: string | null;
  uploads?: readonly {
    receivedAt: string | null;
    files: readonly {
      name: string;
      openRef?: string;
      automaticRetryRef?: string;
      reuploadRef?: string;
      removeRef?: string;
      state?:
        | "waiting"
        | "reading"
        | "needs_review"
        | "reconciled"
        | "failed"
        | "held";
      reason?: "unreadable" | "could_not_check" | "generic";
    }[];
  }[];
  processingActive?: boolean;
  stateReadFailed?: boolean;
}

export interface ParseProgress {
  /** Authoritative completion across every active upload, including CIS. */
  reviewComplete?: boolean;
  /** Durable bank/card pauses, scoped to this claim. No internal IDs or budget counts. */
  processingPauses?: readonly {
    retryAt: string | null;
    reason?: string | null;
  }[];
  files: readonly CustomerFileView[];
  /** Per-upload grouping, present when the route has batch receipt timestamps. */
  uploads?: readonly CustomerUploadBatchView[];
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
  /** Customer-safe payment counts rebuilt from current groups and stored proposals. */
  sorting: readonly SortingCount[];
  /**
   * How far the categorising has got. See `CategorizeState`.
   *
   * ⚠️ LIVE WIRE CONTRACT, DELIBERATELY LEFT BRITISH. This key is serialised
   * straight onto `GET /api/upload/parse-status` and read back by
   * `components/upload/ParseProgressList.tsx`, so renaming it is a breaking
   * change to a response body, not a local rename: a browser tab already open
   * when the rename deploys would poll the new route, find no `categorised`,
   * and sit on a progress list that never advances. Same treatment as the
   * `authorisedCase` request-body key in `app/api/prepared-return/route.ts`,
   * which keeps a read-side fallback for the same window. Rename in the
   * contract release, on both sides at once. See
   * docs/superpowers/plans/2026-09-14-american-english-code.md, Task 8.
   */
  categorised: CategorizeState;
  /**
   * Document families `assessBatchForGrouping` could not use, i.e. the SAME
   * `verdict.blocked` `BlockedDocumentsNotice` reads on the dashboard's question
   * doors — never re-derived from a count of failed files, so this can never
   * disagree with what was actually left out of `spendLines`/`merchants` above.
   *
   * ⚠️ WHY THIS FIELD EXISTS. Once one family's own chain joins, `spendLines` and
   * `merchants` are now computed from the usable family (or families) ALONE
   * (Task 2, 15 Sep 2026: a blocked family no longer discards a usable one), so a
   * batch with a blocked card family shows real, non-zero bank-only figures next
   * to eleven "Read and checked" card rows whose spend is in neither count.
   * Without this field the screen has the counts and the per-file rows but
   * nothing that says the two disagree — see the disclosure `ParseProgressList`
   * renders from it.
   *
   * `BlockedFamily` is the SAME closed, privacy-safe shape the admin/customer
   * boundary already uses elsewhere: `source` plus a closed-set `reason`, never a
   * reconCode, a detail, a storage path or a figure. Empty whenever nothing was
   * blocked, so it is safe to render unconditionally.
   */
  blockedFamilies: readonly BlockedFamily[];
  /**
   * The CIS statements we hold, or null when none arrived and when we could not look.
   *
   * ⚠️ NULL COVERS BOTH, DELIBERATELY, and that is not the null-is-never-zeros rule
   * being broken: this field renders as no section at all, so neither case claims
   * anything. A `{ files: [], receivedAt: null }` would be the broken shape, because
   * it asserts an arrival with nothing behind it.
   *
   * ⚠️ CIS DOES HAVE A PARSE PIPELINE NOW, and this said the opposite until
   * 21 Sep 2026 — "CIS HAS NO PARSE PIPELINE, so there is no state to poll for
   * here. Nothing in this field may be fed into `outstanding()`". Automated CIS
   * parsing gave it `cis_statement_pipeline_steps`, a kickoff, a lease and a
   * sweep, so each file carries a real `reading` / `reconciled` state, and both
   * `outstanding()` and the `read` / `total` counts now consult it.
   *
   * ⛔ THE HAZARD THE OLD RULE NAMED IS STILL REAL, and is handled by
   * `stateReadFailed` rather than by excluding the family: a file whose state
   * could not be read must never be polled for or counted, or a case with
   * nothing scheduled waits for ever. Both readers guard on the same flag.
   */
  cis: CisArrivalView | null;
}

const STATE_FOR: Record<FileParseStatus["kind"], CustomerFileState> = {
  source_verification_pending: "reading",
  source_verification_failed: "unreadable",
  running_balances_verified: "read",
  unparsed: "waiting",
  reconciled: "read",
  failed: "unreadable",
  no_file: "missing",
  held: "held",
};

/**
 * Project a batch's files and parse statuses into the customer shape.
 *
 * `statuses` is index-aligned with `files` — that is what `summarizeParsedFiles`
 * returns — and the alignment is preserved rather than compacted, for the same
 * reason the admin projection preserves it: dropping an entry shifts every later
 * index and pairs a name with a different file's state.
 */
export function buildParseProgress(
  // `sourceType` is optional: it is read from the same per-file metadata the
  // batch already holds (StatementSourceType, "bank" | "credit_card"), and a
  // row written before that field existed carries none.
  files: readonly { name?: string; sourceType?: StatementSourceType }[],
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
  /**
   * The CIS statements already received, as the route read them, or null when none
   * arrived and when the row could not be read.
   *
   * PASSED IN RATHER THAN READ, for the same reason as `statuses` and
   * `proposalsExist`: this module stays pure and the boundary stays testable with no
   * database. The projection below is the boundary doing its job, dropping the
   * storage path the listing carries.
   */
  cis: CisArrivalInput | null = null,
): ParseProgress {
  return buildMergedParseProgress([{ files, statuses }], proposalsExist, cis);
}

/**
 * One batch's own files and their parse states, index-aligned.
 *
 * ⛔ THE BATCH BOUNDARY IS LOAD-BEARING. DO NOT FLATTEN SEVERAL BATCHES INTO ONE
 * ENTRY. `assessBatchForGrouping` chains every member of a document family as ONE
 * run: a bank statement's closing balance must equal the next one's opening, and
 * periods must not overlap. Statements from two different accounts are all
 * `source: "bank"`, and two accounts covering the same tax year overlap by
 * construction, so one flattened list yields a chain that can NEVER join. The
 * screen then reports zero payments and zero merchants beside files marked "Read
 * and checked", renders no blocked-documents disclosure to explain it (a
 * non-`ready` verdict carries no `blocked` list), and stops polling early because
 * `categorised` degrades to `pending`. Measured, not theorised, in review on
 * 16 Sep 2026 against the real reconcilers.
 */
export interface ParseProgressBatch {
  processingActive?: boolean;
  sortingActive?: boolean;
  queueState?: string | null;
  processingKnown?: boolean;
  /** Database-stamped batch arrival time. Optional for older pure callers. */
  uploadedAt?: string;
  accountLabel?: string | null;
  bankAccount?: { id: string; label: string } | null;
  cardAccount?: { id: string; label: string } | null;
  files: readonly {
    name?: string;
    sourceType?: StatementSourceType;
    holdRef?: string;
    fileRef?: string;
    automaticRetryRef?: string;
    reuploadRef?: string;
    removeRef?: string;
    openRef?: string;
    retryRef?: string;
    retryRequested?: boolean;
    needsReview?: boolean;
    reading?: boolean;
  }[];
  statuses: readonly FileParseStatus[];
  /** Stored proposal rows for this batch, when their table read succeeded. */
  proposals?: readonly ProposalRecord[];
}

function fileEvidence(
  status: FileParseStatus | undefined,
): Pick<
  CustomerFileView,
  "paymentCount" | "periodStart" | "periodEnd" | "reconciliationKind"
> {
  if (
    status?.kind !== "reconciled" &&
    status?.kind !== "running_balances_verified"
  )
    return {};
  if (status.source === "bank") {
    return {
      paymentCount: status.statement.transactions.filter(
        (line) => line.moneyOutPence !== null,
      ).length,
      periodStart: status.statement.periodStart,
      periodEnd: status.statement.periodEnd,
      reconciliationKind: "bank_balance",
    };
  }
  return {
    paymentCount: status.statement.transactions.filter(
      (line) => line.purchasePence !== null,
    ).length,
    periodStart: status.statement.periodStart,
    periodEnd: status.statement.periodEnd,
    reconciliationKind: "card_balance",
  };
}

function sortingCounts(
  groups: ReturnType<typeof groupCandidates>,
  rows: readonly ProposalRecord[],
): readonly SortingCount[] {
  const usableRows = rows.filter(
    (row) =>
      typeof row.merchantKey === "string" && typeof row.proposedAt === "string",
  );
  if (usableRows.length === 0) return [];

  const summary = summarizeProposals(groups, usableRows);
  const counts = new Map<string, SortingCount>();
  const add = (key: string, label: string, payments: number) => {
    const existing = counts.get(key);
    counts.set(key, {
      key,
      label,
      payments: (existing?.payments ?? 0) + payments,
    });
  };

  for (const proposal of summary.proposals) {
    const payments = proposal.group.lines.length;
    if (proposal.outcome.kind === "proposed") {
      const category = expenseCategoryById(proposal.outcome.category);
      add(
        proposal.outcome.category,
        category?.label ?? "Need your help",
        payments,
      );
    } else if (proposal.outcome.kind === "unplaceable") {
      add("not_claimed", "Not counting as expenses", payments);
    } else {
      add("not_claimed", "Not counting as expenses", payments);
    }
  }

  const groupByKey = new Map(groups.map((group) => [group.merchantKey, group]));
  for (const merchantKey of summary.missingMerchantKeys) {
    add(
      "not_claimed",
      "Not counting as expenses",
      groupByKey.get(merchantKey)?.lines.length ?? 0,
    );
  }

  return [...counts.values()];
}

/**
 * The same projection over EVERY batch a lead has sent, newest first.
 *
 * One submit posts one batch per account, so this is the shape the tokenised
 * progress screen actually needs. Each batch is assessed on its OWN chain and the
 * results are merged, which is precisely what `loadCaseProposals` does, so the
 * progress screen and the questions screen cannot disagree about a subbie's own
 * documents. `buildParseProgress` above is the one-batch case of this.
 */
export function buildMergedParseProgress(
  batches: readonly ParseProgressBatch[],
  proposalsExist: boolean | null = null,
  cis: CisArrivalInput | null = null,
): ParseProgress {
  const batchStates: BatchSortingState[] = batches.map((batch) => {
    if (batch.files.length === 0) return "unknown";
    if (batch.processingKnown === false) return "unknown";
    if (batch.sortingActive) return "running";
    if (batch.queueState === "paused") return "paused";
    if (batch.queueState === "blocked") return "blocked";
    const verdict = assessBatchForGrouping(
      batch.statuses.slice(0, batch.files.length),
    );
    if (
      batch.statuses.some(
        (status) =>
          status.kind === "unparsed" ||
          status.kind === "source_verification_pending",
      ) ||
      batch.files.some((file) => file.retryRequested)
    )
      return "pending";
    if (verdict.kind === "unchained") return "unchained";
    if (verdict.kind !== "ready") return "blocked";
    if (
      (batch.proposals !== undefined &&
        batchCategorizationAttempted(batch.statuses, batch.proposals)) ||
      (batch.proposals === undefined && proposalsExist === true) ||
      candidateLinesForVerdict(verdict).length === 0
    )
      // A held document is an acknowledged exclusion, not an unresolved failure.
      return verdict.blocked.some((family) => family.reason !== "held")
        ? "blocked"
        : "done";
    if (batch.proposals === undefined && proposalsExist === null)
      return "unknown";
    return "queued";
  });
  const categorized: CategorizeState = batchStates.includes("running")
    ? "running"
    : batchStates.includes("unknown")
      ? "unknown"
      : batchStates.includes("pending")
        ? "pending"
        : batchStates.includes("queued")
          ? "queued"
          : batchStates.includes("paused")
            ? "paused"
            : batchStates.includes("blocked") ||
                batchStates.includes("unchained")
              ? batchStates.includes("done") ||
                batches.some((batch) => batch.proposals?.length)
                ? "partial"
                : batchStates.includes("blocked")
                  ? "blocked"
                  : "unchained"
              : batchStates.length
                ? "done"
                : "unknown";
  const uploads = batches.map((batch, batchIndex) => ({
    sortingState: batchStates[batchIndex],
    receivedAt: batch.uploadedAt ?? null,
    ...(batch.accountLabel ? { accountLabel: batch.accountLabel } : {}),
    ...(batch.bankAccount ? { bankAccount: batch.bankAccount } : {}),
    ...(batch.cardAccount ? { cardAccount: batch.cardAccount } : {}),
    files: batch.files.map((file, i) => {
      const status = batch.statuses[i];
      return {
        name: file.name ?? `File ${i + 1}`,
        ...(file.fileRef ? { fileRef: file.fileRef } : {}),
        ...(file.reuploadRef ? { reuploadRef: file.reuploadRef } : {}),
        ...(file.removeRef ? { removeRef: file.removeRef } : {}),
        // A missing status is `no_file`: an index the summariser had nothing for is an
        // entry with nothing to read, which is exactly what that state means.
        state: file.needsReview
          ? ("needs_review" as const)
          : file.reading && status?.kind === "unparsed"
            ? ("reading" as const)
            : file.retryRequested
              ? ("waiting" as const)
              : STATE_FOR[status?.kind ?? "no_file"],
        ...(file.holdRef ? { holdRef: file.holdRef } : {}),
        ...(file.openRef ? { openRef: file.openRef } : {}),
        ...(file.automaticRetryRef
          ? { automaticRetryRef: file.automaticRetryRef }
          : {}),
        ...(file.retryRef ? { retryRef: file.retryRef } : {}),
        ...(file.retryRequested ? { retryRequested: true } : {}),
        // Mapped server-side from the closed set in parse-failure-reason.ts —
        // never the raw reconCode/detail, which can quote transcribed content.
        reason:
          status?.kind === "failed" ||
          status?.kind === "source_verification_failed"
            ? failureReasonFor(status.reconCode, status.detail)
            : null,
        // Defaulted to "bank", which is what every pre-card row is: `sourceType`
        // did not exist before credit-card intake, so an older upload carries
        // none.
        ...(status?.kind === "source_verification_pending"
          ? { validationMode: "source_pending" as const }
          : status?.kind === "running_balances_verified"
            ? { validationMode: "running_balances" as const }
            : status?.kind === "source_verification_failed"
              ? { validationMode: "source_rejected" as const }
              : {}),
        family: file.sourceType ?? "bank",
        ...fileEvidence(status),
      };
    }),
  }));
  const views = uploads.flatMap((upload) => upload.files);

  // Costs no model call and no read — arithmetic over statements already in memory
  // (see assessBatchForGrouping's own note). `ready` requires at least
  // ONE family to have usable reconciled statements (Task 2, 15 Sep 2026: a
  // family's failure no longer blocks another family's), so these counts reflect the USABLE families
  // only — a batch with a blocked card family still shows the bank family's spend,
  // and grows again once the card family also clears. Both counts still stay 0
  // while NO family is usable yet, which reads as a total being reached rather
  // than a partial figure being revised.
  //
  // ⛔ PER BATCH, NEVER OVER THE CONCATENATION. See `ParseProgressBatch`: two
  // accounts' bank statements in one chain can never join, and the counts would
  // collapse to zero for exactly the subbie this function now serves.
  const lines: CandidateLine[] = [];
  const blockedLists: (readonly BlockedFamily[])[] = [];
  for (const batch of batches) {
    // ONLY over the statuses this batch's own file list accounts for. A mismatched
    // pair would otherwise let the grouping see files that are not in the list
    // rendered beside it.
    const verdict = assessBatchForGrouping(
      batch.statuses.slice(0, batch.files.length),
    );
    if (verdict.kind !== "ready") continue;
    lines.push(...candidateLinesForVerdict(verdict));
    blockedLists.push(verdict.blocked);
  }

  // The SAME dedupe `loadCaseProposals` applies before grouping, so the count this
  // screen shows is the count of payments the questions screen will actually ask
  // about. Without it a re-sent statement would be advertised here and then
  // silently collapse one screen later.
  const deduped = dedupeCandidateLines(lines);
  const spendLines = deduped.length;
  const groups = groupCandidates(deduped);
  const merchants = groups.length;
  const proposalRows = batches.flatMap((batch) => batch.proposals ?? []);

  /**
   * CIS statements count towards "N of M statements read", alongside the bank
   * and card files above.
   *
   * ⚠️ THIS CHANGED ON 21 SEP 2026, AND THE OLD REASON FOR EXCLUDING THEM IS
   * NOW FALSE. `ParseProgress.cis` still carried "CIS HAS NO PARSE PIPELINE, so
   * there is no state to poll for here", which stopped being true when CIS
   * parsing was automated: there is a `cis_statement_pipeline_steps` table, a
   * kickoff, a lease and a sweep, and each file carries its own `reading` /
   * `reconciled` state. A subbie who sent twelve CIS statements and eight bank
   * ones was reading "8 of 8" while twelve of their documents were still being
   * worked on.
   *
   * ⛔ ONLY FILES WHOSE STATE WE ACTUALLY READ. A file with no `state`, or any
   * file at all when `stateReadFailed`, is UNKNOWN rather than unread: counting
   * it into `total` without it ever being able to reach `read` would freeze the
   * count at "3 of 4" for ever and hold `everythingRead` false with nothing left
   * to happen. This is the same `stateReadFailed` guard `outstanding()` applies
   * on the screen, deliberately, so the count and the polling cannot disagree
   * about whether anything is still in flight.
   *
   * `reconciled` is the only CIS state that counts as read, mirroring `read`
   * for a bank file: `held` and `failed` are no more "read" here than they are
   * there, and inventing a looser rule for one family is how two surfaces start
   * disagreeing about the same document.
   */
  const cisCounted =
    cis && !cis.stateReadFailed ? cis.files.filter((f) => f.state) : [];

  return {
    files: views,
    ...(batches.some((batch) => batch.uploadedAt !== undefined)
      ? { uploads }
      : {}),
    read:
      views.filter((v) => v.state === "read").length +
      cisCounted.filter((f) => f.state === "reconciled").length,
    total: views.length + cisCounted.length,
    spendLines,
    merchants,
    sorting: sortingCounts(groups, proposalRows),
    // Only a `ready` verdict carries a `blocked` list at all — `incomplete` and
    // `unchained` mean no family is usable yet, so there is nothing PARTIAL to
    // disclose (the counts above are already 0 in both). Straight off the
    // verdict, never re-derived, for the same reason `spendLines`/`merchants` are.
    blockedFamilies: mergeBlockedFamilies(blockedLists),
    // Aggregate actual batch states; completed batches cannot hide blocked ones.
    categorised: categorized,
    ...(cis?.processingPauses?.length
      ? { processingPauses: cis.processingPauses }
      : {}),
    // NAME ONLY. Rebuilt field by field rather than spread, so a listing that grows a
    // field later cannot carry it across this boundary by default — the same
    // allow-list discipline `onlineHandoverFrom` uses on the filing side.
    cis: cis
      ? {
          files: cis.files.map((file) => ({
            name: file.name,
            ...(file.reuploadRef ? { reuploadRef: file.reuploadRef } : {}),
            ...(file.automaticRetryRef
              ? { automaticRetryRef: file.automaticRetryRef }
              : {}),
            ...(file.state ? { state: file.state } : {}),
            ...(file.reason ? { reason: file.reason } : {}),
          })),
          ...(cis.uploads
            ? {
                uploads: cis.uploads.map((upload) => ({
                  receivedAt: upload.receivedAt,
                  files: upload.files.map(
                    ({
                      name,
                      state,
                      reason,
                      openRef,
                      removeRef,
                      automaticRetryRef,
                      reuploadRef,
                    }) => ({
                      name,
                      ...(reuploadRef ? { reuploadRef } : {}),
                      ...(automaticRetryRef ? { automaticRetryRef } : {}),
                      ...(openRef ? { openRef } : {}),
                      ...(removeRef ? { removeRef } : {}),
                      ...(state ? { state } : {}),
                      ...(reason ? { reason } : {}),
                    }),
                  ),
                })),
              }
            : {}),
          receivedAt: cis.receivedAt,
          ...(cis.stateReadFailed ? { stateReadFailed: true } : {}),
          ...(cis.processingActive ? { processingActive: true } : {}),
        }
      : null,
  };
}

/** Job completion is independent of recognising every merchant. */
export function isAiReviewComplete(
  progress: ParseProgress,
  batches?: readonly ParseProgressBatch[],
): boolean {
  return (
    (batches?.every(
      (batch) => batch.processingKnown === true && !batch.processingActive,
    ) ??
      true) &&
    progress.files.some((file) => file.family === "bank") &&
    (progress.cis?.files.length ?? 0) > 0 &&
    progress.files.every(
      (file) => file.state === "read" || file.state === "held",
    ) &&
    progress.categorised === "done" &&
    !progress.cis?.stateReadFailed &&
    !progress.cis?.processingActive &&
    (progress.cis?.files.every(
      (file) => file.state === "reconciled" || file.state === "held",
    ) ??
      false)
  );
}
