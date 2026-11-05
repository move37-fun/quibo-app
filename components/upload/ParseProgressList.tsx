"use client";

import {
  Check,
  CircleHelp,
  CircleMinus,
  Loader2,
  Pause,
  TriangleAlert,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { BlockedDocumentsNotice } from "@/components/dashboard/BlockedDocumentsNotice";
import { useJourneyVideo } from "@/components/journey/JourneyVideo";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemMedia,
} from "@/components/ui/item";
import { Progress, ProgressValue } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { AddMoreStatements } from "@/components/upload/AddMoreStatements";
import { BankStatementExportHelp } from "@/components/upload/BankStatementExportHelp";
import { DocumentFamilyGroup } from "@/components/upload/DocumentFamilyGroup";
import {
  DocumentProcessingAlert,
  documentProcessingIssue,
} from "@/components/upload/DocumentProcessingAlert";
import { FailedDocumentReplacement } from "@/components/upload/FailedDocumentReplacement";
import { RemoveUploadedStatement } from "@/components/upload/RemoveUploadedStatement";
import { StatementCoverage } from "@/components/upload/StatementCoverage";
import { useDocumentRecovery } from "@/components/upload/use-document-recovery";
import {
  caseRequestBody,
  caseStationHref,
} from "@/lib/journey/case-navigation";
import { parseTimeEstimateCopy } from "@/lib/journey/parse-estimate";
import type { CaseOwnership } from "@/lib/upload/case-ownership";
import { documentRequirements } from "@/lib/upload/document-requirements";
import type { ParseFailureReason } from "@/lib/upload/parse-failure-reason";
import type {
  BatchSortingState,
  CisArrivalView,
  CustomerFileState,
  CustomerFileView,
  ParseProgress,
} from "@/lib/upload/parse-progress";
import { cn } from "@/lib/utils";

/** What the route returns: the projection plus what this request's resume did. */
type WatchedProgress = ParseProgress & { restarted: boolean };

/** How often to ask again while anything is still waiting to be read. */
const POLL_MS = 4_000;

/**
 * A hard stop on a tab left open.
 *
 * NOT a timeframe promise and never shown: nothing on screen changes when it is
 * reached, the component simply stops asking. A tab left open overnight would
 * otherwise poll ~21,000 times.
 */
const MAX_POLLS = 150;

/**
 * What each state says. A Record over the union, so adding a `CustomerFileState`
 * without writing its copy is a compile error rather than a blank row on a
 * customer's screen — the same guard JOURNEY_STATION_COPY uses.
 *
 * Failed documents receive one automatic remove-and-reupload attempt. Only an
 * exhausted attempt reaches `unreadable`; editable rows then open a picker for
 * that exact file. Read-only destinations keep their diagnostic copy below.
 *
 * Documents and AI Review offer an inline uploader below the affected account.
 * Questions stays read-only and links back to document review for additions.
 *
 * ⛔ `unreadable`'S ENTRY MAKES NO DIAGNOSIS — the action alone. It used to open
 * with "We couldn't read this one", which is FALSE for a `figures_missing` row:
 * every one of a customer's card statements can hit that code while having been
 * transcribed perfectly, so the row told a subbie skimming on a phone that a
 * fine document was unreadable, they re-scanned it, and never sent the summary
 * page that would actually fix it. `REASON_COPY` below is now the ONLY place a
 * failed row diagnoses anything; this Record only ever says what to DO.
 *
 * APOSTROPHES ARE THE LITERAL ’ THROUGHOUT, never `&apos;` — an entity in a JSX text
 * node that opens with a space after an expression and wraps onto a second line
 * makes Turbopack drop the leading space and weld two words together in live copy,
 * and Vitest cannot reproduce it. See .claude/rules/design-system.md.
 */
const STATE_COPY: Record<CustomerFileState, string> = {
  waiting: "Waiting to be read",
  reading: "Reading this statement",
  needs_review:
    "Reading was interrupted. Quibo needs to check this file before trying again.",
  read: "Read and checked",
  unreadable: "Send it again below and we’ll try the new copy",
  missing: "This one didn’t reach us. Send it again below",
  held: "Held out of this review at your request",
};

/**
 * WHY a `failed` file couldn’t be used — the ONE place a failed row makes a
 * diagnosis (see the warning on `STATE_COPY` above, which deliberately makes
 * none). Mapped server-side by `failureReasonFor`
 * (lib/upload/parse-failure-reason.ts) from a closed set of recon codes, so
 * this Record can never render a raw internal code: an unrecognised one always
 * arrives here as `generic`. Every `failed` row carries a `reason` by
 * construction, so no row loses its explanation by this Record existing
 * separately from `STATE_COPY`.
 *
 * ⚠️ `figures_missing` reads "we could not CHECK it", not "we could not read
 * it" — that distinction is the whole reason this Record exists. It is the
 * case every one of a customer's card statements can hit: transcribed fine,
 * simply missing the balance the reconciliation check needs.
 *
 * ⚠️ `generic` covers `transport_failed` and `file_unavailable` too — both
 * failures at OUR end (the model call failed; we could not read the file back
 * out of storage), never evidence the document itself was unreadable. Its
 * copy must not assert anything about the document or imply the subbie did
 * anything wrong.
 *
 * `ai_response` identifies a malformed model response; `payment_amount_missing`
 * is its one exact, privacy-safe structural subtype. Wrong-document responses
 * have their own source_mismatch code. Retry eligibility is checked server-side,
 * including the legacy source_mismatch prefix, and never inferred from this copy.
 */
const REASON_COPY: Record<ParseFailureReason, string> = {
  ai_response:
    "Our automated reading returned a response we could not use. Please upload the statement again or contact support.",
  payment_amount_missing:
    "Our AI treated a row without a payment amount as a transaction. A “Balance brought forward” line can cause this. Please upload the statement again; if it still fails, contact support.",
  figures_missing:
    "This one does not show both a previous and a new balance, so we could not check it adds up. Please send the summary page too.",
  does_not_add_up:
    "The payments on this one do not add up to the balances shown, so a page may be missing.",
  unreadable_pages:
    "Some of the pages were too blurry to read. A clear PDF from your banking app works best.",
  wrong_document:
    "We could not tell what kind of document this is. Please check it is a bank or credit card statement and send it again.",
  unsupported_currency:
    "Quibo can only process statements in pounds sterling. Please upload a GBP-only statement.",
  generic:
    "Something went wrong on our end while we were checking this one. Please send it again and we will take another look.",
};

/**
 * The per-file mark beside a filename: a spinner while it is still being
 * read, a tick once it has been, a warning for the two terminal failure
 * states.
 *
 * *"There should be a small loading animation next to each file being
 * analyzed by AI. Once it has been analyzed, a checkmark or something
 * similar can be shown, similar to websites like TinyPNG."* (Gabriel,
 * staging, 15 Sep 2026.)
 *
 * ⛔ THE SPINNER IS PER FILE, because reading is per file — there is no
 * fraction inside one file to report. The overall progress bar counts only
 * whole documents that have been read.
 *
 * `waiting` and `read` carry an `aria-label` naming the file, because that
 * is the one thing STATE_COPY's own text does not repeat per row (its
 * "Waiting to be read" / "Read and checked" say the state, not which file).
 * `unreadable` and `missing` render no label of their own: the mapped
 * sentence beside the mark already carries the meaning, so the icon here is
 * `aria-hidden` rather than a second announcement of the same fact.
 *
 * ⚠️ `motion-reduce:animate-none` on the spinner, because an animation with
 * no way to turn it off is an accessibility defect on its own, independent
 * of anything this task changes elsewhere.
 */
function FileStateMark({
  state,
  name,
}: {
  state: CustomerFileState;
  name: string;
}) {
  switch (state) {
    case "waiting":
    case "reading":
      return (
        <Loader2
          aria-label={`Reading ${name}`}
          className="text-muted-foreground size-4 shrink-0 animate-spin motion-reduce:animate-none"
        />
      );
    case "read":
      return (
        <Check
          aria-label={`${name} has been read`}
          className="text-primary size-4 shrink-0"
        />
      );
    case "held":
      return (
        <CircleMinus
          aria-label={`${name} is held out of this review`}
          className="text-muted-foreground size-4 shrink-0"
        />
      );
    case "unreadable":
    case "missing":
    case "needs_review":
      return (
        <TriangleAlert
          aria-hidden
          className="text-destructive size-4 shrink-0"
        />
      );
  }
}

/**
 * One file's row, shared by the bank and credit-card groups below so the two
 * cannot drift in markup — only which files reach each is different.
 */
type KeyedFile = CustomerFileView & { key: string };
type KeyedUploadBatch = {
  sortingState?: BatchSortingState;
  key: string;
  receivedAt: string | null;
  accountLabel?: string | null;
  bankAccount?: { id: string; label: string } | null;
  cardAccount?: { id: string; label: string } | null;
  accountId?: string;
  files: readonly KeyedFile[];
};
type KeyedAccountGroup = {
  key: string;
  accountLabel: string | null;
  accountId?: string;
  uploads: readonly KeyedUploadBatch[];
};

async function openPrivateDocument(
  ownership: CaseOwnership,
  fileRef: string,
): Promise<void> {
  // Open synchronously within the click so popup blockers allow the new tab. If
  // minting or auditing fails, close the temporary blank tab rather than strand it.
  const tab = window.open("about:blank", "_blank");
  if (!tab) throw new Error("popup_blocked");
  tab.opener = null;
  try {
    const response = await fetch("/api/dashboard/documents/file-url", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ownership, fileRef }),
    });
    const body = (await response.json().catch(() => null)) as {
      url?: string;
    } | null;
    if (!response.ok || !body?.url) throw new Error("unavailable");
    tab.location.replace(body.url);
  } catch (error) {
    tab.close();
    throw error;
  }
}

function groupUploadsByAccount(
  uploads: readonly KeyedUploadBatch[],
): KeyedAccountGroup[] {
  const groups = new Map<string, KeyedAccountGroup>();
  for (const upload of uploads) {
    const accountLabel = upload.accountLabel?.trim() || null;
    // Durable account IDs connect repeat uploads. Legacy unassigned batches
    // stay separate rather than guessing that two labels mean the same account.
    const key = upload.accountId
      ? `account:${upload.accountId}`
      : `upload:${upload.key}`;
    const existing = groups.get(key);
    groups.set(
      key,
      existing
        ? { ...existing, uploads: [...existing.uploads, upload] }
        : { key, accountLabel, accountId: upload.accountId, uploads: [upload] },
    );
  }
  // Order receipts within each account by their displayed upload timestamp.
  // Keep undated legacy batches last and preserve file order within each batch.
  const receivedTime = (upload: KeyedUploadBatch) => {
    const time = upload.receivedAt ? Date.parse(upload.receivedAt) : NaN;
    return Number.isFinite(time) ? time : Number.POSITIVE_INFINITY;
  };
  const chronologicalGroups = [...groups.values()].map((group) => ({
    ...group,
    uploads: [...group.uploads].sort((a, b) => {
      const left = receivedTime(a);
      const right = receivedTime(b);
      return left === right ? 0 : left - right;
    }),
  }));
  return chronologicalGroups.sort((a, b) => {
    const left = a.accountLabel ?? "";
    const right = b.accountLabel ?? "";
    if (!left) return right ? 1 : 0;
    if (!right) return -1;
    return left.localeCompare(right, "en-GB", {
      sensitivity: "base",
      numeric: true,
    });
  });
}

function monthYear(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-GB", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function fileEvidenceCopy(file: CustomerFileView): string | null {
  if (file.state !== "read" || file.paymentCount === undefined) return null;
  const payments = `${file.paymentCount} ${file.paymentCount === 1 ? "payment" : "payments"}`;
  if (!file.periodStart || !file.periodEnd) return payments;
  return `${payments} · ${monthYear(file.periodStart)} to ${monthYear(file.periodEnd)}`;
}

const SORTING_COPY: Record<ParseProgress["categorised"], string> = {
  pending: "Waiting for document reading to finish.",
  queued: "Waiting to sort the payments.",
  running: "Sorting your payments…",
  done: "Payments categorized.",
  paused: "Payment sorting is paused. Your documents are saved.",
  blocked:
    "Some documents need attention before their payments can be categorized.",
  unchained:
    "The remaining statements in this upload do not join up. Their payments have not been categorized.",
  partial: "Available payments categorized. Some documents need attention.",
  unknown: "We couldn’t check the payment sorting status. Please check again.",
};

function StatementChainHelp() {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Why do these statements not join up?"
            onClick={() => setOpen(true)}
          >
            <CircleHelp aria-hidden="true" className="size-4" />
          </Button>
        }
      />
      <TooltipContent className="block space-y-2 leading-relaxed">
        <p>
          We check that statements cover consecutive dates and that one
          statement’s closing balance matches the next opening balance. A
          missing month, overlapping dates, or a balance mismatch can stop this
          check. Setting a document aside can leave a gap.
        </p>
        <p>What you can do:</p>
        <ul className="list-disc space-y-1 pl-4">
          <li>Open the listed files and compare their dates and balances.</li>
          <li>Check that they all belong to the same bank or card account.</li>
          <li>
            Continue with your other uploads. Payments from this upload remain
            excluded.
          </li>
        </ul>
      </TooltipContent>
    </Tooltip>
  );
}

function revealStatement(file: CustomerFileView) {
  if (!file.openRef) return;
  const family = document.querySelector(
    `[data-document-family="${file.family ?? "bank"}"]`,
  );
  const trigger = family?.querySelector<HTMLButtonElement>(
    '[data-slot="collapsible-trigger"][aria-expanded="false"]',
  );
  if (trigger) flushSync(() => trigger.click());
  const row = document.getElementById(`statement-${file.openRef}`);
  if (!row) return;
  row.focus({ preventScroll: true });
  row.scrollIntoView({
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "instant"
      : "smooth",
    block: "center",
  });
}

function SortingStatus({
  progress,
  summary = true,
}: {
  progress: WatchedProgress;
  summary?: boolean;
}) {
  const state = progress.categorised;
  const onlyChainIssues =
    state === "partial" &&
    progress.uploads?.some((upload) => upload.sortingState === "unchained") &&
    !progress.uploads.some((upload) => upload.sortingState === "blocked");
  return (
    <div className={cn("space-y-2", summary && "mt-3")} role="status">
      {summary && (
        <p className="text-muted-foreground flex items-center gap-2 text-sm">
          {state === "running" ? (
            <Spinner aria-hidden="true" role="presentation" />
          ) : state === "done" ? (
            <Check
              aria-hidden="true"
              className="text-primary size-4 shrink-0"
            />
          ) : state === "partial" ||
            state === "blocked" ||
            state === "unchained" ? (
            <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
          ) : null}
          {onlyChainIssues
            ? "Available payments categorized. Some remaining statements do not join up; payments from those uploads are not included."
            : SORTING_COPY[state]}
        </p>
      )}
      {progress.uploads?.map((upload) => {
        if (upload.sortingState !== "unchained") return null;
        const remainingFiles = upload.files.filter(
          (file) => file.state === "read",
        );
        const accountLabel =
          upload.bankAccount?.label ??
          upload.cardAccount?.label ??
          upload.accountLabel;
        return (
          <div
            key={JSON.stringify([
              upload.receivedAt,
              upload.files.map((file) => file.openRef ?? file.name),
            ])}
            className="text-muted-foreground space-y-1 text-sm"
          >
            <div className="flex items-center gap-1">
              <p className="font-medium">
                {accountLabel
                  ? `${accountLabel}: statements that do not join up`
                  : "Statements that do not join up"}
              </p>
              <StatementChainHelp />
            </div>
            <ul className="list-disc space-y-1 pl-5">
              {remainingFiles.map((file, fileIndex) => (
                <li key={file.openRef ?? fileIndex} className="break-words">
                  {file.openRef ? (
                    <a
                      href={`#statement-${file.openRef}`}
                      className="rounded-sm underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={(event) => {
                        event.preventDefault();
                        revealStatement(file);
                      }}
                    >
                      {file.name}
                    </a>
                  ) : (
                    file.name
                  )}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {state === "running" &&
        progress.uploads?.some(
          (upload) => upload.sortingState === "blocked",
        ) && (
          <p className="text-muted-foreground text-sm">
            Some documents need attention. Other payments are still being
            sorted.
          </p>
        )}
    </div>
  );
}

function FileRow({
  file,
  ownership,
  holdOwnership,
  removeOwnership,
  onRestart,
  checking = false,
}: {
  file: KeyedFile;
  ownership?: CaseOwnership;
  holdOwnership?: CaseOwnership;
  removeOwnership?: CaseOwnership;
  onRestart?: () => void;
  checking?: boolean;
}) {
  const evidence = fileEvidenceCopy(file);
  const [holding, setHolding] = useState(false);
  const [holdError, setHoldError] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);

  const openFile = async () => {
    if (!ownership || !file.openRef) return;
    setOpenError(null);
    try {
      await openPrivateDocument(ownership, file.openRef);
    } catch {
      setOpenError("We could not open this document. Please try again.");
    }
  };

  const hold = async () => {
    if (!holdOwnership || !file.holdRef) return;
    setHolding(true);
    setHoldError(null);
    try {
      const response = await fetch("/api/upload/statement-files/hold", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...caseRequestBody(holdOwnership),
          fileRef: file.holdRef,
        }),
      });
      const body = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (!response.ok || !body?.ok) {
        setHoldError(body?.error ?? "We could not save that choice.");
        return;
      }
      onRestart?.();
    } catch {
      setHoldError("We could not save that choice. Please try again.");
    } finally {
      setHolding(false);
    }
  };

  return (
    <li
      id={file.openRef ? `statement-${file.openRef}` : undefined}
      tabIndex={-1}
      className={cn(
        "border-border relative flex scroll-mt-24 flex-col gap-1 border-b pb-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring last:border-b-0 last:pb-0",
        removeOwnership &&
          file.removeRef &&
          file.state !== "needs_review" &&
          "min-h-8 pr-20",
      )}
    >
      <span className="flex items-center gap-2">
        {file.processingPaused ? (
          <Pause
            aria-hidden="true"
            className="text-muted-foreground size-4 shrink-0"
          />
        ) : (
          <FileStateMark state={file.state} name={file.name} />
        )}
        {ownership && file.openRef ? (
          <button
            type="button"
            onClick={openFile}
            className="min-w-0 break-words text-sm font-medium underline-offset-4 hover:underline focus-visible:underline"
          >
            {file.name}
          </button>
        ) : (
          <span className="min-w-0 break-words text-sm font-medium">
            {file.name}
          </span>
        )}
      </span>
      {!(
        (file.state === "unreadable" || file.state === "missing") &&
        removeOwnership &&
        file.removeRef
      ) && (
        <span
          className={cn(
            "text-xs",
            file.state === "read" ||
              file.state === "waiting" ||
              file.state === "reading"
              ? "text-muted-foreground"
              : "text-destructive",
          )}
        >
          {file.automaticRetryRef
            ? "Retrying…"
            : file.processingPaused
              ? "Processing paused"
              : file.reason === "ai_response" && file.state === "unreadable"
                ? "AI response could not be processed"
                : file.validationMode === "source_pending"
                  ? "Checking statement against source"
                  : file.validationMode === "running_balances"
                    ? "Running balances verified"
                    : file.validationMode === "source_rejected"
                      ? "We couldn’t verify this statement against the PDF"
                      : STATE_COPY[file.state]}
        </span>
      )}
      {evidence && (
        <span className="text-muted-foreground text-xs">{evidence}</span>
      )}
      {openError && (
        <span className="text-destructive text-xs" role="alert">
          {openError}
        </span>
      )}
      {/* WHY, alongside the "send it again" call to action above — never in
      place of it. Only a `failed` file carries a reason; `missing` never
      does, since nothing was ever read to have a reason about. */}
      {file.reason && !removeOwnership && (
        <span className="text-muted-foreground text-xs">
          {REASON_COPY[file.reason]}
        </span>
      )}
      {(file.state === "unreadable" || file.state === "missing") &&
        removeOwnership &&
        file.removeRef && (
          <FailedDocumentReplacement
            name={file.name}
            failureKind={file.state === "missing" ? "missing" : "processing"}
            reason={file.reason ? REASON_COPY[file.reason] : undefined}
            fileRef={file.reuploadRef ?? file.removeRef}
            ownership={removeOwnership}
            onReplaced={() => onRestart?.()}
          />
        )}
      {file.state === "unreadable" && holdOwnership && file.holdRef && (
        <div className="mt-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={hold}
            disabled={holding}
          >
            {holding ? "Saving…" : "Carry on without it"}
          </Button>
          {holdError && (
            <p className="text-destructive mt-2 text-xs" role="alert">
              {holdError}
            </p>
          )}
        </div>
      )}
      {file.state !== "needs_review" && removeOwnership && file.removeRef && (
        <RemoveUploadedStatement
          ownership={removeOwnership}
          fileRef={file.removeRef}
          name={file.name}
          iconOnly
          onRefresh={onRestart}
          refreshing={checking}
          onRemoved={() => onRestart?.()}
        />
      )}
    </li>
  );
}

function UploadBatchFiles({
  groups,
  holdOwnership,
  removeOwnership,
  family,
  showAddMore,
  ownership,
  onRestart,
  checking = false,
  onUploaded,
}: {
  groups: readonly KeyedAccountGroup[];
  holdOwnership?: CaseOwnership;
  removeOwnership?: CaseOwnership;
  family: "bank" | "credit_card";
  showAddMore: boolean;
  ownership: CaseOwnership;
  onRestart: () => void;
  checking?: boolean;
  onUploaded?: () => void;
}) {
  return (
    <div className="space-y-3">
      {groups.map((group) => (
        <div
          key={group.key}
          className="border-border rounded-xl border p-4 sm:p-5"
        >
          {group.accountLabel ? (
            <h3 className="mb-3 text-base font-semibold">
              {group.accountLabel}
            </h3>
          ) : null}
          <div className="space-y-3">
            {group.uploads.map((upload) => {
              const receivedAt = formatSentDate(upload.receivedAt);
              return (
                <div key={upload.key}>
                  {receivedAt ? (
                    <p className="text-muted-foreground mb-2 text-sm">
                      {receivedAt}
                    </p>
                  ) : null}
                  {upload.sortingState && (
                    <p className="text-muted-foreground mb-2 text-xs">
                      {SORTING_COPY[upload.sortingState]}
                    </p>
                  )}
                  <ul className="space-y-2">
                    {upload.files.map((file) => (
                      <FileRow
                        key={file.key}
                        file={file}
                        ownership={ownership}
                        holdOwnership={holdOwnership}
                        removeOwnership={removeOwnership}
                        onRestart={onRestart}
                        checking={checking}
                      />
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
          {showAddMore && group.accountLabel && (
            <div className="mt-3">
              <AddMoreStatements
                ownership={ownership}
                family={family}
                accountLabel={group.accountLabel}
                accountId={group.accountId}
                onSent={onUploaded ?? onRestart}
                triggerText={
                  group.uploads.some((upload) =>
                    upload.files.some((file) => file.state === "unreadable"),
                  )
                    ? "Send the missing page"
                    : "Add more documents"
                }
              />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

type CisFileView = CisArrivalView["files"][number];
type KeyedCisFile = CisFileView & { key: string };

/**
 * A CIS file's state expressed in the marks the bank and card rows already use.
 *
 * ⚠️ THE TWO VOCABULARIES ARE GENUINELY DIFFERENT AND STAY THAT WAY. A CIS file
 * is `waiting | reading | reconciled | failed | held`; a bank file is
 * `waiting | read | unreadable | missing | held`. Collapsing them into one union
 * would either lose `reading` (which the CIS copy below distinguishes from
 * `waiting`) or invent a `missing` state CIS files cannot be in. What IS shared
 * is the ICON, because two families of document being read by two pipelines must
 * not look like two different kinds of progress to the person watching.
 *
 * `undefined` maps to `waiting` at the call site, not here: a file whose state we
 * have not read yet is waiting as far as the screen is concerned, and it is the
 * `stateReadFailed` flag — never a missing per-file state — that says we could
 * not look.
 */
const CIS_MARK_STATE: Record<
  NonNullable<CisFileView["state"]>,
  CustomerFileState
> = {
  waiting: "waiting",
  reading: "reading",
  needs_review: "needs_review",
  reconciled: "read",
  failed: "unreadable",
  held: "held",
};

/** What each CIS state says in words, under the file's own name. */
const CIS_STATE_COPY: Record<NonNullable<CisFileView["state"]>, string> = {
  waiting: "Waiting to be read",
  reading: "Reading this statement",
  needs_review:
    "Reading was interrupted. Quibo needs to check this file before trying again.",
  reconciled: "Read and checked",
  failed: "We could not check this statement. Please send it again below.",
  held: "Held out of this review at your request",
};

/**
 * One CIS statement's row, deliberately the same shape as `FileRow` above:
 * mark, name, then a line of state copy.
 *
 * ⛔ NO HOLD CONTROL, AND THAT IS NOT AN OVERSIGHT. `FileRow`'s "Carry on
 * without it" needs a `holdRef`, which only the bank pipeline mints
 * (`/api/upload/statement-files/hold` resolves a batch and a file index). CIS
 * statements are not in a batch, so there is nothing for that route to resolve;
 * offering the button would be offering an action that cannot be carried out.
 */
function CisFileRow({
  file,
  ownership,
  removeOwnership,
  onRestart,
  checking = false,
}: {
  file: KeyedCisFile;
  ownership?: CaseOwnership;
  removeOwnership?: CaseOwnership;
  onRestart?: () => void;
  checking?: boolean;
}) {
  const state = file.state ?? "waiting";
  const [openError, setOpenError] = useState(false);
  const openFile = async () => {
    if (!ownership || !file.openRef) return;
    try {
      await openPrivateDocument(ownership, file.openRef);
    } catch {
      setOpenError(true);
    }
  };
  return (
    <li
      className={cn(
        "border-border relative flex flex-col gap-1 border-b pb-2 last:border-b-0 last:pb-0",
        removeOwnership &&
          file.removeRef &&
          state !== "needs_review" &&
          "min-h-8 pr-20",
      )}
    >
      <span className="flex items-center gap-2">
        <FileStateMark state={CIS_MARK_STATE[state]} name={file.name} />
        {ownership && file.openRef ? (
          <button
            type="button"
            onClick={openFile}
            className="min-w-0 break-words text-sm font-medium underline-offset-4 hover:underline focus-visible:underline"
          >
            {file.name}
          </button>
        ) : (
          <span className="min-w-0 break-words text-sm font-medium">
            {file.name}
          </span>
        )}
      </span>
      {openError && (
        <span className="text-destructive text-xs" role="alert">
          We could not open this document. Please try again.
        </span>
      )}
      {!(state === "failed" && removeOwnership && file.removeRef) && (
        <span
          className={cn(
            "text-xs",
            state === "failed" || state === "needs_review"
              ? "text-destructive"
              : "text-muted-foreground",
          )}
          // Announced while it changes, matching the bank rows' own live region.
          role={state === "reading" ? "status" : undefined}
        >
          {file.automaticRetryRef ? "Retrying…" : CIS_STATE_COPY[state]}
        </span>
      )}
      {state === "failed" && removeOwnership && file.removeRef && (
        <FailedDocumentReplacement
          name={file.name}
          failureKind="processing"
          fileRef={file.reuploadRef ?? file.removeRef}
          ownership={removeOwnership}
          onReplaced={() => onRestart?.()}
        />
      )}
      {state !== "needs_review" && removeOwnership && file.removeRef && (
        <RemoveUploadedStatement
          ownership={removeOwnership}
          fileRef={file.removeRef}
          name={file.name}
          iconOnly
          onRefresh={onRestart}
          refreshing={checking}
          onRemoved={() => onRestart?.()}
        />
      )}
    </li>
  );
}

/**
 * Shared family stack: bank accounts, credit cards, then CIS. Editable mounts
 * retain empty sections so a missing document family can be added in place.
 * Read-only mounts show only families we actually hold.
 */
function DocumentFamilyGroups({
  uploads,
  cisRows,
  cis,
  cisSent,
  ownership,
  showAddMore,
  familiesDefaultOpen,
  emptyUploadersOpen = false,
  onRestart,
  checking = false,
  onUploaded,
  holdOwnership,
  allowRemoval = false,
}: {
  uploads: readonly KeyedUploadBatch[];
  cisRows: readonly KeyedCisFile[];
  cis: CisArrivalView | null;
  cisSent: string | null;
  ownership: CaseOwnership;
  showAddMore: boolean;
  familiesDefaultOpen: boolean;
  emptyUploadersOpen?: boolean;
  onRestart: () => void;
  checking?: boolean;
  onUploaded?: () => void;
  /** Present only where the hold action is wanted — the review step. */
  holdOwnership?: CaseOwnership;
  /** Only the Documents step permits corrections before authorisation. */
  allowRemoval?: boolean;
}) {
  const bankUploads = uploads
    .map((upload) => ({
      ...upload,
      accountId: upload.bankAccount?.id,
      accountLabel: upload.bankAccount?.label ?? upload.accountLabel,
      files: upload.files.filter((file) => (file.family ?? "bank") === "bank"),
    }))
    .filter((upload) => upload.files.length > 0);
  const cardUploads = uploads
    .map((upload) => ({
      ...upload,
      accountId: upload.cardAccount?.id,
      accountLabel: upload.cardAccount?.label ?? upload.accountLabel,
      files: upload.files.filter((file) => file.family === "credit_card"),
    }))
    .filter((upload) => upload.files.length > 0);
  const bankGroups = groupUploadsByAccount(bankUploads);
  const cardGroups = groupUploadsByAccount(cardUploads);
  const bankRows = bankGroups.flatMap((group) =>
    group.uploads.flatMap((upload) => upload.files),
  );
  const cardRows = cardGroups.flatMap((group) =>
    group.uploads.flatMap((upload) => upload.files),
  );

  // Empty families and CIS need no second disclosure inside the family toggle.
  const bankUploader = (
    <AddMoreStatements
      ownership={ownership}
      inline={emptyUploadersOpen && bankRows.length === 0}
      family="bank"
      newAccount
      triggerText={
        bankRows.length ? "Add another bank account" : "Add a bank account"
      }
      onSent={onUploaded ?? onRestart}
    />
  );
  const cisUploader = (
    <AddMoreStatements
      ownership={ownership}
      inline={emptyUploadersOpen}
      family="cis"
      onSent={onUploaded ?? onRestart}
      triggerText={
        cisRows.some((file) => file.state === "failed")
          ? "Send it again"
          : cis
            ? "Add more documents"
            : "Add CIS statements"
      }
    />
  );
  const cardUploader = (
    <AddMoreStatements
      ownership={ownership}
      inline={emptyUploadersOpen && cardRows.length === 0}
      family="credit_card"
      newAccount
      triggerText={
        cardRows.length ? "Add another credit card" : "Add a credit card"
      }
      onSent={onUploaded ?? onRestart}
    />
  );

  return (
    <div className="mt-4 space-y-4">
      {(bankRows.length > 0 || showAddMore) && (
        <DocumentFamilyGroup
          documentFamily="bank"
          title="Bank statements"
          count={bankRows.length}
          defaultOpen={emptyUploadersOpen || familiesDefaultOpen}
          trailing={showAddMore ? bankUploader : undefined}
        >
          {/* One guide entry point for the family, including cases with several accounts. */}
          <div className="mb-3">
            <BankStatementExportHelp />
          </div>
          <UploadBatchFiles
            groups={bankGroups}
            holdOwnership={holdOwnership}
            removeOwnership={allowRemoval ? ownership : undefined}
            family="bank"
            showAddMore={showAddMore}
            ownership={ownership}
            onRestart={onRestart}
            checking={checking}
            onUploaded={onUploaded}
          />
        </DocumentFamilyGroup>
      )}

      {(cis || showAddMore) && (
        // ⚠️ `count={… || undefined}`, NOT the bare count. `cis.files.length` is
        // exactly 0 in the state just below, where the row proved the arrival
        // but the storage listing did not answer — the reassurance "We've got
        // your CIS statements" would otherwise sit under a heading reading
        // "CIS statements (0)", contradicting it.
        <DocumentFamilyGroup
          title="CIS statements"
          count={cisRows.length || undefined}
          defaultOpen={familiesDefaultOpen}
          trailing={showAddMore ? cisUploader : undefined}
        >
          {cisRows.length > 0 ? (
            <div className="space-y-3">
              {(cis?.uploads?.length
                ? cis.uploads
                : [{ receivedAt: cis?.receivedAt ?? null, files: cisRows }]
              ).map((upload) => (
                <div
                  key={
                    upload.receivedAt ??
                    upload.files
                      .map((file) => file.openRef ?? file.name)
                      .join(":")
                  }
                >
                  {formatSentDate(upload.receivedAt) && (
                    <p className="text-muted-foreground mb-2 text-sm">
                      {formatSentDate(upload.receivedAt)}
                    </p>
                  )}
                  <ul className="space-y-2">
                    {upload.files.map((file) => (
                      <CisFileRow
                        key={file.reuploadRef ?? file.openRef ?? file.name}
                        file={{ ...file, key: file.openRef ?? file.name }}
                        ownership={ownership}
                        removeOwnership={allowRemoval ? ownership : undefined}
                        onRestart={onRestart}
                        checking={checking}
                      />
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ) : cis ? (
            // The row proved the arrival and the storage listing did not
            // answer. Naming nothing is right; saying nothing would read as
            // "we never got them", which is the failure this exists to remove.
            <p className="text-muted-foreground text-sm">
              We’ve got your CIS statements{cisSent ? `. ${cisSent}` : "."}
            </p>
          ) : (
            <p className="text-muted-foreground text-sm">
              Upload the CIS statements your contractors gave you.
            </p>
          )}
        </DocumentFamilyGroup>
      )}
      {(cardRows.length > 0 || showAddMore) && (
        <DocumentFamilyGroup
          documentFamily="credit_card"
          title="Credit card statements"
          count={cardRows.length}
          defaultOpen={familiesDefaultOpen}
          trailing={showAddMore ? cardUploader : undefined}
        >
          <UploadBatchFiles
            groups={cardGroups}
            holdOwnership={holdOwnership}
            removeOwnership={allowRemoval ? ownership : undefined}
            family="credit_card"
            showAddMore={showAddMore}
            ownership={ownership}
            onRestart={onRestart}
            checking={checking}
            onUploaded={onUploaded}
          />
        </DocumentFamilyGroup>
      )}
    </div>
  );
}

/**
 * "How far have you got with my statements?" — the watched per-file list.
 *
 * ---------------------------------------------------------------------------
 * THIS IS WHERE THE PRODUCT'S CLAIM LANDS, NOT A PROGRESS WIDGET.
 * ---------------------------------------------------------------------------
 * The subbie reviews their spending as question cards, not as a line-level table, so
 * they never see the underlying transactions — which means the "AI did this for you"
 * transparency has to be carried here, in real figures: files read, payments found,
 * merchants grouped. The sub-line is also the AI disclosure itself. The consent tick
 * box at upload says only "so we can store and check your statements"; this is where
 * a subbie is told that an AI reads them, and that the check is theirs.
 *
 * AI Review shows a rounded percentage of whole documents read. A file is unparsed
 * or parsed; there is no fraction inside one to report. Sorting has its own status
 * and is not part of the parsing percentage.
 *
 * ⛔ NO "KEEP THIS TAB OPEN". The pipeline is entirely server-side —
 * `kickOffStatementPipeline` is awaited inside the upload route and every later hop
 * is a server-to-server POST — so closing the tab changes nothing, and a warning
 * would state a dependency that does not exist. Polling is how this SCREEN learns
 * what happened, not how the work gets done.
 *
 * ⛔ NO TIMEFRAME FOR OUR TURNAROUND. `CASE_RESPONSE_TIME` is null until
 * somebody sets one, and nothing here may invent a "we'll come back to you in
 * N days" on top of that.
 *
 * ⚠️ THE AI'S OWN RUNNING TIME IS A DIFFERENT CLAIM AND IS NOW QUOTED (22 Sep
 * 2026, Gabriel). `ParseTimeEstimate` says roughly how long the READ takes,
 * from `PARSE_SECONDS_PER_STATEMENT`, which is measured over parses that
 * actually ran rather than chosen. A machine we operate is ours to describe;
 * our own response time is not. Do not collapse the two back into one rule.
 *
 * IT RENDERS NOTHING ON EVERY FAILURE, for the reason `loadCaseArtefacts` gives: an
 * empty list reads as "nothing has happened", which to someone whose statements were
 * read last week says we lost them. Absent is strictly better.
 */
/**
 * Both callers provide an ownership proof. The token prop remains compatible
 * with existing private-link mounts; account mounts pass the session proof.
 */
export type ParseProgressCredential =
  | { token: string; ownership?: never }
  | { ownership: CaseOwnership; token?: never };

/** Destination and display options for a parsed-document progress list. */
type ParseProgressNext = {
  /** Authorised documents stay readable but cannot be removed or supplemented. */
  allowEdits?: boolean;
  nextHref?: string | null;
  /** Explain the manual status check on the Questions page. */
  explainCheckAgain?: boolean;
  /** The authenticated server page proved there were no uploads. */
  initiallyEmpty?: boolean;
  /** Tax year for coverage on review surfaces; hidden on Documents. */
  taxYear?: string | null;
  /** Where a customer can replace a blocked bank or card document. */
  documentUploadHref?: string;
  /** The review route gets the full three-band destination; other mounts stay compact. */
  presentation?: "compact" | "destination" | "documents";
  /** Poll for parsing and show only its time estimate alongside van setup. */
  statusOnly?: boolean;
  /** Keep the manager visible during van setup, but withhold onward navigation. */
  showSorting?: boolean;
  /**
   * Whether the CIS section renders at all. Defaults to `true`.
   *
   * *"On the Bank documents page, please hide the CIS statements that were
   * sent in the previous step. These should appear again in the AI Review
   * and Questions steps."* (Gabriel, staging, 15 Sep 2026.)
   *
   * `false` on the bank-documents mount ONLY: the CIS section repeats a list
   * the subbie already completed on the step before, above the very form
   * they are trying to use there. Every other mount wants it, because those
   * are the steps where the subbie is looking at everything we hold —
   * neither the component's own CIS rendering nor `progress.cis` itself
   * changes; this only decides whether that section is drawn HERE.
   */
  showCis?: boolean;
  /**
   * Whether this list's own `BlockedDocumentsNotice` mount renders. Defaults
   * to `true`.
   *
   * `false` on the questions-step mount ONLY (FIX 3, 15 Sep 2026): that page
   * already renders its OWN copy of this notice, built from
   * `loaded.blockedFamilies` — the same `assessBatchForGrouping` verdict the
   * confirmation cards themselves are built from. This mount's own notice
   * would instead read `progress.blockedFamilies` off a SEPARATE poll
   * response, so the two could name a different blocked family on the same
   * screen — worse than either notice alone, since the whole point of the
   * disclosure is to be trusted. One notice, one source of truth; every
   * other mount (cis, bank, review) has no sibling notice of its own, so they
   * keep the default.
   */
  showBlocked?: boolean;
  /** Enables the shared inline upload manager on Documents and AI Review. */
  showAddMore?: boolean;
  /** Document families start closed on every step; an explicit override remains available. */
  familiesDefaultOpen?: boolean;
};

/**
 * "Sent 10 September 2026", or nothing when the marker carried no usable time.
 *
 * The wording matches `CaseDocuments` on the signed-in dashboard deliberately: the
 * two surfaces describe the same documents, and a subbie may well see both.
 */
function formatSentDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return `Sent ${date.toLocaleString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "Europe/London",
  })}`;
}

/** Only document reading, independent of transaction sorting. */
function documentsAwaitingRead(p: WatchedProgress): boolean {
  return (
    p.files.some(
      (file) => file.state === "waiting" || file.state === "reading",
    ) ||
    (!p.cis?.stateReadFailed &&
      (p.cis?.files ?? []).some(
        (file) => file.state === "waiting" || file.state === "reading",
      ))
  );
}

/** Keep polling through sorting after document reading completes. */
function outstanding(p: WatchedProgress | null): boolean {
  return (
    !!p &&
    (documentsAwaitingRead(p) ||
      p.categorised === "running" ||
      p.categorised === "queued" ||
      p.categorised === "paused")
  );
}

/**
 * Roughly how long the AI will be, shown only while it is still working.
 *
 * Aaron asked for "an indication of how long" on 3 Jul 2026. The half of that
 * question about OUR turnaround stays unanswered on purpose (`CASE_RESPONSE_TIME`
 * is null and quoting a made-up one would commit him to it); this half is a
 * machine we run, measured over real parses, so it is answerable and now
 * answered.
 *
 * The reading estimate becomes a checked completion card once reading finishes.
 * Sorting can still be running and keeps its own status and the poll loop alive.
 * Durable processing pauses remain visible even when only sorting is paused.
 *
 * The estimate is derived from batch size, not progress within a file.
 */
function ParseTimeEstimate({
  progress,
  className,
  large = false,
  heading = false,
  sorting = false,
}: {
  progress: WatchedProgress;
  className?: string;
  large?: boolean;
  heading?: boolean;
  sorting?: boolean;
}) {
  const Title = heading ? "h2" : "p";
  const titleClassName = cn(
    "text-foreground font-semibold",
    heading && "text-xl",
  );

  if (progress.processingPauses?.length) {
    const reasons = new Set(
      progress.processingPauses.map((pause) => pause.reason),
    );
    const budgetHold = reasons.has("budget_hold");
    const providerHold = reasons.has("provider_hold");
    const capacityWait = reasons.has("waiting_capacity");
    const needsAttention = progress.processingPauses.some(
      (pause) => !pause.retryAt,
    );
    const retryTimes = progress.processingPauses.flatMap((pause) =>
      pause.retryAt ? [Date.parse(pause.retryAt)] : [],
    );
    const retryAt = retryTimes.length
      ? new Date(Math.min(...retryTimes))
      : null;
    return (
      <div role="status" className={cn("text-muted-foreground", className)}>
        <Title className={titleClassName}>
          {budgetHold
            ? "Document processing is on a budget hold"
            : providerHold
              ? "Our processing provider is unavailable"
              : capacityWait
                ? "Documents are waiting for processing capacity"
                : "Some document processing is paused"}
        </Title>
        <p className="mt-1 text-sm leading-relaxed">
          Your documents are saved.{" "}
          {budgetHold
            ? "Our processing budget has been reached. We will retry automatically when the rolling budget allows."
            : providerHold
              ? "We will retry automatically after the provider cool-down."
              : needsAttention
                ? "Some statements need a processing check before we can continue."
                : retryAt && retryAt.getTime() > Date.now()
                  ? `We will retry automatically after ${retryAt.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}.`
                  : "They are waiting for processing capacity. We will retry automatically."}{" "}
          You can continue answering questions while you wait.
        </p>
      </div>
    );
  }

  if (progress.cis?.stateReadFailed && heading) {
    return (
      <div role="status" className={cn("text-muted-foreground", className)}>
        <Title className={titleClassName}>Document status unavailable</Title>
        <p className="mt-1 text-sm leading-relaxed">
          We couldn’t load the CIS document status. Your documents are saved.
        </p>
      </div>
    );
  }
  if (progress.total === 0 || progress.cis?.stateReadFailed) return null;
  const readingComplete = !documentsAwaitingRead(progress);
  const checkingSource =
    progress.files.some((file) => file.validationMode === "source_pending") &&
    progress.files.every(
      (file) =>
        !["waiting", "reading"].includes(file.state) ||
        file.validationMode === "source_pending",
    ) &&
    !(progress.cis?.files ?? []).some(
      (file) => file.state === "waiting" || file.state === "reading",
    );
  let title = readingComplete
    ? "Document reading complete"
    : checkingSource
      ? "Checking statements against source"
      : "Our AI is parsing your documents";
  let copy = readingComplete
    ? progress.read === progress.total
      ? "All your statements have been read and checked."
      : `${progress.read} of ${progress.total} statements read and checked. See the document statuses below for anything that needs attention.`
    : checkingSource
      ? "Comparing the saved transactions with your PDF and checking running balances."
      : parseTimeEstimateCopy(progress.total);
  // The bar measures parsing only; the heading follows the subsequent sorting stage.
  if (sorting && (readingComplete || progress.categorised === "paused")) {
    if (progress.categorised === "running") {
      title = "Categorizing your payments";
      copy = "Grouping your payments for you to review.";
    } else if (progress.categorised === "queued") {
      title = "Preparing to categorize payments";
      copy = "Your payments are waiting to be categorized.";
    } else if (progress.categorised === "paused") {
      title = "Payment sorting is paused";
      copy =
        "Your documents are saved. Check the document statuses below for anything that needs attention.";
    } else if (progress.categorised === "done") {
      // Failed or excluded files must not inherit an all-statements success claim.
      if (progress.read === progress.total) {
        title = "Documents processed";
        copy =
          "Your statements have been read and checked, and your payments categorized.";
      } else {
        copy = `${progress.read} of ${progress.total} statements read and checked. Available payments have been categorized. See the document statuses below for details.`;
      }
    }
  }
  if (!copy) return null;

  if (large) {
    return (
      <div
        className={cn(
          "text-muted-foreground flex items-center gap-4",
          className,
        )}
        role="status"
      >
        {/* Review communicates parsing progress through the percentage bar. */}
        {readingComplete && !heading && (
          <Check aria-hidden="true" className="text-primary size-5 shrink-0" />
        )}
        {!readingComplete && !heading && (
          <Spinner
            aria-hidden="true"
            role="presentation"
            className="size-5 shrink-0"
          />
        )}
        <div className="min-w-0 flex-1">
          <Title className={titleClassName}>{title}</Title>
          <p className="mt-1 text-sm leading-relaxed">{copy}</p>
        </div>
      </div>
    );
  }

  return (
    <p
      className={cn(
        "text-muted-foreground flex items-center gap-2 text-sm",
        className,
      )}
      role="status"
    >
      {readingComplete ? (
        <Check aria-hidden="true" className="text-primary size-4 shrink-0" />
      ) : (
        <Spinner aria-hidden="true" role="presentation" />
      )}
      {copy}
    </p>
  );
}

/** Every manual check refreshes the shared status poll, across all documents. */
function CheckAgainButton({
  checking,
  onClick,
  className,
}: {
  checking: boolean;
  onClick: () => void;
  className?: string;
}) {
  const tooltipId = useId();
  return (
    <Tooltip>
      <TooltipTrigger
        data-slot="button"
        aria-describedby={tooltipId}
        render={
          <Button
            type="button"
            variant="outline"
            className={className}
            onClick={onClick}
            disabled={checking}
          >
            {checking ? "Checking…" : "Check again"}
          </Button>
        }
      />
      <TooltipContent id={tooltipId} role="tooltip">
        Refresh the status of all your uploaded documents and try to resume any
        stalled bank or card processing.
      </TooltipContent>
    </Tooltip>
  );
}

function AiReviewProgressCard({
  progress,
  nextHref,
  canContinue = true,
  showSorting,
  checking,
  onRestart,
  showCheckAgain = true,
}: {
  progress: WatchedProgress;
  nextHref?: string | null;
  canContinue?: boolean;
  showSorting: boolean;
  checking: boolean;
  onRestart: () => void;
  showCheckAgain?: boolean;
}) {
  const requirementsId = useId();
  const [showRequirements, setShowRequirements] = useState(false);
  const ready = progress.reviewComplete === true && canContinue;
  const requirements = documentRequirements(progress);
  useEffect(() => {
    if (ready) setShowRequirements(false);
  }, [ready]);
  const showSortingDetails = showSorting && progress.total > 0;
  const reading = documentsAwaitingRead(progress);
  const paused =
    !!progress.processingPauses?.length || progress.categorised === "paused";
  const active =
    !paused &&
    !progress.cis?.stateReadFailed &&
    (reading ||
      (showSortingDetails &&
        (progress.categorised === "running" ||
          progress.categorised === "queued")));
  const needsAttention =
    progress.cis?.stateReadFailed ||
    (!reading && progress.read < progress.total) ||
    ["blocked", "unchained", "partial", "unknown"].includes(
      progress.categorised,
    );
  const issue = documentProcessingIssue(progress, reading);
  const issueInHeader = issue !== null && !active && !paused;
  // The header covers active stages and completion; retain separate chain warnings and totals.
  const sortingSummary = !(
    issue !== null ||
    (reading && progress.categorised === "pending") ||
    ["running", "queued", "paused"].includes(progress.categorised) ||
    (!reading && progress.categorised === "done")
  );
  const sortingDetails =
    showSortingDetails &&
    (sortingSummary ||
      progress.categorised === "done" ||
      progress.categorised === "partial" ||
      progress.restarted ||
      progress.uploads?.some((upload) => upload.sortingState === "unchained"));
  // Reading progress stays separate from the later payment-sorting stage.
  const percentage =
    progress.total > 0
      ? Math.round((progress.read / progress.total) * 100)
      : null;
  return (
    <div
      id="ai-review"
      tabIndex={-1}
      data-slot="ai-review-progress"
      className="border-border bg-card rounded-xl border p-5 sm:p-6"
    >
      {/* Inspired by Studio spinner-09: compact status, contextual action, then progress. */}
      <Item className="gap-3 border-0 p-0">
        {!issueInHeader && (
          <ItemMedia
            variant="icon"
            className={cn(
              "size-10 rounded-lg [&_svg]:size-5",
              active || !needsAttention
                ? "bg-primary/10 text-primary"
                : "bg-muted text-muted-foreground",
            )}
          >
            {paused ? (
              <Pause aria-hidden="true" />
            ) : active ? (
              <Spinner
                aria-hidden="true"
                role="presentation"
                className="motion-reduce:animate-none"
              />
            ) : needsAttention ? (
              <TriangleAlert aria-hidden="true" />
            ) : (
              <Check aria-hidden="true" />
            )}
          </ItemMedia>
        )}
        <ItemContent className="min-w-0">
          {issueInHeader ? (
            <DocumentProcessingAlert issue={issue} />
          ) : (
            <ParseTimeEstimate
              progress={progress}
              large
              heading
              sorting={showSortingDetails}
              className="[&_h2]:text-base [&_p]:mt-1"
            />
          )}
        </ItemContent>
        {showCheckAgain && outstanding(progress) && (
          <ItemActions className="self-start">
            <CheckAgainButton
              checking={checking}
              onClick={onRestart}
              className="h-8 px-3 text-xs"
            />
          </ItemActions>
        )}
      </Item>
      {issue && !issueInHeader && (
        <DocumentProcessingAlert issue={issue} className="mt-4" />
      )}
      {percentage !== null && !progress.cis?.stateReadFailed && (
        <Progress
          value={percentage}
          aria-label="Document parsing progress"
          aria-valuetext={`${progress.read} of ${progress.total} documents parsed (${percentage}%)`}
          className="mt-4 gap-2"
        >
          <span className="text-muted-foreground text-xs font-normal">
            {progress.read} of {progress.total} documents parsed
          </span>
          <ProgressValue className="text-xs" />
        </Progress>
      )}
      {sortingDetails && (
        <div className="mt-4">
          <SortingStatus progress={progress} summary={sortingSummary} />
          {(progress.categorised === "done" ||
            progress.categorised === "partial") && (
            <>
              {(progress.sorting?.length ?? 0) > 0 && (
                <ul
                  className="mt-3 divide-y divide-border text-sm"
                  aria-label="Sorting totals"
                >
                  {progress.sorting.map((item) => (
                    <li
                      key={item.key}
                      className="flex items-start justify-between gap-4 py-2.5"
                    >
                      <span className="min-w-0 font-medium">{item.label}</span>
                      <span className="shrink-0 text-muted-foreground tabular-nums">
                        {item.payments}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {/* ⚠️ NO LONGER "across {read} statements" (21 Sep 2026). `read`
                now counts CIS statements too, and CIS statements produce no
                spend lines at all — so that phrasing would have attributed
                bank and card payments to a total including documents that
                contributed none of them. The count was redundant anyway: the
                per-family lists above already say what was read. */}
              <p className="mt-4 text-sm font-medium" role="status">
                We read {progress.spendLines} payments. {progress.merchants}{" "}
                {progress.merchants === 1 ? "thing needs" : "things need"} a
                decision from you.
              </p>
            </>
          )}
          {progress.restarted && (
            <p className="text-muted-foreground mt-4 text-sm" role="status">
              This was taking longer than usual, so we’ve just picked it back
              up.
            </p>
          )}
        </div>
      )}
      {nextHref && (
        <div
          data-slot="processing-actions"
          className="border-border mt-5 flex flex-wrap items-center gap-3 border-t pt-4"
        >
          {nextHref &&
            (ready ? (
              <Button
                className="w-full sm:w-auto"
                render={<a href={nextHref} />}
              >
                Continue to Questions
              </Button>
            ) : (
              // aria-disabled keeps the blocked action focusable and clickable
              // so mouse, touch and keyboard users can ask why it is unavailable.
              <Button
                type="button"
                aria-disabled="true"
                aria-describedby={showRequirements ? requirementsId : undefined}
                className="w-full opacity-50 sm:w-auto"
                onClick={() => setShowRequirements(true)}
              >
                Continue to Questions
              </Button>
            ))}
        </div>
      )}
      {nextHref && showRequirements && !ready && (
        <Alert
          id={requirementsId}
          variant={issue ? "destructive" : "default"}
          className={cn(
            "mt-3",
            issue && "border-destructive/20 bg-destructive/5 p-4",
          )}
          role="status"
          aria-label="Requirements to continue to Questions"
        >
          <TriangleAlert aria-hidden="true" />
          <AlertTitle>Before you continue to Questions:</AlertTitle>
          <AlertDescription className="space-y-2">
            <ul className="list-disc space-y-1 pl-5">
              {requirements.map((requirement) => (
                <li key={requirement} className="break-words">
                  {requirement}
                </li>
              ))}
            </ul>
            {!showCheckAgain && (
              <CheckAgainButton checking={checking} onClick={onRestart} />
            )}
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}

function ReviewDestination({
  progress,
  ownership,
  uploads,
  cisRows,
  cis,
  cisSent,
  showBlocked,
  showAddMore,
  familiesDefaultOpen,
  documentUploadHref,
  onRestart,
  checking = false,
  onUploaded,
  documentsStep = false,
  allowEdits = true,
}: {
  progress: WatchedProgress;
  ownership: CaseOwnership;
  uploads: readonly KeyedUploadBatch[];
  cisRows: readonly KeyedCisFile[];
  cis: CisArrivalView | null;
  cisSent: string | null;
  showBlocked: boolean;
  showAddMore: boolean;
  familiesDefaultOpen: boolean;
  documentUploadHref: string;
  onRestart: () => void;
  checking?: boolean;
  onUploaded?: () => void;
  documentsStep?: boolean;
  allowEdits?: boolean;
}) {
  return (
    <section
      data-slot="parse-destination"
      aria-label="Reading your statements"
      className="space-y-4"
    >
      <div className="border-border bg-card rounded-2xl border p-5 sm:p-6">
        <h2 className="text-xl font-semibold">Your documents</h2>
        <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
          Our AI reads every statement you send. You check its work before
          anything goes on your return.
        </p>
        <p className="text-muted-foreground mt-2 text-sm">PDF files only.</p>
        {progress.total > 0 && (
          <p className="mt-3 text-sm font-medium">
            {progress.read} of {progress.total} statements read
          </p>
        )}
        <DocumentFamilyGroups
          uploads={uploads}
          cisRows={cisRows}
          cis={cis}
          cisSent={cisSent}
          ownership={ownership}
          showAddMore={showAddMore}
          familiesDefaultOpen={familiesDefaultOpen}
          emptyUploadersOpen={documentsStep}
          allowRemoval={documentsStep && allowEdits}
          onRestart={onRestart}
          checking={checking}
          onUploaded={onUploaded}
          // The review step is where the hold action belongs: it is the screen
          // that shows a subbie a file we could not read.
          holdOwnership={ownership}
        />
        {/* ⛔ MOVED HERE WHEN THE "Checking it adds up" CARD WENT (22 Sep
            2026), NOT DROPPED WITH IT. The card was removed as explanation a
            subbie did not ask for, but this notice is the only thing on the
            screen that names a document we could not use. Deleting it with
            its container would have turned a reported failure into a silent
            one, which is the opposite of what removing the card was for.

            `?? []`, not a bare read: a tab left open across a deploy polls the
            OLD route shape until it next reloads. */}
        {showBlocked && (
          <div className="mt-4">
            <BlockedDocumentsNotice
              blockedFamilies={progress.blockedFamilies ?? []}
              reviewHref={documentUploadHref}
            />
          </div>
        )}
      </div>
    </section>
  );
}

/** Shared document manager; the proof changes, the processing experience does not. */
export function ParseProgressList(
  props: ParseProgressCredential & ParseProgressNext,
) {
  const ownership: CaseOwnership = props.ownership ?? {
    kind: "token",
    token: props.token,
  };
  return <OwnedParseProgressList {...props} ownership={ownership} />;
}

function OwnedParseProgressList(
  props: { ownership: CaseOwnership } & ParseProgressNext,
) {
  const video = useJourneyVideo();
  const videoControls = useRef(video);
  videoControls.current = video;
  // Only a successful upload arms playback; a later receipt confirms both families.
  const walkthroughPending = useRef(false);
  // Empty UI comes from the authenticated server page, not an API response that
  // would distinguish an unused valid token from an unknown one.
  const emptyProgress: WatchedProgress = {
    files: [],
    uploads: [],
    read: 0,
    total: 0,
    spendLines: 0,
    merchants: 0,
    sorting: [],
    categorised: "pending",
    blockedFamilies: [],
    cis: null,
    restarted: false,
  };
  const router = useRouter();
  const refreshNavigation = useRef(router.refresh);
  refreshNavigation.current = router.refresh;
  const lastCompletion = useRef<boolean | undefined>(undefined);
  const canShowEmpty = useRef(props.initiallyEmpty === true);
  const [rawProgress, setProgress] = useState<WatchedProgress | null>(
    props.initiallyEmpty ? emptyProgress : null,
  );
  /** True between pressing "Check again" and that request answering. */
  const [checking, setChecking] = useState(false);
  const [checkMessage, setCheckMessage] = useState<string | null>(null);
  const manualCheckPending = useRef(false);
  const [loaded, setLoaded] = useState(false);
  /**
   * "Check again", as a handle on the RUNNING poll loop rather than a second fetch
   * path beside it. The effect publishes a closure here that clears the pending
   * timer, resets the `polls` ceiling and ticks immediately.
   *
   * A ref and not an effect dependency: an unused dep is what Biome's
   * useExhaustiveDependencies calls out, and re-running the whole effect to make one
   * request would tear down and rebuild a loop that is working.
   */
  const restartRef = useRef<(() => void) | null>(null);

  // Destructured to a PRIMITIVE before the effect, never passed as the props
  // object: a `{ token }` literal would be a new reference on every render and
  // would restart the poll loop continuously.
  const {
    ownership,
    nextHref,
    presentation = "compact",
    statusOnly = false,
    showSorting = true,
    showCis = true,
    showBlocked = true,
    showAddMore = false,
    allowEdits = true,
    // Customers expand only the document families they want to inspect.
    familiesDefaultOpen = false,
    taxYear = null,
    documentUploadHref = caseStationHref(ownership, "documents"),
    explainCheckAgain = false,
  } = props;

  const progress = useDocumentRecovery(
    rawProgress,
    ownership,
    () => restartRef.current?.(),
    allowEdits,
  );
  const requestBody = JSON.stringify({
    ...caseRequestBody(ownership),
    ...(allowEdits ? {} : { automaticRecovery: false }),
  });
  useEffect(() => {
    let canceled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let polls = 0;

    const tick = async () => {
      polls += 1;
      let checked = false;
      try {
        const response = await fetch("/api/upload/parse-status", {
          method: "POST",
          headers: { "content-type": "application/json" },
          // IN THE BODY, NEVER THE URL: a token in a query string would land in
          // edge logs and in the document URL's neighbourhood for no gain.
          body: requestBody,
        });
        if (!response.ok) return;
        checked = true;
        const body = (await response.json()) as {
          progress?: WatchedProgress | null;
        };
        if (canceled) return;

        const next = body?.progress ?? null;
        if (
          walkthroughPending.current &&
          next?.files.some((file) => (file.family ?? "bank") === "bank") &&
          ((next.cis?.files.length ?? 0) > 0 || next.cis?.receivedAt)
        ) {
          walkthroughPending.current = false;
          videoControls.current?.afterUpload();
        }
        if (next && lastCompletion.current !== next.reviewComplete) {
          const changed = lastCompletion.current !== undefined;
          lastCompletion.current = next.reviewComplete;
          // Refresh server navigation while preserving any upload drafts.
          if (changed) refreshNavigation.current();
        }
        setProgress(
          next ??
            (canShowEmpty.current
              ? {
                  files: [],
                  uploads: [],
                  read: 0,
                  total: 0,
                  spendLines: 0,
                  merchants: 0,
                  sorting: [],
                  categorised: "pending",
                  blockedFamilies: [],
                  cis: null,
                  restarted: false,
                }
              : null),
        );
        if (next) canShowEmpty.current = false;

        // Only while something is still outstanding. A finished batch stops the
        // poll on its own, so a subbie who leaves the page open costs nothing.
        if (outstanding(next) || next?.reviewComplete === false) {
          const retryTimes = (next?.processingPauses ?? []).flatMap((pause) =>
            pause.retryAt && Date.parse(pause.retryAt) > Date.now()
              ? [Date.parse(pause.retryAt)]
              : [],
          );
          const onlyPausedFiles =
            next?.categorised !== "running" &&
            next?.files.every(
              (file) => file.state !== "waiting" || file.processingPaused,
            ) &&
            !next?.cis?.files.some(
              (file) =>
                !file.state ||
                file.state === "waiting" ||
                file.state === "reading",
            );
          if (retryTimes.length && (onlyPausedFiles || polls >= MAX_POLLS)) {
            // Wake the open tab when a slot can return, without polling all night.
            timer = setTimeout(
              () => {
                polls = 0;
                void tick();
              },
              Math.min(
                2_147_483_647,
                Math.max(POLL_MS, Math.min(...retryTimes) - Date.now() + 1_000),
              ),
            );
          } else if (polls < MAX_POLLS) {
            timer = setTimeout(tick, POLL_MS);
          }
        }
      } catch {
        // Absent is the fallback, and the poll stops: a browser that cannot reach
        // us will not be helped by asking every four seconds.
      } finally {
        // In `finally`, so a non-ok response and a thrown fetch both release the
        // button. Leaving it disabled would strand the one control that recovers
        // this screen exactly when the screen is failing.
        if (!canceled) {
          setChecking(false);
          setLoaded(true);
          if (manualCheckPending.current) {
            setCheckMessage(
              checked
                ? "Document status checked. CIS figures update automatically as statements finish."
                : "We couldn’t check your documents just now. Please try again.",
            );
            manualCheckPending.current = false;
          }
        }
      }
    };

    // Published for the button. It resets `polls` as well as clearing the pending
    // timer, so a screen that had reached MAX_POLLS gets a whole fresh cycle rather
    // than one lonely request — a tab left open overnight is exactly where this
    // button earns its place.
    restartRef.current = () => {
      // After an upload, an unavailable receipt must never look like no files.
      canShowEmpty.current = false;
      if (timer) clearTimeout(timer);
      polls = 0;
      manualCheckPending.current = true;
      setCheckMessage(null);
      setChecking(true);
      void tick();
    };

    void tick();
    return () => {
      canceled = true;
      restartRef.current = null;
      if (timer) clearTimeout(timer);
    };
    // `restartRef` is deliberately ABSENT: a ref's identity is stable for the life
    // of the component, so Biome's useExhaustiveDependencies treats listing it as an
    // unnecessary dependency. The serialized ownership proof is the only thing that may restart this
    // loop; a successful upload remounts this component from the containing page.
  }, [requestBody]);

  if (!progress) {
    if (!showAddMore) return null;
    return (
      <section
        className="border-border bg-card rounded-2xl border p-5 sm:p-6"
        aria-label="Your documents"
        id={presentation === "documents" ? "ai-review" : undefined}
        tabIndex={-1}
      >
        <p role="status">
          {loaded
            ? "We couldn’t load your documents. Please try again."
            : "Loading your documents…"}
        </p>
        {loaded && (
          <CheckAgainButton
            checking={checking}
            onClick={() => restartRef.current?.()}
            className="mt-4"
          />
        )}
      </section>
    );
  }

  if (statusOnly) {
    return (
      <ParseTimeEstimate
        progress={progress}
        large
        className="border-border bg-card rounded-2xl border px-6 py-5 sm:px-8 sm:py-6"
      />
    );
  }

  /**
   * CIS statements have their own parse pipeline. This section uses the shared
   * status poll to show each file's state; the tax-figure card refreshes its
   * separate review draft while any file is still being checked.
   *
   * ⚠️ IT IS GATED SEPARATELY FROM THE BANK HALF ON PURPOSE. A subbie can have sent
   * CIS statements and no bank statements at all, which is exactly the case that used
   * to render nothing; and the bank half's own heading and AI disclosure are claims
   * about reading, so showing them over an empty list would promise work that is not
   * happening.
   */
  // `showCis` suppresses the section HERE only — `progress.cis` itself is
  // untouched, so a caller that hides it on one mount (the bank step) still
  // gets it on another (review, questions) from the very same poll response.
  const cis = showCis ? progress.cis : null;
  const hasBank = progress.files.length > 0;

  /**
   * Whether the heading can speak in the past tense: every statement we hold
   * has been read AND the categorise step has finished proposing against it.
   *
   * ⛔ BOTH HALVES, AND `categorised === "done"` IS NOT REDUNDANT. `read`
   * reaching `total` only means the files were transcribed; the categorise
   * step runs after it and is where "checked" comes from, so reading is
   * finished a visible stretch before the work is. `pending`, `running` and
   * `unknown` all fail this, `unknown` in particular because it is a FAILED
   * READ rather than a finished one — the same rule the Next control one
   * screen up already applies to the same field.
   *
   * ⚠️ `total > 0` GUARDS THE VACUOUS CASE: with no statements at all,
   * `0 === 0` would otherwise announce that we had read everything.
   */
  const everythingRead =
    progress.total > 0 &&
    progress.read === progress.total &&
    progress.categorised === "done";

  // Absent is strictly better than an empty card, the rule this component already
  // follows on every failure.
  if (!cis && !hasBank && !showAddMore) return null;

  // Older responses and local fixtures carry only the flat file list. The live
  // route also supplies batches, which preserve the upload timestamp and group.
  // Stable replacement references keep a selected file alive across sibling swaps.
  // Legacy responses retain positional keys to distinguish duplicate filenames.
  const sourceUploads = progress.uploads?.length
    ? progress.uploads
    : [{ receivedAt: null, files: progress.files }];
  const uploads = sourceUploads.map((upload, uploadIndex) => ({
    key: `upload-${uploadIndex}`,
    receivedAt: upload.receivedAt,
    sortingState: upload.sortingState,
    accountLabel: upload.accountLabel,
    bankAccount: upload.bankAccount,
    cardAccount: upload.cardAccount,
    files: upload.files.map((file, fileIndex) => ({
      ...file,
      key: file.reuploadRef ?? `${uploadIndex}-${fileIndex}-${file.name}`,
    })),
  }));
  const cisSent = cis ? formatSentDate(cis.receivedAt) : null;
  // Keyed outside the JSX, for the reason the bank rows are: position is the
  // identity, because two statements in one submission can share a name.
  const cisRows = (cis?.files ?? []).map((file, i) => ({
    ...file,
    key: `${i}-${file.name}`,
  }));

  // The CIS state copy moved to `CIS_STATE_COPY`, beside the mark that has to
  // agree with it, when the group moved into the shared card (21 Sep 2026).

  // Documents leads with uploads; other presentations keep their coverage order.
  const statementCoverage = taxYear ? (
    <StatementCoverage
      files={progress.files.map((file) => ({
        name: file.name,
        family: file.family,
        state: file.state,
        periodStart: file.periodStart,
        periodEnd: file.periodEnd,
        address: file.fileRef
          ? { kind: "token_ref" as const, fileRef: file.fileRef }
          : null,
      }))}
      taxYear={taxYear}
      ownership={ownership}
    />
  ) : null;

  return (
    <div className="space-y-6">
      {(presentation === "destination" ||
        (presentation === "documents" &&
          (hasBank || (progress.cis?.files.length ?? 0) > 0))) && (
        <AiReviewProgressCard
          progress={progress}
          nextHref={nextHref}
          canContinue={
            presentation !== "documents" ||
            (progress.files.some(
              (file) => (file.family ?? "bank") === "bank",
            ) &&
              progress.cis !== null &&
              progress.cis !== undefined)
          }
          showSorting={showSorting}
          showCheckAgain={presentation !== "documents"}
          checking={checking}
          onRestart={() => restartRef.current?.()}
        />
      )}
      {/* ⛔ NO SEPARATE CIS CARD HERE ANY MORE (21 Sep 2026). A `cis-received`
          section used to sit at the top of this stack, above the coverage strip
          and above the bank card, so the same upload was described in two cards
          with something else between them. The CIS group now sits inside the
          one document card below, between bank and credit card — see
          `DocumentFamilyGroups`. */}
      {presentation !== "documents" && statementCoverage}

      {/* ⚠️ `hasBank || cis`, NOT `hasBank` (21 Sep 2026). The CIS group lives
          inside this card now, so gating the card on bank files alone would
          render nothing at all for a subbie who has sent CIS statements and no
          bank ones — the exact state the old separate CIS card existed to
          cover. `!cis && !hasBank` above still returns null for a case with
          neither, so an empty card is still unreachable. */}
      {(hasBank || cis || showAddMore) &&
        (presentation !== "compact" ? (
          <ReviewDestination
            checking={checking}
            documentsStep={presentation === "documents"}
            allowEdits={allowEdits}
            onUploaded={
              presentation === "documents"
                ? () => {
                    // Wait for the refreshed receipt to prove CIS and bank uploads.
                    walkthroughPending.current = true;
                    restartRef.current?.();
                    refreshNavigation.current();
                    const card = document.getElementById("ai-review");
                    card?.scrollIntoView?.({
                      behavior: window.matchMedia?.(
                        "(prefers-reduced-motion: reduce)",
                      ).matches
                        ? "auto"
                        : "smooth",
                      block: "start",
                    });
                    card?.focus({ preventScroll: true });
                  }
                : undefined
            }
            progress={progress}
            ownership={ownership}
            uploads={uploads}
            cisRows={cisRows}
            cis={cis}
            cisSent={cisSent}
            showBlocked={showBlocked}
            showAddMore={showAddMore}
            familiesDefaultOpen={familiesDefaultOpen}
            documentUploadHref={documentUploadHref}
            onRestart={() => restartRef.current?.()}
          />
        ) : (
          <section
            data-slot="parse-progress"
            aria-label={
              everythingRead
                ? "Statements we’ve read and checked"
                : "Reading your statements"
            }
            className="border-border bg-card rounded-xl border p-5"
          >
            {/* ⚠️ PAST TENSE ONLY ONCE IT IS TRUE, never as a flat retitle.
          *"The section title should be updated to wording that reflects that
          all documents have been read and checked."* (Gabriel, staging, 21 Sep
          2026.) On the questions step that is the normal state, which is what
          made "Reading your statements" read as though we were still working
          while the subbie was being asked about the results. But this same
          list is mounted mid-parse on other steps, and a subbie can add a
          statement from here at any time, so the finished wording is derived
          from `everythingRead` rather than asserted: a heading that says we
          have read everything while a file is still in flight is the exact
          shape of copy this journey spent 15 Sep 2026 removing. */}
            <h2 className="text-lg font-semibold">
              {everythingRead
                ? "Statements we’ve read and checked"
                : "Reading your statements"}
            </h2>

            {/* THE AI DISCLOSURE, and the sentence that makes it defensible.
          Categorisation emits a proposal and never a claim — only the questions step
          produces a confirmed one — so "you check them" is a property of the type
          system, not a reassurance. Do not soften it into a general statement about
          AI, and do not drop the second half.

          ⛔ THE SECOND HALF IS IDENTICAL IN BOTH TENSES, deliberately: only the
          reporting verbs move. "You check them: nothing goes on your return
          until you say so" is as true after categorising as during it — it is
          what `Proposal` vs `Confirmed` guarantees — and rewording it for the
          finished state would weaken the disclosure at exactly the moment the
          subbie is about to act on the results.

          APOSTROPHES ARE THE LITERAL ’ (see the module doc). */}
            <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
              {everythingRead
                ? "Our AI has read every statement you sent, found the payments that count and suggested a category for each one. You check them: nothing goes on your return until you say so."
                : "Our AI reads every statement you send, finds the payments that count and suggests a category for each one. You check them: nothing goes on your return until you say so."}
            </p>

            <ParseTimeEstimate progress={progress} className="mt-3" />

            {/* THE PARTIAL-BATCH DISCLOSURE, ABOVE THE COUNTS ON PURPOSE. Once one
          document family's own chain joins, the counts just below are computed
          from that family ALONE — a blocked family no longer discards a usable
          one (Task 2, 15 Sep 2026) — so without this a subbie with 11 good card
          statements and 1 bad one would read "17 of 18 statements read" next to
          a spend total built from 6 bank files, with nothing saying so. Renders
          nothing when nothing was blocked. Same component and the same
          `BlockedFamily` shape the dashboard's question doors use, so this
          screen and those two cannot drift about what "blocked" means. */}
            {/* GATED ON `showBlocked` (FIX 3, 15 Sep 2026): the questions step
          mounts its OWN copy of this notice from `loaded.blockedFamilies` —
          the very verdict its confirmation cards are built from — and passes
          `showBlocked={false}` here so the two cannot disagree about which
          family was blocked. Every other mount has no sibling notice, so it
          keeps the default. */}
            {showBlocked && (
              <div className="mt-3">
                {/* `?? []`, not a bare read: a tab left open across a deploy polls the
              OLD route shape until it next reloads, same as `cis`/`categorised`
              below tolerate an older response rather than throwing on one. */}
                <BlockedDocumentsNotice
                  blockedFamilies={progress.blockedFamilies ?? []}
                  reviewHref={documentUploadHref}
                />
              </div>
            )}

            {progress.read > 0 && (
              <p className="mt-3 text-sm font-medium">
                {progress.read} of {progress.total} statements read
              </p>
            )}
            {/* Only once there is something to report. A family's spend reaches this
          total only once ITS OWN files have all reconciled AND its own chain
          joins — a blocked family no longer blocks a usable one (Task 2, 15 Sep
          2026: no gate moved, no tolerance introduced) — so a zero here still
          reads as "nothing usable yet" rather than "not yet reached". */}
            {progress.merchants > 0 && (
              <p className="text-muted-foreground mt-1 text-sm">
                {progress.spendLines} payments found, grouped into{" "}
                {progress.merchants} places you buy from
              </p>
            )}

            {/* GROUPED BY FAMILY, so a long list does not push the rest of the
          page down — see DocumentFamilyGroup.tsx. The same three groups, in the
          same order, as the review step's own card: one definition, so the two
          presentations cannot drift about which families exist or what order
          they come in. */}
            <DocumentFamilyGroups
              uploads={uploads}
              cisRows={cisRows}
              cis={cis}
              cisSent={cisSent}
              ownership={ownership}
              showAddMore={showAddMore}
              familiesDefaultOpen={familiesDefaultOpen}
              onRestart={() => restartRef.current?.()}
              // No `holdToken`: the hold action belongs to the review step, and
              // these mounts have never offered it.
            />

            {/* THE CATEGORISE STAGE, as ONE LINE FOR THE WHOLE BATCH — never a per-row
          badge. Categorising runs once over every file's grouped payments, so
          "this statement has been categorised" is not a fact that exists; see
          CategorizeState in lib/upload/parse-progress.ts.

          `pending` and `unknown` both render NOTHING, for different reasons that
          land in the same place: pending has nothing to report yet, and unknown
          could not read the table and may not guess.

          ⚠️ "Ready for you to check" is the strongest claim available here.
          Categorisation emits proposals and never claims; only the questions step
          confirms one. Do not upgrade this copy to say anything is agreed, applied,
          or on the return. */}
            <SortingStatus progress={progress} />
            {(progress.categorised === "done" ||
              progress.categorised === "partial") && (
              <p className="mt-4 text-sm font-medium" role="status">
                {progress.merchants > 0
                  ? `Sorted into categories: ${progress.merchants} places ready for you to check`
                  : "Sorted into categories: ready for you to check"}
              </p>
            )}

            {/* THE ENDING — the answer to "nothing happened".
          Until this link existed, the line above was the last thing that ever
          happened to a subbie on this screen: they were told N places were
          ready to check and given nothing to check them with. Gabriel, 10 Sep
          2026, on reaching exactly that state: *"That was it."*

          ⛔ TOKEN CREDENTIAL ONLY, and now the only credential this component
          ever holds: the `leadId` arm was the calculator's, and the calculator
          no longer has a screen past capture that could hold one. The
          destination is `/upload/<token>/questions`, which proves ownership by
          the token — a lead id was never that proof, which is why removing it
          removed no upgrade path.

          ⛔ A RELATIVE HREF, and `<a>` rather than <Link>. This page carries the
          token in its own URL, and the Meta Pixel reads the full document URL on
          load with no uninstall API — a SOFT navigation would carry a resident
          pixel onto the destination and send the credential to Meta, undoing the
          leak PR #526 closed. `/upload` is in CONSENT.CREDENTIAL_ROUTE_PREFIXES
          so the pixel is suppressed on both ends, and a document navigation keeps
          it that way.

          ⚠️ `&& token` GUARDS AN EMPTY STRING, NOT A MISSING CREDENTIAL. The
          type forecloses every other way to reach a falsy token here — keep it
          rather than reading it as dead narrowing left over from the leadId
          arm.

          ⛔ `nextHref === undefined` — ONE ONWARD CONTROL, NEVER TWO THAT
          DISAGREE (controller ruling, 15 Sep 2026). A caller that supplies a
          string gets the STEP GATE below instead, which points past THIS page
          (e.g. to the review step) rather than at this same list again — the
          two must never both render, or a subbie on the bank step would see
          this anchor jump straight past the review step they are meant to
          see next.

          ⚠️ IT TESTS `undefined`, NOT FALSINESS, and that distinction is the
          whole of the `null` state. `!nextHref` was true for BOTH omitted and
          `null`, so the questions step — which passes `null` to say it is
          terminal — rendered this anchor pointing at `/questions`, i.e. at the
          page the reader was already on. */}
            {progress.reviewComplete === true &&
              ownership &&
              nextHref === undefined && (
                <a
                  href={caseStationHref(ownership, "questions")}
                  className="bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/50 mt-4 inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold"
                >
                  Check what we found
                </a>
              )}

            {/* This control refreshes status and resumes eligible stalled bank/card
                work. Per-file replacement recovery owns the separate retry budget. */}
            {outstanding(progress) && (
              <CheckAgainButton
                checking={checking}
                onClick={() => restartRef.current?.()}
                className="mt-4"
              />
            )}
            {explainCheckAgain && outstanding(progress) && (
              <p className="text-muted-foreground mt-2 text-sm">
                Check again refreshes this list and restarts a paused bank or
                card check.
              </p>
            )}
            {explainCheckAgain && checkMessage && (
              <p className="text-muted-foreground mt-2 text-sm" role="status">
                {checkMessage}
              </p>
            )}

            {/* TRUE ONLY WHEN A HOP WAS ACTUALLY DISPATCHED — the route sets `restarted`
          from the resume's own outcome. A batch past the hop ceiling gets no line
          here, because nothing automatic is coming and ops has been alerted instead. */}
            {progress.restarted && (
              <p className="text-muted-foreground mt-4 text-sm" role="status">
                This was taking longer than usual, so we’ve just picked it back
                up.
              </p>
            )}
          </section>
        ))}
      {presentation === "documents" && statementCoverage}
    </div>
  );
}
