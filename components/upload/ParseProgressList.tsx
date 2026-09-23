"use client";

import { Check, CircleMinus, Loader2, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { BlockedDocumentsNotice } from "@/components/dashboard/BlockedDocumentsNotice";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { AddMoreStatements } from "@/components/upload/AddMoreStatements";
import { DocumentFamilyGroup } from "@/components/upload/DocumentFamilyGroup";
import { parseTimeEstimateCopy } from "@/lib/journey/parse-estimate";
import type { ParseFailureReason } from "@/lib/upload/parse-failure-reason";
import type {
  CisArrivalView,
  CustomerFileState,
  CustomerFileView,
  ParseProgress,
} from "@/lib/upload/parse-progress";
import { statementCoverage } from "@/lib/upload/statement-coverage";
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
 * ⚠️ `unreadable` and `missing` BOTH OFFER A RE-UPLOAD AND NEITHER OFFERS A RETRY.
 * A parse that failed fails identically on a second run — a password-protected PDF
 * is the clearest case — so a retry button would spend a model call to show the same
 * message.
 *
 * ⚠️ BOTH SAY "BELOW", SO SOMETHING MUST BE BELOW THEM — and what that is
 * changed on 16 Sep 2026. It used to be a whole `StatementUploadForm` under
 * this list; on the review step it is now the `showAddMore` popover inside the
 * failed file's OWN family group, which is nearer and still opens a new batch
 * rather than retrying anything. The bank step keeps the full form below.
 * ⛔ Two mounts have neither, and the word is a promise there: the questions
 * step renders no upload control at all, and the CIS step's form below takes
 * CIS statements, not bank ones. Pre-dates this change and is recorded rather
 * than fixed in passing, because the fix is a decision (give those mounts
 * `showAddMore`, or narrow this copy) rather than a tidy-up.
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
 * ⚠️ `wrong_document` is mapped from `invalid_response`, which fires BOTH on a
 * genuine document-kind mismatch AND when the model returns a malformed
 * response about a perfectly good statement — `ParseResult` carries only a
 * free-text `error` with a `source_mismatch:` prefix convention, so this
 * boundary cannot currently tell the two apart (and this module must not
 * change lib/statement-parse/ to make it able to). The copy below asserts only
 * what we actually know — that we could not tell what the document is — which
 * is true under both causes. A distinct `source_mismatch` recon code would let
 * this go back to asserting the mismatch directly; that is a deliberate
 * follow-up, not an oversight.
 */
const REASON_COPY: Record<ParseFailureReason, string> = {
  figures_missing:
    "This one does not show both a previous and a new balance, so we could not check it adds up. Please send the summary page too.",
  does_not_add_up:
    "The payments on this one do not add up to the balances shown, so a page may be missing.",
  unreadable_pages:
    "Some of the pages were too blurry to read. A clear PDF from your banking app works best.",
  wrong_document:
    "We could not tell what kind of document this is. Please check it is a bank or credit card statement and send it again.",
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
 * fraction inside one file to report (see the module doc's "NO PERCENTAGE,
 * EVER" above), so this claims nothing the pipeline cannot support.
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

function FileRow({
  file,
  token,
  onRestart,
}: {
  file: KeyedFile;
  token?: string;
  onRestart?: () => void;
}) {
  const evidence = fileEvidenceCopy(file);
  const [holding, setHolding] = useState(false);
  const [holdError, setHoldError] = useState<string | null>(null);

  const hold = async () => {
    if (!token || !file.holdRef) return;
    setHolding(true);
    setHoldError(null);
    try {
      const response = await fetch("/api/upload/statement-files/hold", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          token,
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
    <li className="border-border flex flex-col gap-1 border-b pb-2 last:border-b-0 last:pb-0">
      <span className="flex items-center gap-2">
        <FileStateMark state={file.state} name={file.name} />
        <span className="text-sm font-medium">{file.name}</span>
      </span>
      <span
        className={cn(
          "text-xs",
          file.state === "read" || file.state === "waiting"
            ? "text-muted-foreground"
            : "text-destructive",
        )}
      >
        {STATE_COPY[file.state]}
      </span>
      {evidence && (
        <span className="text-muted-foreground text-xs">{evidence}</span>
      )}
      {/* WHY, alongside the "send it again" call to action above — never in
      place of it. Only a `failed` file carries a reason; `missing` never
      does, since nothing was ever read to have a reason about. */}
      {file.reason && (
        <span className="text-muted-foreground text-xs">
          {REASON_COPY[file.reason]}
        </span>
      )}
      {file.state === "unreadable" && token && file.holdRef && (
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
    </li>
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
  reading: "waiting",
  reconciled: "read",
  failed: "unreadable",
  held: "held",
};

/** What each CIS state says in words, under the file's own name. */
const CIS_STATE_COPY: Record<NonNullable<CisFileView["state"]>, string> = {
  waiting: "Waiting to be read",
  reading: "Reading this statement",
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
function CisFileRow({ file }: { file: KeyedCisFile }) {
  const state = file.state ?? "waiting";
  return (
    <li className="border-border flex flex-col gap-1 border-b pb-2 last:border-b-0 last:pb-0">
      <span className="flex items-center gap-2">
        <FileStateMark state={CIS_MARK_STATE[state]} name={file.name} />
        <span className="text-sm font-medium">{file.name}</span>
      </span>
      <span
        className={cn(
          "text-xs",
          state === "failed" ? "text-destructive" : "text-muted-foreground",
        )}
        // Announced while it changes, matching the bank rows' own live region.
        role={state === "reading" ? "status" : undefined}
      >
        {CIS_STATE_COPY[state]}
      </span>
    </li>
  );
}

/**
 * The three document families, as three disclosures inside ONE card.
 *
 * *"On the AI Review step, use one card for bank statements, CIS statements, and
 * credit card statements … The card should have three collapsible groups in this
 * order: Bank statements, CIS statements, then credit card statements. Do the
 * same on the Questions step."* (Gabriel, staging, 21 Sep 2026.) CIS statements
 * used to sit in a separate card ABOVE the bank one, so a subbie read about the
 * same upload in two places with a coverage strip between them.
 *
 * ⛔ SHARED BY BOTH PRESENTATIONS ON PURPOSE. The review step and the other
 * mounts each used to build their own group stack, which is how the CIS group
 * came to exist in only one of them and how the two could have drifted on order.
 * One definition, two call sites.
 *
 * ⚠️ A FAMILY WITH NO FILES RENDERS NO GROUP, rather than an empty one — so a
 * subbie who sent only bank statements sees one heading, not three. The CIS
 * group is the one exception: it also renders when we hold the arrival marker
 * but could not list the files, because saying nothing there reads as "we never
 * got them", which is the failure that section was built to remove.
 */
function DocumentFamilyGroups({
  bankRows,
  cisRows,
  cardRows,
  cis,
  cisSent,
  token,
  showAddMore,
  familiesDefaultOpen,
  onRestart,
  holdToken,
}: {
  bankRows: readonly KeyedFile[];
  cisRows: readonly KeyedCisFile[];
  cardRows: readonly KeyedFile[];
  cis: CisArrivalView | null;
  cisSent: string | null;
  token: string;
  showAddMore: boolean;
  familiesDefaultOpen: boolean;
  onRestart: () => void;
  /** Present only where the hold action is wanted — the review step. */
  holdToken?: string;
}) {
  /** "Send the missing page" is the concrete action when a file failed. */
  const triggerText = (rows: readonly KeyedFile[]) =>
    rows.some((file) => file.state === "unreadable")
      ? "Send the missing page"
      : "Add more";

  return (
    <div className="mt-4 space-y-4">
      {bankRows.length > 0 && (
        <DocumentFamilyGroup
          title="Bank statements"
          count={bankRows.length}
          defaultOpen={familiesDefaultOpen}
          trailing={
            showAddMore ? (
              <AddMoreStatements
                token={token}
                family="bank"
                // The EXISTING restart handle, not a second progress mechanism:
                // it clears the pending timer, resets the `polls` ceiling and
                // ticks immediately, so new files appear as "waiting to be read"
                // and animate exactly like the originals.
                onSent={onRestart}
                triggerText={triggerText(bankRows)}
              />
            ) : undefined
          }
        >
          <ul className="space-y-2">
            {bankRows.map((file) => (
              <FileRow
                key={file.key}
                file={file}
                token={holdToken}
                onRestart={onRestart}
              />
            ))}
          </ul>
        </DocumentFamilyGroup>
      )}

      {cis && (
        // ⚠️ `count={… || undefined}`, NOT the bare count. `cis.files.length` is
        // exactly 0 in the state just below, where the row proved the arrival
        // but the storage listing did not answer — the reassurance "We've got
        // your CIS statements" would otherwise sit under a heading reading
        // "CIS statements (0)", contradicting it.
        <DocumentFamilyGroup
          title="CIS statements"
          count={cisRows.length || undefined}
          defaultOpen={familiesDefaultOpen}
          trailing={
            showAddMore ? (
              <AddMoreStatements
                token={token}
                family="cis"
                onSent={onRestart}
                triggerText={
                  cisRows.some((file) => file.state === "failed")
                    ? "Send it again"
                    : "Add more"
                }
              />
            ) : undefined
          }
        >
          {cisRows.length > 0 ? (
            <>
              {cisSent && (
                <p className="text-muted-foreground text-sm">{cisSent}</p>
              )}
              <ul className="mt-2 space-y-2">
                {cisRows.map((file) => (
                  <CisFileRow key={file.key} file={file} />
                ))}
              </ul>
            </>
          ) : (
            // The row proved the arrival and the storage listing did not
            // answer. Naming nothing is right; saying nothing would read as
            // "we never got them", which is the failure this exists to remove.
            <p className="text-muted-foreground text-sm">
              We’ve got your CIS statements{cisSent ? `. ${cisSent}` : "."}
            </p>
          )}
        </DocumentFamilyGroup>
      )}

      {cardRows.length > 0 && (
        <DocumentFamilyGroup
          title="Credit card statements"
          count={cardRows.length}
          defaultOpen={familiesDefaultOpen}
          trailing={
            showAddMore ? (
              <AddMoreStatements
                token={token}
                family="credit_card"
                onSent={onRestart}
                triggerText={triggerText(cardRows)}
              />
            ) : undefined
          }
        >
          <ul className="space-y-2">
            {cardRows.map((file) => (
              <FileRow
                key={file.key}
                file={file}
                token={holdToken}
                onRestart={onRestart}
              />
            ))}
          </ul>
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
 * ⛔ NO PERCENTAGE, NO PROGRESS BAR, NO SPINNER-AS-PROGRESS. A file is unparsed or
 * parsed; there is no fraction inside one to report, and inventing one would promise
 * precision the pipeline cannot produce.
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
 * The credential this list runs on. A token and nothing else: the `leadId` arm
 * was the calculator's, and the calculator no longer has a screen past capture.
 */
export type ParseProgressCredential = { token: string };

/**
 * Where Next goes, when this list is being drawn as a step rather than a panel.
 *
 * ⛔ GATED ON `categorised === "done"` AND NOTHING ELSE. `done` means proposal
 * rows exist; `pending`, `running` and `unknown` all mean we cannot yet say the
 * reading is finished, and `unknown` in particular is a FAILED READ, not a
 * finished one, so it must gate exactly as hard as `pending`.
 *
 * ⚠️ `done` MEANS PROPOSED, NEVER CONFIRMED. Categorisation emits `Proposal`
 * values; only the questions step produces `Confirmed`. The button says "Next",
 * never anything implying we have agreed a figure with anyone.
 *
 * Absent on the CIS panel mount (`/cis`), where the onward control is the
 * existing hard-coded "Check what we found" anchor below — which IS gated on
 * `categorised === "done"`, same as every Next control in this file. The
 * control that is genuinely NEVER gated on an upload succeeding is a
 * different one entirely: the CIS step's own "Next: send your bank
 * statements" button, in `CisStepBody.tsx`, which this component does not
 * render.
 *
 * ⚠️ THE BANK STEP PASSES BOTH OTHER STATES, ONE PER WORLD, and that is the
 * clearest illustration of why there are three. While the stepped journey is
 * OFF it passes a string (/questions), because the upload form's own sent
 * panel has no route to offer there. While it is ON it passes `null`: the sent
 * panel carries "Next: see what we found" to the review step, and this list
 * appears at the same moment it does, so anything drawn here would be the
 * second control.
 *
 * ⛔ THREE STATES, AND `null` IS NOT THE SAME AS OMITTING IT.
 *   · a string: render the Next button, and suppress the legacy anchor.
 *   · omitted:  legacy behaviour, the "Check what we found" anchor.
 *   · `null`:   TERMINAL. Render neither.
 *
 * `null` exists for the questions step, which mounts this panel read-only so a
 * subbie can still see what happened to their documents. The legacy anchor
 * points at `/questions`, so on that page it renders a control linking to the
 * page the reader is already on. A button that goes nowhere is the same defect
 * this journey spent 15 Sep 2026 removing everywhere else, so the mount says
 * plainly that it is terminal rather than leaving the component to guess from a
 * URL it cannot see.
 */
type ParseProgressNext = {
  nextHref?: string | null;
  /** Enables the fiscal-year coverage bar on the consolidated upload page. */
  taxYear?: string | null;
  /** Where a customer can replace a blocked bank or card document. */
  documentUploadHref?: string;
  /** The review route gets the full three-band destination; other mounts stay compact. */
  presentation?: "compact" | "destination";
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
  /**
   * Whether each bank/card group offers an "Add more" popover. Defaults to
   * `false`, which is the opposite default to its two neighbours above and
   * deliberately so.
   *
   * *"Remove the send us your statements section at the bottom, and put a
   * small button under each collapsible instead."* (Gabriel, staging, 16 Sep
   * 2026.) That report is about the AI REVIEW step, which is the one place
   * this list is the only thing on the screen holding the subbie's documents,
   * and the step that loses its `StatementUploadForm` in the same commit.
   *
   * ⛔ IT MUST NOT DEFAULT ON, because this component has four mounts and one
   * of them is the BANK STEP, whose entire purpose is the full
   * `StatementUploadForm` rendered forty lines below it. A trailing "Add
   * more" there would put two ways to send a bank statement on one screen,
   * the smaller of which silently drops the account label and period the
   * bigger one asks for. The CIS step and the questions step have no
   * bank-upload control at all, and giving them one here would be a new door
   * arriving by default rather than by decision.
   *
   * ⚠️ THE CIS GROUP GETS ONE TOO SINCE 21 SEP 2026, and this used to say it
   * "never gets one on any mount". *"Add a button to let users add more CIS
   * statements at the AI review step."* (Gabriel.) Its files do go to a
   * different route with different semantics, which is why `AddMoreStatements`
   * carries a per-family endpoint rather than assuming the bank one — but that
   * difference is the reason to name the route, not a reason to withhold the
   * control from the one screen where a subbie is looking at the list and
   * realises one is missing.
   */
  showAddMore?: boolean;
  /**
   * Whether the bank, credit card and CIS groups land OPEN. Defaults to
   * `true`, which is `DocumentFamilyGroup`'s own default and the right resting
   * state on every step whose subject IS the documents.
   *
   * *"Please collapse the bank, credit card and CIS statements by default on
   * this step to reduce scrolling."* (Gabriel, staging, 21 Sep 2026.)
   *
   * `false` on the questions-step mount ONLY, and the reason it is a per-mount
   * prop rather than a new default is in `DocumentFamilyGroup`'s own doc:
   * collapsing is a relief valve, never the resting state a subbie lands on.
   * On this one step the documents are not the subject — the questions are,
   * and they sit below three lists of ten filenames the subbie has already
   * watched being read twice. Everywhere else the list IS the screen, and
   * landing on three collapsed headings there would hide the very thing the
   * step exists to show.
   *
   * ⚠️ It moves the RESTING state and nothing else: every group stays
   * expandable, so no content becomes unreachable on any mount.
   */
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
  return `Sent ${date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  })}`;
}

/** Is there anything left for a later poll to discover? */
function outstanding(p: WatchedProgress | null): boolean {
  if (!p) return false;
  // ⚠️ THE CATEGORISE HALF IS NOT OPTIONAL. Polling used to stop as soon as every
  // file was read, which was right when reading was all this screen reported. With
  // a categorise line below the list, stopping there freezes it on "sorting" and it
  // never reaches "sorted" — the batch finishes and the screen never says so.
  return (
    p.files.some((f) => f.state === "waiting") ||
    p.categorised === "running" ||
    (!p.cis?.stateReadFailed &&
      (p.cis?.files ?? []).some(
        (f) => f.state === "waiting" || f.state === "reading",
      ))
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
 * ⛔ IT DISAPPEARS THE MOMENT THE WORK IS DONE, gated on the same `outstanding`
 * predicate the poll loop is. An estimate still sitting above a finished batch
 * reads as "we are still working", which is exactly the false impression the
 * rest of this component spends its comments avoiding.
 *
 * ⛔ STILL NO PERCENTAGE AND NO PROGRESS BAR. This is one sentence about the
 * batch, derived from its size alone. Nothing here claims to know how far
 * through a given file the model is, because nothing does.
 */
function ParseTimeEstimate({
  progress,
  className,
}: {
  progress: WatchedProgress;
  className?: string;
}) {
  if (!outstanding(progress)) return null;

  const copy = parseTimeEstimateCopy(progress.total);
  if (!copy) return null;

  return (
    <p
      className={cn(
        "text-muted-foreground flex items-center gap-2 text-sm",
        className,
      )}
      role="status"
    >
      <Spinner aria-hidden="true" role="presentation" />
      {copy}
    </p>
  );
}

function ReviewDestination({
  progress,
  token,
  nextHref,
  bankRows,
  cisRows,
  cardRows,
  cis,
  cisSent,
  showBlocked,
  showAddMore,
  familiesDefaultOpen,
  documentUploadHref,
  checking,
  onRestart,
}: {
  progress: WatchedProgress;
  token: string;
  nextHref?: string | null;
  bankRows: readonly KeyedFile[];
  cisRows: readonly KeyedCisFile[];
  cardRows: readonly KeyedFile[];
  cis: CisArrivalView | null;
  cisSent: string | null;
  showBlocked: boolean;
  showAddMore: boolean;
  familiesDefaultOpen: boolean;
  documentUploadHref: string;
  checking: boolean;
  onRestart: () => void;
}) {
  return (
    <section
      data-slot="parse-destination"
      aria-label="Reading your statements"
      className="space-y-4"
    >
      {/* ABOVE THE READING CARD, not inside it: it is a statement about the
          whole batch, and a subbie asking "how long?" should not have to find
          it among the per-file rows. */}
      <ParseTimeEstimate
        progress={progress}
        className="border-border bg-card rounded-2xl border px-5 py-4"
      />
      <div className="border-border bg-card rounded-2xl border p-5 sm:p-6">
        <h2 className="text-xl font-semibold">Reading</h2>
        <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
          Our AI reads every statement you send. You check its work before
          anything goes on your return.
        </p>
        <p className="mt-3 text-sm font-medium">
          {progress.read} of {progress.total} statements read
        </p>
        <DocumentFamilyGroups
          bankRows={bankRows}
          cisRows={cisRows}
          cardRows={cardRows}
          cis={cis}
          cisSent={cisSent}
          token={token}
          showAddMore={showAddMore}
          familiesDefaultOpen={familiesDefaultOpen}
          onRestart={onRestart}
          // The review step is where the hold action belongs: it is the screen
          // that shows a subbie a file we could not read.
          holdToken={token}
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

      <div className="border-border bg-card rounded-2xl border p-5 sm:p-6">
        <h2 className="text-xl font-semibold">Sorting</h2>
        {progress.categorised === "running" && (
          <p
            className="text-muted-foreground mt-3 flex items-center gap-2 text-sm"
            role="status"
          >
            <Spinner aria-hidden="true" role="presentation" />
            Sorting the payments we found into categories…
          </p>
        )}
        {progress.categorised === "pending" && (
          <p className="text-muted-foreground mt-3 text-sm">
            Sorting starts after the statements pass their checks.
          </p>
        )}
        {progress.categorised === "done" && (
          <>
            {(progress.sorting?.length ?? 0) > 0 && (
              <ul
                className="mt-3 flex flex-wrap gap-2"
                aria-label="Sorting totals"
              >
                {progress.sorting.map((item) => (
                  <li
                    key={item.key}
                    className="border-border bg-muted rounded-full border px-3 py-1.5 text-sm font-medium"
                  >
                    {item.label} {item.payments}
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
            {nextHref && (
              <Button
                className="mt-4 w-full sm:w-auto"
                render={<a href={nextHref} />}
              >
                Start reviewing
              </Button>
            )}
          </>
        )}
        {outstanding(progress) && (
          <Button
            type="button"
            variant="outline"
            className="mt-4"
            onClick={onRestart}
            disabled={checking}
          >
            {checking ? "Checking…" : "Check again"}
          </Button>
        )}
        {progress.restarted && (
          <p className="text-muted-foreground mt-4 text-sm" role="status">
            This was taking longer than usual, so we’ve just picked it back up.
          </p>
        )}
      </div>
    </section>
  );
}

export function ParseProgressList(
  props: ParseProgressCredential & ParseProgressNext,
) {
  const [progress, setProgress] = useState<WatchedProgress | null>(null);
  /** True between pressing "Check again" and that request answering. */
  const [checking, setChecking] = useState(false);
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
    token,
    nextHref,
    presentation = "compact",
    showCis = true,
    showBlocked = true,
    showAddMore = false,
    // Open everywhere but the questions step — see the prop's own doc.
    familiesDefaultOpen = true,
    taxYear = null,
    documentUploadHref = `/upload/${encodeURIComponent(token)}/bank`,
  } = props;

  useEffect(() => {
    let canceled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let polls = 0;

    const tick = async () => {
      polls += 1;
      try {
        const response = await fetch("/api/upload/parse-status", {
          method: "POST",
          headers: { "content-type": "application/json" },
          // IN THE BODY, NEVER THE URL: a token in a query string would land in
          // edge logs and in the document URL's neighbourhood for no gain.
          body: JSON.stringify({ token }),
        });
        if (!response.ok) return;
        const body = (await response.json()) as {
          progress?: WatchedProgress | null;
        };
        if (canceled) return;

        const next = body?.progress ?? null;
        setProgress(next);

        // Only while something is still outstanding. A finished batch stops the
        // poll on its own, so a subbie who leaves the page open costs nothing.
        if (outstanding(next) && polls < MAX_POLLS)
          timer = setTimeout(tick, POLL_MS);
      } catch {
        // Absent is the fallback, and the poll stops: a browser that cannot reach
        // us will not be helped by asking every four seconds.
      } finally {
        // In `finally`, so a non-ok response and a thrown fetch both release the
        // button. Leaving it disabled would strand the one control that recovers
        // this screen exactly when the screen is failing.
        if (!canceled) setChecking(false);
      }
    };

    // Published for the button. It resets `polls` as well as clearing the pending
    // timer, so a screen that had reached MAX_POLLS gets a whole fresh cycle rather
    // than one lonely request — a tab left open overnight is exactly where this
    // button earns its place.
    restartRef.current = () => {
      if (timer) clearTimeout(timer);
      polls = 0;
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
    // unnecessary dependency. The token is the only thing that may restart this
    // loop.
  }, [token]);

  if (!progress) return null;

  /**
   * CIS statements have no parse pipeline, so this half is a plain receipt: names and
   * a date, with no state and nothing to poll for.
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
  if (!cis && !hasBank) return null;

  /**
   * The list's row identity, named once here rather than reached for inside the JSX.
   *
   * THE POSITION IS THE IDENTITY, and that is a fact about the data rather than a
   * shortcut: `progress.files` is index-aligned with the batch's own file list — the
   * alignment `summarizeParsedFiles` and `buildParseProgress` both preserve
   * deliberately — so it is fixed-length, never reordered and never spliced, and
   * position i is the same document on every poll.
   *
   * The filename alone cannot serve, because two files in one batch can share a name
   * ("march.pdf" from two accounts), and colliding keys would swap two rows' state.
   */
  const rows = progress.files.map((file, i) => ({
    ...file,
    key: `${i}-${file.name}`,
  }));

  // Grouped by family for DocumentFamilyGroup, below. `?? "bank"` tolerates an
  // OLDER response with no `family` at all — a tab left open across a deploy
  // — exactly as `blockedFamilies ?? []` already does a few lines down: it
  // must degrade to "every file is a bank file", never to dropping files out
  // of every group.
  const bankRows = rows.filter((f) => (f.family ?? "bank") === "bank");
  const cardRows = rows.filter((f) => f.family === "credit_card");
  const coverage = taxYear ? statementCoverage(progress.files, taxYear) : null;

  const cisSent = cis ? formatSentDate(cis.receivedAt) : null;
  // Keyed outside the JSX, for the reason the bank rows are: position is the
  // identity, because two statements in one submission can share a name.
  const cisRows = (cis?.files ?? []).map((file, i) => ({
    ...file,
    key: `${i}-${file.name}`,
  }));

  // The CIS state copy moved to `CIS_STATE_COPY`, beside the mark that has to
  // agree with it, when the group moved into the shared card (21 Sep 2026).

  return (
    <div className="space-y-6">
      {/* ⛔ NO SEPARATE CIS CARD HERE ANY MORE (21 Sep 2026). A `cis-received`
          section used to sit at the top of this stack, above the coverage strip
          and above the bank card, so the same upload was described in two cards
          with something else between them. The CIS group now sits inside the
          one document card below, between bank and credit card — see
          `DocumentFamilyGroups`. */}
      {coverage && (
        <section
          aria-label={`Statement coverage for ${taxYear}`}
          className="border-border bg-card rounded-xl border p-5"
        >
          <h2 className="text-lg font-semibold">Your statement coverage</h2>
          <ol className="mt-4 grid grid-cols-6 gap-1 sm:grid-cols-12">
            {coverage.months.map((month) => (
              <li key={month.label} className="text-center">
                <span className="text-muted-foreground block text-[10px] font-medium uppercase">
                  {month.shortLabel}
                </span>
                <span
                  className={cn(
                    "mt-1 block h-3 rounded-sm border",
                    month.covered
                      ? "border-primary bg-primary"
                      : "border-border bg-muted",
                  )}
                />
                <span className="sr-only">
                  {month.label}: {month.covered ? "covered" : "missing"}
                </span>
              </li>
            ))}
          </ol>
          <p className="mt-3 text-sm font-medium">{coverage.coveredCopy}</p>
          <p className="text-muted-foreground mt-1 text-sm">
            {coverage.missingCopy}
          </p>
        </section>
      )}

      {/* ⚠️ `hasBank || cis`, NOT `hasBank` (21 Sep 2026). The CIS group lives
          inside this card now, so gating the card on bank files alone would
          render nothing at all for a subbie who has sent CIS statements and no
          bank ones — the exact state the old separate CIS card existed to
          cover. `!cis && !hasBank` above still returns null for a case with
          neither, so an empty card is still unreachable. */}
      {(hasBank || cis) &&
        (presentation === "destination" ? (
          <ReviewDestination
            progress={progress}
            token={token}
            nextHref={nextHref}
            bankRows={bankRows}
            cisRows={cisRows}
            cardRows={cardRows}
            cis={cis}
            cisSent={cisSent}
            showBlocked={showBlocked}
            showAddMore={showAddMore}
            familiesDefaultOpen={familiesDefaultOpen}
            documentUploadHref={documentUploadHref}
            checking={checking}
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
              bankRows={bankRows}
              cisRows={cisRows}
              cardRows={cardRows}
              cis={cis}
              cisSent={cisSent}
              token={token}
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
            {progress.categorised === "running" && (
              <p
                className="text-muted-foreground mt-4 flex items-center gap-2 text-sm"
                role="status"
              >
                {/* ⚠️ NOT A PROGRESS INDICATOR, and the distinction is this
                  file's own standing rule (⛔ NO PERCENTAGE, NO PROGRESS BAR,
                  NO SPINNER-AS-PROGRESS). This says "something is running",
                  which is true; it claims no fraction of the work is done. The
                  per-file rows above still carry the real state. It is here
                  because the Next control below is correctly disabled while
                  this runs, and a disabled button under a static line reads as
                  a frozen page.

                  `role="presentation"` overrides the Spinner's own
                  `role="status"`: the paragraph is already the live region,
                  and nesting two would announce it twice. */}
                <Spinner aria-hidden="true" role="presentation" />
                Sorting the payments we found into categories…
              </p>
            )}
            {progress.categorised === "done" && (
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
            {progress.categorised === "done" &&
              token &&
              nextHref === undefined && (
                <a
                  href={`/upload/${encodeURIComponent(token)}/questions`}
                  className="bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/50 mt-4 inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold"
                >
                  Check what we found
                </a>
              )}

            {/* THE STEP GATE. Only rendered when a caller opts a page into being
          drawn as a step rather than a panel (see `ParseProgressNext` above).
          Disabled while categorisation is anything but `done` — including
          `unknown`, a FAILED READ rather than a finished one — and a document
          navigation once it opens, for the same credential-in-the-URL reason
          the "Check what we found" anchor above is a plain `<a>` and not a
          `<Link>`. */}
            {nextHref &&
              (progress.categorised === "done" ? (
                <Button className="mt-4" render={<a href={nextHref} />}>
                  Next
                </Button>
              ) : (
                <Button className="mt-4" disabled>
                  Next
                </Button>
              ))}

            {/* THE ONE MANUAL CONTROL, and it is deliberately NOT a re-parse.
          A file that failed to parse fails identically on a second run, and
          re-sending it is a fresh disclosure of the subbie's bank statement to a
          third-party processor — so the two failure states above offer a re-upload
          instead, which is the action that can actually succeed.

          What this DOES do is real: every poll calls `resumeBatch` server-side, so
          pressing it picks up a batch whose next hop was dropped. That is the exact
          failure that strands a batch part-read (staging, 9 Sep 2026: 14 of 24),
          and it is why the button is offered only while something is still
          outstanding — once everything is read and sorted there is nothing left for
          it to find, and a button that cannot change anything is a lie about
          control. */}
            {outstanding(progress) && (
              <Button
                type="button"
                variant="outline"
                className="mt-4"
                onClick={() => restartRef.current?.()}
                disabled={checking}
              >
                {checking ? "Checking…" : "Check again"}
              </Button>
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
    </div>
  );
}
