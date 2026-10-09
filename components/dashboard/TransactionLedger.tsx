"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  useRevisionContext,
  useRevisionFetch,
} from "@/components/return-revisions/RevisionContext";
import {
  ExpenseTable,
  ExpenseTableRow,
} from "@/components/shadcn-studio/table/table-01";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  type ExpenseCategoryId,
  expenseCategoryById,
} from "@/config/expense-categories";
import {
  filterLedger,
  type LedgerFilter,
  type LedgerRow,
} from "@/lib/dispositions/ledger";
import type { NotEditableReason } from "@/lib/dispositions/resolve";
import {
  NOT_BUSINESS,
  TRANSACTION_CATEGORIES,
} from "@/lib/expense-form/transaction-categories";
import { formatPence } from "@/lib/statement-parse/money";
import type { CaseOwnership } from "@/lib/upload/case-ownership";
import { CategoryOptions, categorySelectItems } from "./CategoryOptions";
import { useStatementName, useStatementOpener } from "./StatementOpener";

/** The correction a row's control posts. */
interface LedgerEdit {
  lineKey: string;
  merchantKey: string;
  category: ExpenseCategoryId | null;
  workUsePercent: number;
}

/**
 * How long a correction sits on screen before it is actually sent.
 *
 * ⛔ THE WRITE IS DEFERRED, AND THAT IS WHAT MAKES "UNDO" HONEST.
 * `question_submissions` is append-only by database trigger, so a decision
 * cannot be un-written: an undo that posted the PREVIOUS values back would have
 * to stamp them `decidedBy: "line"`, and that tag means "an explicit, later,
 * narrower statement by the customer about this one payment". It is what
 * EXEMPTS a row from `reconcileGroupLines`' group-share cap
 * (lib/live-questions/apply.ts). Restoring a `"suggested"` predecessor would
 * file the AI's own guess as the customer's decision; restoring a `"bulk"` one
 * would freeze the group answer's current share into a row the cap can never
 * touch again, which is precisely the over-claim route that exemption warns
 * about. So undo cancels the send rather than reversing it, and nothing the
 * subbie retracted is ever written.
 */
const UNDO_WINDOW_MS = 6000;

/**
 * Every payment in a case, one row each, correctable one at a time.
 *
 * WHY THIS EXISTS. `GroupLines` discloses the payments behind ONE merchant
 * group, nested inside the question that group is answering; this is the flat
 * view across every group at once (`buildLedger`, Task 9), which is what lets
 * a subbie find a specific payment or check the whole case rather than one
 * group at a time.
 *
 * ⚠️ THIS IS THE ONLY SURFACE THAT WRITES A PER-LINE DECISION. `onSave`
 * defaults to posting `POST /api/dashboard/dispositions`, which is the one
 * route that may stamp `decidedBy: "line"`; the prop exists so a test can
 * observe the payload without a network, not so another caller can supply a
 * different write path.
 *
 * PROVENANCE IS THE POINT OF THIS SCREEN. Every row says who decided it: "We
 * suggested this" (the AI's own fall-back reading, no disposition row yet),
 * "From your group answer" (the merchant-group question), or "You changed
 * this" (an explicit per-line override). That labelling is what makes the
 * case total trustworthy, so the wording here is pinned by test and must not
 * drift.
 *
 * `initialFilter` narrows the rows once, at mount, through the SAME
 * `filterLedger` a sweep card and the interactive chips (Task 12) will later
 * call — it is how a sweep card's "See the 7 payments" link opens this
 * component straight onto one merchant group's rows.
 *
 * MULTI-SELECT (Task 12) IS A SEPARATE ENTRY POINT INTO THE SAME PENDING/UNDO
 * MACHINERY, NOT A SECOND ONE BESIDE IT. `pending` holds an array of
 * `LedgerEdit` (one element for a single-row correction, several for a bulk
 * one), and `flush`/the undo timer/the unmount flush/the `beforeunload` guard
 * all operate on that array uniformly — two parallel pending-edit mechanisms
 * would be free to drift, and this component already carries enough state.
 * ⛔ **A bulk change gets the SAME undo window a single-row one does — this
 * was reconsidered and reversed after the first pass shipped an immediate
 * send.** The immediate version inverted the risk it should have reduced: a
 * bulk action is the more consequential mistake (a stray tap on the wrong
 * category after "select all" commits N rows at once), so it is the LAST
 * place to remove the six-second window that a single-row edit still gets.
 * Two things stay true across both shapes:
 *  - Still ONE request for the whole selection (`post([...])` once, when the
 *    window closes), never one per row — the route pays for five reads plus a
 *    full `applyAnswers` on every call, so a per-row loop would multiply that
 *    cost by the batch size.
 *  - Every batched edit reuses `LedgerEdit` and lands in the SAME `applied`
 *    overlay the per-row path writes to, so it renders `source: "line"` and
 *    "You changed this" — never a `"bulk"` reading. That is not a convention
 *    to remember: `POST /api/dashboard/dispositions` stamps every row it
 *    writes `decidedBy: "line"` regardless of caller, and this overlay mirrors
 *    what the server actually persists. A hand-ticked selection is genuinely a
 *    set of individual line decisions, which is what "You changed this" says.
 *
 * A row offers its selection checkbox only when it is BOTH `editable` (a
 * proof of ownership was given) and correctable on its own
 * (`notEditableReason === null`) — the identical eligibility the per-row
 * control already declines on, so "select all" can never gather a line the
 * route would 409 back, and there is never a checkbox with nothing behind it.
 *
 * Starting a bulk change FLUSHES any edit still waiting out ITS OWN undo
 * window first — a single row, or an earlier bulk batch — exactly as a second
 * single-row correction already does (see `save`), so a correction already on
 * screen is never silently dropped by a bulk action that runs before its
 * window closes. `flush` reverts only the KEYS in the batch that failed (a
 * functional `Map` update over that batch's own `lineKey`s), never a snapshot
 * of the whole overlay — a snapshot restore would be able to resurrect an
 * edit a DIFFERENT, concurrently-failing flush had just correctly removed.
 */
function TransactionLedgerBody({
  rows,
  initialFilter,
  ownership,
  ownerCardId,
  merchantTable,
  onSave,
  onSaved,
  onUnsettledChange,
}: {
  rows: readonly LedgerRow[];
  initialFilter?: LedgerFilter;
  /**
   * How this caller proves it may act on the case — the SAME discriminant
   * `POST /api/dashboard/answers` takes, so the dashboard and the token
   * journey mount one component rather than two spellings of it.
   *
   * Absent means READ-ONLY: no control is offered at all. That is the honest
   * rendering for a surface with no proof to send, and it keeps every existing
   * mount of this component unchanged.
   */
  ownership?: CaseOwnership;
  /**
   * The `data-card-id`/`id` of the `ExpenseCard` this ledger is mounted
   * inside, if any — what a `decided_as_a_whole` row's "Go to that question"
   * control scrolls to and focuses. Deliberately NOT derived from
   * `row.merchantKey`: a vehicle-aggregated card's id is the vehicle's own
   * id, not any one member merchant's, so every row under it would target a
   * card that does not exist (fix round 1, Gabriel — the pointer was dead
   * exactly where a vehicle-apportioned refusal made it most needed).
   *
   * Optional because not every mount has a single owning card:
   * `AuthorizationSummary` groups its ledger by tax category, which can span
   * several merchant groups — even several different `ExpenseCard`s — in one
   * mount, so there is no single id to supply. Omitting it suppresses the
   * pointer rather than falling back to `row.merchantKey`; a control that
   * resolves to nothing is worse than none (see `StatementCell` below).
   */
  ownerCardId?: string;
  /** Use the reference's six-column table inside a merchant disclosure. */
  merchantTable?: { name: string; counted: boolean };
  /** Test and development-preview seam. Production callers use the API. */
  onSave?: (edits: readonly LedgerEdit[]) => Promise<boolean>;
  /** Called after a deferred write lands, so figure summaries can recompute. */
  onSaved?: () => void;
  /**
   * Adds or removes one unsettled edit batch. A parent that can authorise the
   * figure uses this to withhold that irreversible action until the write lands.
   */
  onUnsettledChange?: (delta: 1 | -1) => void;
}) {
  const revisionFetch = useRevisionFetch();
  const filtered = useMemo(
    () => (initialFilter ? filterLedger(rows, initialFilter) : rows),
    [rows, initialFilter],
  );

  /**
   * Corrections already applied on screen, keyed by `lineKey` — both the one
   * awaiting its send and every one already sent. Overlaid onto `rows` below
   * rather than mutating them: `rows` is server-derived and re-renders on the
   * next navigation, at which point the overlay is simply redundant.
   */
  const [applied, setApplied] = useState<ReadonlyMap<string, LedgerEdit>>(
    new Map(),
  );
  /**
   * The batch still inside its undo window, if any — ONE element for a
   * single-row correction, several for a bulk one. Always the whole array
   * that will be sent together in one request when the window closes.
   */
  const [pending, setPending] = useState<readonly LedgerEdit[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  /* ⛔ NO "WHICH ROW IS OPEN" STATE ANY MORE (22 Sep 2026). Every correctable
     row carries its own controls, so there is nothing to open and nothing to
     close. What made one-at-a-time right was that opening was a click; now
     that it is not, the state it needed would only be a way for two rows to
     disagree about which of them was editable. */

  /** Line keys the subbie has ticked for a bulk "Set all" action. */
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  /** Whether the "Set all" category menu is open. */
  const [bulkMenuOpen, setBulkMenuOpen] = useState(false);

  const post = useCallback(
    async (edits: readonly LedgerEdit[]): Promise<boolean> => {
      if (onSave) return onSave(edits);
      if (!ownership) return false;
      const res = await revisionFetch("/api/dashboard/dispositions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ownership, edits }),
      });
      return res.ok;
    },
    [onSave, ownership, revisionFetch],
  );

  /**
   * Send one deferred batch (one edit for a single-row correction, several
   * for a bulk one), reverting only ITS OWN rows if the write did not land.
   *
   * ⚠️ REVERTING ON FAILURE IS NOT OPTIONAL. Leaving the optimistic rows in
   * place after a failed write is the invisible disagreement this whole plan
   * exists to avoid: the screen would show a correction the return does not
   * carry, and nothing would say so.
   *
   * ⛔ A FUNCTIONAL DELETE OF THIS BATCH'S OWN KEYS, NEVER A SNAPSHOT RESTORE.
   * Two batches can be in flight and fail independently (a flushed single-row
   * edit and a bulk write started after it, say); a snapshot taken before
   * EITHER started would restore whatever the other one had already correctly
   * reverted, resurrecting a write that failed. Deleting only this batch's own
   * `lineKey`s cannot clobber a concurrent caller's own revert.
   */
  const flush = useCallback(
    async (edits: readonly LedgerEdit[]) => {
      try {
        let ok = false;
        try {
          ok = await post(edits);
        } catch {
          // A network rejection is the same customer outcome as a non-OK
          // response: the optimistic change did not land and must be reverted.
        }
        if (ok) {
          onSaved?.();
          return;
        }
        const failedKeys = new Set(edits.map((e) => e.lineKey));
        setApplied((prev) => {
          const next = new Map(prev);
          for (const key of failedKeys) next.delete(key);
          return next;
        });
        setFailed("We couldn't save that change. Please try again.");
      } finally {
        onUnsettledChange?.(-1);
      }
    },
    [post, onSaved, onUnsettledChange],
  );

  /**
   * ⚠️ HELD IN A REF AS WELL AS STATE so the unmount cleanup below can read the
   * CURRENT pending batch without re-subscribing (and therefore re-arming) the
   * timer on every render.
   */
  const pendingRef = useRef<readonly LedgerEdit[] | null>(null);
  pendingRef.current = pending;

  // The undo window itself. When it expires the edit is sent; `undo` clears
  // `pending` first, which cancels this effect's timer before it ever fires.
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => {
      setPending(null);
      void flush(pending);
    }, UNDO_WINDOW_MS);
    return () => clearTimeout(timer);
  }, [pending, flush]);

  // ⚠️ FLUSH ON UNMOUNT, never discard. The subbie has already seen the row
  // change, so navigating away inside the undo window must COMMIT it: silently
  // dropping the write would leave the case disagreeing with what they were
  // shown, which is the failure mode the undo window itself is designed around.
  // Deliberately empty deps — this runs once, at unmount, over whatever the ref
  // holds then.
  // biome-ignore lint/correctness/useExhaustiveDependencies: unmount-only flush
  useEffect(() => {
    return () => {
      const outstanding = pendingRef.current;
      if (outstanding) void flush(outstanding);
    };
  }, []);

  // ⛔ THE OTHER HALF OF THE SAME GUARD, for the exits React cannot see: a
  // reload, a closed tab, a typed URL. React's unmount cleanup above does NOT
  // run for those, so without this the deferred write is simply lost and the
  // subbie has been shown a change that never happened. If the dropped edit was
  // "not for the business", the line stays claimed: an over-claim they believe
  // they already corrected.
  //
  // A WARNING, NOT A FLUSH, and NOT because a flush is impossible —
  // `navigator.sendBeacon` and `fetch(..., {keepalive: true})` exist precisely
  // to make an unload-time write deliverable, and one edit is a few hundred
  // bytes against sendBeacon's 64KB cap. Three reasons it is still a warning:
  //
  //  1. IT PRESERVES UNDO. The window's whole purpose is that nothing is
  //     written until it closes. A beacon fired on unload writes an edit the
  //     subbie may have been about to retract, and the table is append-only, so
  //     that write cannot be taken back.
  //  2. It matches the repo's only existing guard of this kind
  //     (components/file-help/PrepareReturnForm.tsx), so there is one spelling
  //     of "you have unsaved work" rather than two.
  //  3. It never silently loses anything: the decision goes to the person who
  //     made the change, and choosing to stay lets the ordinary timer run and
  //     the write land.
  useEffect(() => {
    if (!pending) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      // Still required by some browsers to trigger the prompt; the string
      // itself has been ignored for years, so no copy is worth writing here.
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending]);

  const save = (edit: LedgerEdit) => {
    setFailed(null);
    // A second correction while one is still waiting: send the first
    // immediately rather than dropping it, so two edits in quick succession
    // both land and land in order. Re-editing the SAME row while its own
    // window is still open is the one exception — that outstanding entry is
    // about to be overwritten below anyway, so flushing its stale value first
    // would be a wasted, superseded request rather than a saved one.
    const outstanding = pendingRef.current;
    const isSameRowStillPending =
      outstanding !== null &&
      outstanding.length === 1 &&
      outstanding[0].lineKey === edit.lineKey;
    if (outstanding && !isSameRowStillPending) {
      void flush(outstanding);
    }
    if (!outstanding || !isSameRowStillPending) onUnsettledChange?.(1);
    setApplied((prev) => new Map(prev).set(edit.lineKey, edit));
    setPending([edit]);
  };

  const undo = () => {
    const outstanding = pending;
    if (!outstanding) return;
    setPending(null);
    onUnsettledChange?.(-1);
    setApplied((prev) => {
      const next = new Map(prev);
      for (const edit of outstanding) next.delete(edit.lineKey);
      return next;
    });
  };

  // The rows as the customer currently sees them: server truth with this
  // session's own corrections laid over it. `source: "line"` on an overlaid row
  // is the truth about it — the customer did change it — and matches what the
  // next server render will say.
  const visibleRows = useMemo(
    () =>
      filtered.map((row) => {
        const edit = applied.get(row.lineKey);
        return edit
          ? {
              ...row,
              category: edit.category,
              workUsePercent: edit.workUsePercent,
              source: "line" as const,
            }
          : row;
      }),
    [filtered, applied],
  );

  const { editable: revisionEditable } = useRevisionContext();
  const editable =
    revisionEditable && (ownership !== undefined || onSave !== undefined);

  // ⚠️ C2: THE ONE PLACE "SELECTABLE" IS DECIDED. A row with a
  // `notEditableReason` is filtered out HERE, at the source, rather than
  // filtered again when a batch is built — so "select all" cannot gather a
  // line the route would refuse, and there is never a checkbox for a control
  // that would 409 the whole batch it sits in.
  const selectableLineKeys = editable
    ? visibleRows
        .filter((r) => r.notEditableReason === null)
        .map((r) => r.lineKey)
    : [];
  const allSelected =
    selectableLineKeys.length > 0 &&
    selectableLineKeys.every((k) => selected.has(k));

  // Explicit id so the "Select all" text is a real label target. Base UI's
  // Checkbox renders a `<button role="checkbox">`, and a `<label>` WRAPPING a
  // button forwards no click, so the htmlFor pairing is what keeps the words
  // clickable — the one behaviour the native input gave us for free.
  const selectAllId = useId();

  const toggleSelected = (lineKey: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(lineKey)) next.delete(lineKey);
      else next.add(lineKey);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelected(allSelected ? new Set() : new Set(selectableLineKeys));
  };

  /**
   * Set one category (or "not for the business") on every selected row.
   * Goes through the SAME pending/undo machinery a single-row `save` does —
   * see the module doc's "MULTI-SELECT" section for why this is one request
   * for the whole batch, sent when ITS OWN undo window closes, rather than a
   * loop over the per-row path or a second, immediate write path beside it.
   */
  const applyBulkCategory = (category: ExpenseCategoryId | null) => {
    setBulkMenuOpen(false);
    setFailed(null);
    const targets = visibleRows.filter((r) => selected.has(r.lineKey));
    if (targets.length === 0) return;
    const edits: LedgerEdit[] = targets.map((row) => ({
      lineKey: row.lineKey,
      merchantKey: row.merchantKey,
      category,
      // "Not for the business" claims nothing, so its share is 0 — same rule
      // as the per-row control. Any real category keeps the row's OWN
      // existing share rather than resetting it: setting a category in bulk
      // says nothing about how much of any one payment was for work.
      workUsePercent: category === null ? 0 : row.workUsePercent,
    }));

    // Nothing is silently lost: any batch still waiting out ITS OWN undo
    // window — a single row, or an earlier bulk one — is cancelled and sent
    // NOW, in its own request, before this batch starts its own window. Same
    // rule `save` applies to a second single-row correction, generalised to
    // whatever `pending` currently holds.
    const outstanding = pendingRef.current;
    if (outstanding) {
      setPending(null);
      void flush(outstanding);
    }
    onUnsettledChange?.(1);

    // Optimistic, exactly like the per-row path: the rows change and the
    // selection bar is replaced by the SAME undo bar a single edit uses,
    // before anything is sent. `flush` (fired when this batch's own window
    // closes) reverts only THESE rows on failure — see its own doc comment
    // for why that must be a functional delete, not a snapshot restore.
    setApplied((prev) => {
      const next = new Map(prev);
      for (const edit of edits) next.set(edit.lineKey, edit);
      return next;
    });
    setSelected(new Set());
    setPending(edits);
  };

  /**
   * How many correctable payments each merchant has in view. Drives whether a
   * row gets an "Apply to all" control at all: with one, there is nothing to
   * apply it to, and a control that resolves to nothing is worse than none.
   *
   * Counted over `visibleRows`, not `rows`, so a ledger filtered to one month
   * offers to change the payments the subbie can actually see. Applying a
   * change to rows scrolled off a filter would be a change they never
   * reviewed.
   */
  const correctableByMerchant = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of visibleRows) {
      if (row.notEditableReason !== null) continue;
      counts.set(row.merchantKey, (counts.get(row.merchantKey) ?? 0) + 1);
    }
    return counts;
  }, [visibleRows]);

  /**
   * Put one row's category and work share onto every correctable payment from
   * the same merchant.
   *
   * ⚠️ IT IS THE BULK PATH, not a third write path beside it. Same
   * `LedgerEdit` shape, same optimistic overlay, same single request when the
   * same six-second undo window closes, and the same rule that any batch still
   * waiting gets sent now rather than dropped. See the module doc's
   * "MULTI-SELECT" section: two parallel pending-edit mechanisms would be free
   * to drift, and this component already carries enough state.
   *
   * ⚠️ ROWS THAT ALREADY AGREE ARE SKIPPED, which is not an optimisation. Every
   * row this writes is stamped `decidedBy: "line"`, and that tag exempts the
   * row from `reconcileGroupLines`' group-share cap — so sweeping up a row
   * that already reads the same would change nothing visible while quietly
   * lifting the cap off it.
   */
  const applyToMerchant = (source: LedgerEdit) => {
    setFailed(null);
    const targets = visibleRows.filter(
      (r) =>
        r.merchantKey === source.merchantKey &&
        r.notEditableReason === null &&
        (r.category !== source.category ||
          r.workUsePercent !== source.workUsePercent),
    );
    if (targets.length === 0) return;

    const edits: LedgerEdit[] = targets.map((row) => ({
      lineKey: row.lineKey,
      merchantKey: row.merchantKey,
      category: source.category,
      workUsePercent: source.workUsePercent,
    }));

    const outstanding = pendingRef.current;
    if (outstanding) {
      setPending(null);
      void flush(outstanding);
    }
    onUnsettledChange?.(1);

    setApplied((prev) => {
      const next = new Map(prev);
      for (const e of edits) next.set(e.lineKey, e);
      return next;
    });
    setPending(edits);
  };

  return (
    <div>
      {/* ⚠️ AN UNDO BAR, NEVER A CONFIRM DIALOG. A dialog asks a subbie to
          commit before they can see what the change did; the bar lets the row
          change at once and offers a way back. It sits ABOVE the list so it is
          on screen wherever in a four-hundred-row ledger the corrected payment
          happens to be. `aria-live` so it is announced rather than merely
          drawn. */}
      {pending ? (
        <div
          data-testid="ledger-undo"
          aria-live="polite"
          className="mb-2 flex items-center justify-between gap-3 rounded-lg bg-muted px-3 py-2 text-sm"
        >
          {/* ⚠️ IT MUST NOT SAY "SAVED". Nothing has been written yet: the
              write is what the undo window defers. Claiming a save here and
              then losing the edit to a closed tab would be a lie the subbie
              acts on, and for a "not for the business" correction it would
              leave spend claimed that they believe they removed. Singular vs
              plural is the only difference between a single-row and a bulk
              change — both wait out the identical window. */}
          <span>
            {pending.length === 1
              ? "Changed this payment."
              : `Changed ${pending.length} payments.`}
          </span>
          <Button type="button" variant="subtle-link" size="xs" onClick={undo}>
            Undo
          </Button>
        </div>
      ) : null}
      {failed ? (
        <p
          data-testid="ledger-save-error"
          aria-live="polite"
          className="mb-2 text-destructive text-sm"
        >
          {failed}
        </p>
      ) : null}
      {/* ⚠️ ONLY RENDERED WHEN THERE IS AT LEAST ONE SELECTABLE ROW — an empty
          "Select all" is a dead control. The bulk menu below is a plain
          button-and-list, deliberately NOT Base UI's Select: that component
          needs a pointerDown/pointerUp/click sequence to open and choose in
          jsdom (see `.claude/rules/design-system.md`), where a plain click
          must work. The CHECKBOXES carry no such constraint — Base UI's
          Checkbox toggles on a plain click, which this file's own suite
          proves — so they use the design system's component rather than a
          bare native input. */}
      {editable && selectableLineKeys.length > 0 ? (
        <div className="mb-2 flex flex-wrap items-center gap-3 text-muted-foreground text-xs">
          <Label
            htmlFor={selectAllId}
            className="flex items-center gap-1.5 font-normal"
          >
            <Checkbox
              id={selectAllId}
              data-testid="ledger-select-all"
              aria-label="Select every correctable payment"
              checked={allSelected}
              onCheckedChange={toggleSelectAll}
            />
            Select all
          </Label>
          {selected.size > 0 ? (
            <div
              data-testid="ledger-bulk-bar"
              className="relative flex flex-wrap items-center gap-2 rounded-lg bg-muted px-3 py-1.5"
            >
              <span>{selected.size} selected</span>
              <Button
                type="button"
                variant="secondary"
                size="xs"
                onClick={() => setBulkMenuOpen((open) => !open)}
              >
                Set all
              </Button>
              {bulkMenuOpen ? (
                // `div`/`div`, not `ul`/`li`: a list semantics is wrong here
                // (Biome's own `noNoninteractiveElementToInteractiveRole`
                // flags a `ul`/`li` carrying an interactive `option` role),
                // and this is a small custom menu, not a native select — see
                // the comment above on why Base UI's Select is not used here.
                <div
                  role="listbox"
                  aria-label="Set a category for every selected payment"
                  className="absolute top-full left-0 z-10 mt-1 flex max-w-64 flex-col gap-0.5 rounded-lg border border-border bg-popover p-1 text-foreground shadow-md"
                >
                  {TRANSACTION_CATEGORIES.map((c) => (
                    <div
                      key={c.id}
                      role="option"
                      aria-selected={false}
                      tabIndex={0}
                      className="cursor-pointer rounded-md px-2 py-1 hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                      onClick={() => applyBulkCategory(c.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          applyBulkCategory(c.id);
                        }
                      }}
                    >
                      {c.label}
                    </div>
                  ))}
                  <div
                    role="option"
                    aria-selected={false}
                    tabIndex={0}
                    className="cursor-pointer rounded-md px-2 py-1 hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                    onClick={() => applyBulkCategory(null)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        applyBulkCategory(null);
                      }
                    }}
                  >
                    Not for the business
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      {merchantTable ? (
        <ExpenseTable caption={`Payments from ${merchantTable.name}`}>
          {visibleRows.map((row) => (
            <ExpenseTableRow
              key={row.lineKey}
              testId="ledger-row"
              date={row.date}
              amountPence={row.amountPence}
              countedPence={
                merchantTable.counted && row.category !== null
                  ? Math.round((row.amountPence * row.workUsePercent) / 100)
                  : 0
              }
              selection={
                merchantTable && row.notEditableReason !== null ? (
                  <Checkbox
                    aria-label={`${row.description}, ${merchantTable.counted && row.category !== null && row.workUsePercent > 0 ? "counted" : "not counted"} as a work payment`}
                    checked={
                      merchantTable.counted &&
                      row.category !== null &&
                      row.workUsePercent > 0
                    }
                    disabled
                  />
                ) : editable && row.notEditableReason === null ? (
                  <Checkbox
                    data-testid={`ledger-select-${row.lineKey}`}
                    aria-label={`Select ${row.description}`}
                    checked={selected.has(row.lineKey)}
                    onCheckedChange={() => toggleSelected(row.lineKey)}
                  />
                ) : null
              }
              description={
                <span
                  data-testid="ledger-row-description"
                  title={row.description}
                >
                  {row.description}
                </span>
              }
              descriptionDetail={
                // The merchant's category and answer are already above this
                // table. A group-level refusal on every payment makes this
                // read-only path look unlike the selectable payment tables.
                merchantTable &&
                row.notEditableReason === "decided_as_a_whole" ? null : (
                  <div className="space-y-1 text-muted-foreground text-xs">
                    <span data-testid="ledger-row-category" className="block">
                      {row.category === null
                        ? "Not yet classified"
                        : (expenseCategoryById(row.category)?.label ??
                          "Not yet classified")}
                    </span>
                    <span className="block">{provenanceLabel(row.source)}</span>
                    {row.workUsePercent !== 100 ? (
                      <span className="block">
                        {row.workUsePercent}% for work
                      </span>
                    ) : null}
                    <EditCell
                      key={`${row.lineKey}:${row.category}:${row.workUsePercent}`}
                      row={row}
                      editable={editable}
                      onSave={save}
                      onApplyToMerchant={
                        (correctableByMerchant.get(row.merchantKey) ?? 0) > 1
                          ? applyToMerchant
                          : undefined
                      }
                      merchantPaymentCount={
                        correctableByMerchant.get(row.merchantKey) ?? 0
                      }
                      ownerCardId={ownerCardId}
                    />
                  </div>
                )
              }
              source={
                <StatementCell
                  fileIndex={row.sourceFileIndex}
                  sourceBatchId={row.sourceBatchId}
                />
              }
            />
          ))}
        </ExpenseTable>
      ) : (
        <ul data-slot="transaction-ledger" className="text-sm">
          {visibleRows.map((row) => (
            <li
              key={row.lineKey}
              data-testid="ledger-row"
              className="flex items-start gap-2 border-border border-b py-2 last:border-b-0"
            >
              {/* One checkbox per correctable row, feeding the "Set all" bar
                above — never rendered for a row `notEditableReason` has
                already declined, so a batch can never gather a line the route
                would refuse (see the module doc's C2 note). */}
              {editable && row.notEditableReason === null ? (
                // No paired `<Label>`: the row's own description is already the
                // accessible name via `aria-label`, and the visible text beside
                // it is the payment itself, which must stay clickable as a
                // disclosure rather than toggling the selection.
                <Checkbox
                  data-testid={`ledger-select-${row.lineKey}`}
                  aria-label={`Select ${row.description}`}
                  checked={selected.has(row.lineKey)}
                  onCheckedChange={() => toggleSelected(row.lineKey)}
                  className="mt-1.5 shrink-0"
                />
              ) : null}
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                {/* ⚠️ `flex-wrap` AND a minimum on the description, same as
              `GroupLines`: five-plus columns do not fit a phone, and without
              both the description is the only flexible column, so it absorbs
              every pixel the others do not want and wraps character by
              character into a ribbon (Gabriel, 10 Sep 2026). */}
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <span className="text-muted-foreground">{row.date}</span>
                  {/* Raw bank narrative, rendered as text, never as markup.
                `break-words` lets a long narrative wrap onto a second line
                rather than being truncated with no way to read the tail;
                `title` covers the pointer-device hover case. */}
                  <span
                    data-testid="ledger-row-description"
                    className="min-w-[12rem] flex-1 break-words"
                    title={row.description}
                  >
                    {row.description}
                  </span>
                  <span className="tabular-nums">
                    {formatPence(row.amountPence)}
                  </span>
                  <span
                    data-testid="ledger-row-category"
                    className="shrink-0 text-muted-foreground"
                  >
                    {row.category === null
                      ? "Not yet classified"
                      : (expenseCategoryById(row.category)?.label ??
                        "Not yet classified")}
                  </span>
                  <StatementCell
                    fileIndex={row.sourceFileIndex}
                    sourceBatchId={row.sourceBatchId}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-xs">
                  <span>{provenanceLabel(row.source)}</span>
                  {/* Only shown away from 100%: "100% for work" explains nothing and

                is noise on every single row, since 100 is the default. */}
                  {row.workUsePercent !== 100 ? (
                    <span>{row.workUsePercent}% for work</span>
                  ) : null}
                  {/* ⚠️ KEYED ON THE ROW'S CURRENT VALUES, not just its line key,
                  and MORE load-bearing now the controls never close.
                  `EditCell` seeds its draft from the row once, so without this
                  a row corrected by an "Apply to all" on a sibling, or put
                  back by Undo, would keep showing the draft it was seeded with
                  and disagree with the value printed beside it. Remounting on
                  a value change reseeds from what the row actually says. */}
                  <EditCell
                    key={`${row.lineKey}:${row.category}:${row.workUsePercent}`}
                    row={row}
                    editable={editable}
                    onSave={save}
                    onApplyToMerchant={
                      (correctableByMerchant.get(row.merchantKey) ?? 0) > 1
                        ? applyToMerchant
                        : undefined
                    }
                    merchantPaymentCount={
                      correctableByMerchant.get(row.merchantKey) ?? 0
                    }
                    ownerCardId={ownerCardId}
                  />
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * What a subbie is told instead of being offered the control.
 *
 * ⚠️ TWO SENTENCES, NOT ONE. A merchant we have never classified is a different
 * fact from one whose claim is decided as a whole, and telling someone the
 * second when the first is true sends them looking for an answer they have not
 * been asked for.
 */
const NOT_EDITABLE_COPY: Record<NotEditableReason, string> = {
  not_classified:
    "We haven't sorted this merchant out yet, so there's nothing to change on one payment.",
  decided_as_a_whole:
    "We work this merchant out as a whole, so you can't change one payment here. Change your answer about the merchant instead.",
};

/**
 * One payment's own controls: a category picker, a work share, and a way to
 * push both onto every payment from the same merchant.
 *
 * ⛔ NO "CHANGE THIS" BUTTON ANY MORE (22 Sep 2026, Gabriel). The controls used
 * to sit behind a disclosure, one row at a time. Correcting six payments meant
 * six open-change-save cycles, and on a screen whose whole purpose is
 * correcting the AI, the commonest action was three clicks deep. They are now
 * always on the row.
 *
 * ⛔ THAT MAKES "DID THIS CHANGE?" LOAD-BEARING, and it is checked before
 * anything is sent. A visible control is blurred by tabbing past it, and every
 * write here is stamped `decidedBy: "line"`, which means "an explicit, later,
 * narrower statement by the customer about this one payment" and EXEMPTS the
 * row from `reconcileGroupLines`' group-share cap. A no-op commit would
 * therefore relabel the AI's own suggestion as the customer's decision and
 * lift the cap off it. `unchanged` below is what stops that, and it is the
 * same trap the old control avoided by only existing once opened.
 *
 * ⛔ IT DECLINES RATHER THAN DOING NOTHING. A group whose claim ignores
 * per-line decisions (`LedgerRow.notEditableReason` non-null, ultimately from
 * `applyAnswers`' own `lineEditableMerchantKeys`) gets a sentence saying so
 * instead of controls, because a control that writes a row nothing reads is
 * worse than no control at all: the subbie would change it, watch the row
 * change, and find their refund unmoved with nothing to explain it.
 * `POST /api/dashboard/dispositions` refuses the same lines from the same call,
 * so this is a disclosure of a real rule rather than the rule itself.
 */
function EditCell({
  row,
  editable,
  onSave,
  onApplyToMerchant,
  merchantPaymentCount,
  ownerCardId,
}: {
  row: LedgerRow;
  editable: boolean;
  onSave: (edit: LedgerEdit) => void;
  /**
   * Push this row's category and share onto every correctable payment from the
   * same merchant. Absent when there is nothing to push it onto, so the
   * control is not rendered at all rather than rendered dead.
   */
  onApplyToMerchant?: (edit: LedgerEdit) => void;
  /** How many correctable payments this merchant has in view, for the label. */
  merchantPaymentCount: number;
  ownerCardId?: string;
}) {
  // `NOT_BUSINESS` is the sentinel for "not for the business"; a real category
  // shows as itself. Seeded from what the row currently says, so the control
  // opens agreeing with the row beside it.
  //
  // ⛔ THAT SEEDING WAS FALSE FOR THE SHARE UNTIL `buildLedger` RECONCILED IT,
  // and the gap was an over-claim rather than a cosmetic one. `row.workUsePercent`
  // used to be the raw stored value — an invented 100 for a line with no
  // disposition row — while the claim path gave that same line the group's own
  // share. Committing without touching anything therefore posted the 100 back as
  // a `"line"` row, which `reconcileGroupLines` deliberately EXEMPTS from the
  // group-share cap: six £100 payments under a 40%-private apportionment became
  // £400 against the group path's £360. `buildLedger` now passes both fields
  // through `reconciledWorkUsePercent`, the same function the claim uses, so
  // seeding from the row is safe BECAUSE the row and the claim now agree. Do not
  // reintroduce a raw share here.
  const [choice, setChoice] = useState<string>(row.category ?? NOT_BUSINESS);
  const [shareText, setShareText] = useState<string>(
    String(row.workUsePercent),
  );

  if (!editable) return null;

  if (row.notEditableReason !== null) {
    const reason = row.notEditableReason;
    return (
      // `whitespace-normal break-words`, not `shrink-0`: this sentence is
      // long enough that a narrow row needs it to wrap rather than push the
      // flex row wider than its card.
      <span
        data-testid="ledger-row-not-editable"
        className="whitespace-normal break-words"
      >
        {NOT_EDITABLE_COPY[reason]}
        {/* Only `decided_as_a_whole` gets a pointer, and only when this
            mount knows which card owns the row (`ownerCardId`): a
            merchant-level question genuinely exists for it (server-enforced
            by `POST /api/dashboard/dispositions`'s own group-decided
            refusal), so the control points somewhere real. `not_classified`
            gets none — there is nothing yet to point at. Two kinds of mount
            get none either, on the same principle (fix round 1, Gabriel): a
            control that resolves to nothing is worse than no control. One is
            a ledger with no single owning card (`AuthorizationSummary`'s,
            which groups by tax category and can span several merchant
            groups, even several different cards, in one mount). The other is
            a card with no focusable field at all: `ExpenseCardView`
            withholds `ownerCardId` there. That is narrower than "an
            `askedBelow` card": `askedBelow` also goes true on a card that DOES
            carry an answerable field for a different outstanding question
            (e.g. a rescued personal-spend card with one visible
            `personal_category` control), and such a card still gets an
            `ownerCardId`, so this pointer is not suppressed on it. The rule
            itself is unchanged; this only makes the refusal act on something
            real when there is one. */}
        {reason === "decided_as_a_whole" && ownerCardId ? (
          <>
            {" "}
            <Button
              type="button"
              variant="subtle-link"
              size="xs"
              onClick={() => {
                // Best-effort scroll-and-focus, mirroring ExpenseFormPage's
                // "Confirm answers" precedent: walk `[data-card-id]` and
                // compare with `getAttribute` rather than build a CSS
                // selector from the key, which can carry spaces. Targets the
                // MOUNTING card's own id (`ownerCardId`), never
                // `row.merchantKey`: a vehicle-aggregated card's id is the
                // vehicle's own id, not any one member merchant's, so every
                // row inside it would have targeted a card that does not
                // exist — dead exactly on the apportioned groups that
                // produce this refusal in the first place (fix round 1,
                // Gabriel).
                //
                // ⚠️ THE CARD IS ALWAYS MOUNTED WHEN THIS RUNS, so "its
                // category is collapsed" is NOT the no-op to worry about
                // (an earlier version of this comment said it was): this
                // ledger is a descendant of that very card, so reading the
                // sentence above means every ancestor is already open. What
                // can genuinely yield nothing is a card with no answerable
                // `[data-slot="field"]` control at all: `ExpenseCardView`
                // passes no `ownerCardId` for a card with zero VISIBLE
                // fields, so the control is not rendered at all rather than
                // rendered dead. That gate is `visible.length === 0`, not
                // `askedBelow`: a card can be `askedBelow` (its OTHER
                // outstanding question has no field here) while still
                // carrying a visible field for THIS one, and such a card
                // does get an `ownerCardId`. The href below therefore always
                // resolves too. Anything left is defensive: the walk simply
                // finds no control and the sentence above has already told
                // the subbie what to do instead.
                const cards =
                  document.querySelectorAll<HTMLElement>("[data-card-id]");
                for (const el of cards) {
                  if (el.getAttribute("data-card-id") !== ownerCardId) continue;
                  el.querySelector<HTMLElement>(
                    '[data-slot="field"] :is(input, select, button, [role="radio"], [role="combobox"])',
                  )?.focus();
                  break;
                }
              }}
              render={<a href={`#${ownerCardId}`} />}
            >
              Go to that question
            </Button>
          </>
        ) : null}
      </span>
    );
  }

  const notBusiness = choice === NOT_BUSINESS;
  const share = Number.parseInt(shareText, 10);
  // Refused rather than coerced: a blank or out-of-range share is a question
  // about what the customer meant, and guessing at it puts a figure they never
  // gave onto their return. The route refuses the same values.
  const shareValid = Number.isInteger(share) && share >= 0 && share <= 100;

  /**
   * What the controls currently say, or `null` when they say something we
   * refuse to write: an invalid share, or a state identical to the row's.
   *
   * The second case is the one worth knowing about. It is not an optimisation:
   * see the `unchanged` paragraph in this component's doc for why committing a
   * no-op would relabel the AI's suggestion as the customer's own decision.
   */
  const edit = (): LedgerEdit | null => {
    if (!notBusiness && !shareValid) return null;
    const category = notBusiness ? null : (choice as ExpenseCategoryId);
    // ⚠️ 0, NOT the typed share, for a line the customer has just said was not
    // for the business. Carrying a stale 100 across would record "not for the
    // business, fully work-use", which reads as a contradiction in the
    // evidence pack even though it claims nothing.
    const workUsePercent = notBusiness ? 0 : share;
    const unchanged =
      category === row.category && workUsePercent === row.workUsePercent;
    if (unchanged) return null;
    return {
      lineKey: row.lineKey,
      merchantKey: row.merchantKey,
      category,
      workUsePercent,
    };
  };

  const commit = () => {
    const next = edit();
    if (next) onSave(next);
  };

  return (
    <span className="flex w-full flex-wrap items-center gap-2">
      <Select
        items={categorySelectItems("Not for the business")}
        value={choice}
        onValueChange={(next) => {
          if (next === null) return;
          setChoice(next);
          const nb = next === NOT_BUSINESS;
          if (!nb && !shareValid) return;
          const category = nb ? null : (next as ExpenseCategoryId);
          const workUsePercent = nb ? 0 : share;
          if (
            category === row.category &&
            workUsePercent === row.workUsePercent
          )
            return;
          onSave({
            lineKey: row.lineKey,
            merchantKey: row.merchantKey,
            category,
            workUsePercent,
          });
        }}
      >
        <SelectTrigger
          aria-label={`Select category for ${row.description}`}
          className="w-full max-w-56"
        >
          <SelectValue placeholder="Choose one" />
        </SelectTrigger>
        <SelectContent>
          <CategoryOptions notBusinessLabel="Not for the business" />
        </SelectContent>
      </Select>
      {/* Hidden for "not for the business": such a line claims nothing, so a
          work share for it is a figure with no meaning. The saved value is 0,
          never whatever was last typed here. */}
      {notBusiness ? null : (
        <>
          <label className="sr-only" htmlFor={`share-${row.lineKey}`}>
            How much of it was for work?
          </label>
          <Input
            id={`share-${row.lineKey}`}
            type="number"
            inputMode="numeric"
            min={0}
            max={100}
            className="h-8 w-20"
            value={shareText}
            aria-invalid={shareValid ? undefined : true}
            onChange={(e) => setShareText(e.target.value)}
            // Blur AND Enter: a number field on a phone is dismissed by
            // tapping elsewhere, and on a keyboard by pressing Enter, and a
            // correction that only lands one of those ways is a correction
            // half the audience loses.
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              commit();
            }}
          />
          <span>% for work</span>
        </>
      )}
      {/* ⛔ RENDERED ONLY WHERE IT HAS SOMEWHERE TO GO. `onApplyToMerchant` is
          withheld when this merchant has one correctable payment in view, so
          there is no button rather than a button that changes the row it sits
          on and nothing else. Same rule as the "Go to that question" pointer
          above and `StatementCell` below. */}
      {onApplyToMerchant ? (
        <Button
          type="button"
          variant="subtle-link"
          size="xs"
          disabled={!notBusiness && !shareValid}
          // The visible text is merchant-agnostic, because a ledger row is
          // already crowded and the merchant is what the surrounding rows say.
          // The accessible name names both the count and the merchant, the
          // same split `GroupLines`' disclosure trigger uses.
          aria-label={`Apply this category and work share to all ${merchantPaymentCount} payments from ${row.merchantKey}`}
          onClick={() => {
            // ⚠️ NOT `edit()`. That returns null for a row identical to
            // itself, which is exactly the case this button exists for: the
            // subbie has already corrected THIS payment, and now wants the
            // other five to match it. What it pushes is the controls' current
            // state, and the parent skips the rows that already agree.
            if (!notBusiness && !shareValid) return;
            onApplyToMerchant({
              lineKey: row.lineKey,
              merchantKey: row.merchantKey,
              category: notBusiness ? null : (choice as ExpenseCategoryId),
              workUsePercent: notBusiness ? 0 : share,
            });
          }}
        >
          Apply to all
        </Button>
      ) : null}
    </span>
  );
}

/** Who decided this row's category, in the customer's own words. */
function provenanceLabel(source: LedgerRow["source"]): string {
  switch (source) {
    case "suggested":
      return "We suggested this";
    case "bulk":
      return "From your group answer";
    case "line":
      return "You changed this";
  }
}

/**
 * "Statement" button on one payment, opening the document it was transcribed
 * from.
 *
 * Gated on BOTH `sourceFileIndex !== null` AND an opener being present in the
 * tree, exactly like `GroupLines`' `StatementLink` — the same shared rule,
 * applied identically on both surfaces so a subbie never sees them disagree
 * about when a Statement control appears. With no opener there is genuinely
 * nothing to address (no reconciled batch, or mounted outside a
 * `StatementOpenerProvider`), and a button that does nothing when clicked is
 * a dead control, worse than no control at all (Gabriel, ruling on this
 * task's fix round 1).
 *
 * A BUTTON, not an `<a href>`: there is no URL until one is minted, the
 * bucket is private, the signed URL lives 60 seconds, and minting it is an
 * audited disclosure — a link would mean minting one per row on every page
 * load.
 */
export function StatementCell({
  fileIndex,
  sourceBatchId,
}: {
  fileIndex: number | null;
  sourceBatchId?: string | null;
}) {
  const openStatement = useStatementOpener();
  // Same fallback and the same reasoning as `GroupLines`' own link: these two
  // controls must never disagree about what they offer.
  const name = useStatementName(fileIndex, sourceBatchId);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // `=== null`, never a falsy test: 0 is the FIRST file of a batch and
  // therefore the commonest value, so `!fileIndex` would hide the button on
  // most single-file uploads.
  if (fileIndex === null || !openStatement) return null;

  return (
    <span className="shrink-0">
      <Button
        type="button"
        variant="subtle-link"
        size="xs"
        disabled={opening}
        title={name ?? undefined}
        className="max-w-full justify-start overflow-hidden"
        // The visible label is the file name, which says WHICH document but
        // not that pressing it opens one. The accessible name says both.
        aria-label={name ? `Open ${name}` : undefined}
        onClick={() => {
          setError(null);
          setOpening(true);
          openStatement(fileIndex, sourceBatchId)
            .catch((cause: unknown) => {
              setError(
                cause instanceof Error && cause.message
                  ? cause.message
                  : "We couldn't open that statement. Please try again.",
              );
            })
            .finally(() => setOpening(false));
        }}
      >
        <span className="block min-w-0 truncate font-mono underline decoration-solid underline-offset-2">
          {opening ? "Opening…" : (name ?? "Statement")}
        </span>
      </Button>
      {error ? (
        <span className="mt-0.5 block text-destructive text-xs">{error}</span>
      ) : null}
    </span>
  );
}

export function TransactionLedger(
  props: Parameters<typeof TransactionLedgerBody>[0],
) {
  return <TransactionLedgerBody {...props} />;
}
