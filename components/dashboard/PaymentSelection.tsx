"use client";

import { Info } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  RevisionFields,
  useRevisionFetch,
} from "@/components/return-revisions/RevisionContext";
import {
  ExpenseTable,
  ExpenseTableRow,
} from "@/components/shadcn-studio/table/table-01";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { ExpenseCategoryId } from "@/config/expense-categories";
import type { LedgerRow } from "@/lib/dispositions/ledger";
import type { DispositionEdit } from "@/lib/dispositions/store";
import {
  isDefaultSelectedPayment,
  isVanFinancePayment,
} from "@/lib/expense-form/payment-selection";
import type { CaseOwnership } from "@/lib/upload/case-ownership";
import { useStatementName, useStatementOpener } from "./StatementOpener";

export const PAYMENT_SELECTION_INSTRUCTION =
  "Tick only the individual payments that were for work.";

/** Shared warning for categories where each work payment must be selected. */
export function PaymentSelectionNotice() {
  return (
    <Alert role="note" className="border-primary/40 bg-primary/15 px-3 py-3">
      <Info aria-hidden="true" />
      <AlertDescription className="font-semibold text-foreground">
        {PAYMENT_SELECTION_INSTRUCTION}
      </AlertDescription>
    </Alert>
  );
}

function selected(
  row: LedgerRow,
  category: ExpenseCategoryId,
  financeProvider: string | null,
): boolean {
  if (row.source === "line") return row.category !== null;
  return isDefaultSelectedPayment(category, row.description, financeProvider);
}

function workShare(row: LedgerRow, category: ExpenseCategoryId): number {
  if (category === "travel_and_subsistence") return 100;
  if (
    category === "motor_and_fuel" &&
    (row.category === null || row.category === "motor_and_fuel")
  )
    return row.groupWorkUsePercent ?? row.workUsePercent;
  return row.category === null
    ? (row.groupWorkUsePercent ?? 100)
    : row.workUsePercent;
}

/** One checkbox per bank payment; the selection is saved by stable line key. */
function PaymentSelectionBody({
  rows,
  category,
  ownership,
  financeProvider = null,
  merchantName,
  claimConfirmed = true,
  confirmationAnswered = false,
  onConfirm,
  onSave,
  showInstruction = true,
  selectedLineKeys,
  onSelectionChange,
}: {
  rows: readonly LedgerRow[];
  category: ExpenseCategoryId;
  ownership: CaseOwnership;
  financeProvider?: string | null;
  merchantName?: string;
  claimConfirmed?: boolean;
  confirmationAnswered?: boolean;
  onConfirm?: () => Promise<boolean>;
  onSave?: (edits: readonly DispositionEdit[]) => Promise<boolean>;
  showInstruction?: boolean;
  selectedLineKeys?: ReadonlySet<string>;
  onSelectionChange?: (keys: readonly string[]) => Promise<boolean>;
}) {
  const revisionFetch = useRevisionFetch();
  const router = useRouter();
  const [overrides, setOverrides] = useState<ReadonlyMap<string, boolean>>(
    new Map(),
  );
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [confirmedLocally, setConfirmedLocally] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const firstDecisionInFlight = useRef(false);
  const queuedFirstDecision = useRef(
    new Map<string, { row: LedgerRow; checked: boolean }>(),
  );

  useEffect(() => {
    if (!selectedLineKeys) return;
    // Release optimistic values once the parent has accepted them, so later
    // merchant-level choices can change the same rows.
    setOverrides((current) => {
      const next = new Map(current);
      for (const [key, checked] of current) {
        if (selectedLineKeys.has(key) === checked) next.delete(key);
      }
      return next.size === current.size ? current : next;
    });
  }, [selectedLineKeys]);

  async function confirmSelection() {
    if (!onConfirm || confirmationAnswered || confirmedLocally) return true;
    setConfirming(true);
    try {
      if (!(await onConfirm())) throw new Error("confirm_failed");
      setConfirmedLocally(true);
      return true;
    } catch {
      setError("We couldn't confirm those payments. Please try again.");
      return false;
    } finally {
      setConfirming(false);
    }
  }

  async function saveEdits(edits: readonly DispositionEdit[]) {
    if (onSave) return onSave(edits);
    const response = await revisionFetch("/api/dashboard/dispositions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ownership, edits }),
    });
    if (response.ok) router.refresh();
    return response.ok;
  }

  function editFor(candidate: LedgerRow, include: boolean): DispositionEdit {
    return {
      lineKey: candidate.lineKey,
      merchantKey: candidate.merchantKey,
      category: include ? (candidate.category ?? category) : null,
      workUsePercent:
        category === "travel_and_subsistence"
          ? 100
          : include
            ? workShare(candidate, category)
            : candidate.workUsePercent,
    };
  }

  async function toggle(row: LedgerRow, checked: boolean) {
    setError(null);
    if (onSelectionChange && selectedLineKeys) {
      const next = new Set(selectedLineKeys);
      if (checked) next.add(row.lineKey);
      else next.delete(row.lineKey);
      setOverrides((current) => new Map(current).set(row.lineKey, checked));
      setSaving((current) => new Set(current).add(row.lineKey));
      try {
        if (!(await onSelectionChange([...next])))
          throw new Error("save_failed");
      } catch {
        setOverrides((current) => {
          const next = new Map(current);
          next.delete(row.lineKey);
          return next;
        });
        setError("We couldn't save that payment. Please try again.");
      } finally {
        setSaving((current) => {
          const result = new Set(current);
          result.delete(row.lineKey);
          return result;
        });
      }
      return;
    }
    setOverrides((current) => new Map(current).set(row.lineKey, checked));
    setSaving((current) => new Set(current).add(row.lineKey));
    // The first decision writes every sibling's starting state. Hold later
    // clicks until that batch lands, then apply their newer choices in order.
    if (firstDecisionInFlight.current) {
      queuedFirstDecision.current.set(row.lineKey, { row, checked });
      return;
    }
    const firstDecision =
      onConfirm !== undefined && !confirmationAnswered && !confirmedLocally;
    if (firstDecision) firstDecisionInFlight.current = true;
    let firstSaved = false;
    let confirmationRequested = false;
    let pendingQueued = new Map<string, { row: LedgerRow; checked: boolean }>();
    try {
      // The first tick also records every untouched sibling as unticked.
      // Otherwise the following group confirmation would fan out an all-work
      // answer and silently count those siblings.
      const targets = firstDecision
        ? rows.filter((candidate) => candidate.notEditableReason === null)
        : [row];
      if (
        !(await saveEdits(
          targets.map((candidate) => {
            const include =
              candidate.lineKey === row.lineKey
                ? checked
                : (overrides.get(candidate.lineKey) ??
                  selected(candidate, category, financeProvider));
            return editFor(candidate, include);
          }),
        ))
      )
        throw new Error("save_failed");
      firstSaved = true;
      if (checked) {
        if (!(await confirmSelection())) throw new Error("confirm_failed");
        confirmationRequested = true;
      }
      while (firstDecision && queuedFirstDecision.current.size > 0) {
        pendingQueued = queuedFirstDecision.current;
        queuedFirstDecision.current = new Map();
        if (
          !(await saveEdits(
            [...pendingQueued.values()].map(
              ({ row: candidate, checked: include }) =>
                editFor(candidate, include),
            ),
          ))
        )
          throw new Error("save_failed");
        const needsConfirmation =
          !confirmationRequested &&
          [...pendingQueued.values()].some(({ checked: include }) => include);
        const savedKeys = [...pendingQueued.keys()];
        setSaving((current) => {
          const next = new Set(current);
          for (const key of savedKeys) next.delete(key);
          return next;
        });
        pendingQueued = new Map();
        if (needsConfirmation) {
          if (!(await confirmSelection())) throw new Error("confirm_failed");
          confirmationRequested = true;
        }
      }
    } catch {
      setOverrides((current) => {
        const next = new Map(current);
        if (!firstSaved) next.delete(row.lineKey);
        for (const key of pendingQueued.keys()) next.delete(key);
        for (const key of queuedFirstDecision.current.keys()) next.delete(key);
        return next;
      });
      setError(
        (current) =>
          current ?? "We couldn't save that payment. Please try again.",
      );
    } finally {
      const queuedKeys = [
        ...pendingQueued.keys(),
        ...queuedFirstDecision.current.keys(),
      ];
      queuedFirstDecision.current.clear();
      firstDecisionInFlight.current = false;
      setSaving((current) => {
        const next = new Set(current);
        next.delete(row.lineKey);
        for (const key of queuedKeys) next.delete(key);
        return next;
      });
    }
  }

  // Identify finance payments so the customer can avoid claiming a van
  // purchase twice. Identification never selects the payment for them.
  const financeBadged = (row: LedgerRow) =>
    category === "motor_and_fuel" &&
    isVanFinancePayment(row.description, financeProvider);

  // A row's share can differ from its neighbours, and an excluded line stores
  // zero. Never present one row's percentage as the rule for the entire list.
  const hasPrivateUse =
    category === "motor_and_fuel" &&
    rows.some(
      (row) =>
        (row.workUsePercent > 0 && row.workUsePercent < 100) ||
        ((row.groupWorkUsePercent ?? 100) > 0 &&
          (row.groupWorkUsePercent ?? 100) < 100),
    );
  /**
   * Tick or untick every correctable payment at once, in a single batch
   * request — mirrors `TransactionLedger`'s own bulk write for the same
   * reason: one `POST` for the whole selection, never one per row.
   */
  async function setAll(checked: boolean) {
    setError(null);
    if (onSelectionChange) {
      setOverrides((current) => {
        const next = new Map(current);
        for (const row of rows) next.set(row.lineKey, checked);
        return next;
      });
      const keys = checked ? rows.map((row) => row.lineKey) : [];
      if (!(await onSelectionChange(keys))) {
        setOverrides((current) => {
          const next = new Map(current);
          for (const row of rows) next.delete(row.lineKey);
          return next;
        });
        setError("We couldn't save those payments. Please try again.");
      }
      return;
    }
    const targets = rows.filter((r) => r.notEditableReason === null);
    if (targets.length === 0) return;
    setOverrides((current) => {
      const next = new Map(current);
      for (const row of targets) next.set(row.lineKey, checked);
      return next;
    });
    setSaving((current) => {
      const next = new Set(current);
      for (const row of targets) next.add(row.lineKey);
      return next;
    });
    try {
      if (
        !(await saveEdits(
          targets.map((row) => ({
            lineKey: row.lineKey,
            merchantKey: row.merchantKey,
            category: checked ? (row.category ?? category) : null,

            workUsePercent:
              category === "travel_and_subsistence"
                ? 100
                : checked
                  ? workShare(row, category)
                  : row.workUsePercent,
          })),
        ))
      )
        throw new Error("save_failed");
      if (checked) await confirmSelection();
    } catch {
      setOverrides((current) => {
        const next = new Map(current);
        for (const row of targets) next.delete(row.lineKey);
        return next;
      });
      setError("We couldn't save those payments. Please try again.");
    } finally {
      setSaving((current) => {
        const next = new Set(current);
        for (const row of targets) next.delete(row.lineKey);
        return next;
      });
    }
  }

  const correctable = rows.filter(
    (r) => onSelectionChange || r.notEditableReason === null,
  );
  const selectedCorrectableCount = correctable.filter(
    (row) =>
      overrides.get(row.lineKey) ??
      selectedLineKeys?.has(row.lineKey) ??
      selected(row, category, financeProvider),
  ).length;
  return (
    <div className="space-y-2">
      {showInstruction ? <PaymentSelectionNotice /> : null}
      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
      <ExpenseTable
        caption={`Payments from ${merchantName ?? "this merchant"}`}
        selectAll={
          correctable.length > 0
            ? {
                checked: selectedCorrectableCount === correctable.length,
                indeterminate:
                  selectedCorrectableCount > 0 &&
                  selectedCorrectableCount < correctable.length,
                disabled:
                  confirming ||
                  (onSelectionChange === undefined && saving.size > 0),
                onCheckedChange: (checked) => void setAll(checked),
              }
            : undefined
        }
      >
        {rows.map((row) => (
          <PaymentRow
            key={row.lineKey}
            row={row}
            category={category}
            claimConfirmed={claimConfirmed}
            financeBadged={financeBadged(row)}
            checked={
              overrides.get(row.lineKey) ??
              selectedLineKeys?.has(row.lineKey) ??
              selected(row, category, financeProvider)
            }
            disabled={
              (onSelectionChange === undefined &&
                row.notEditableReason !== null) ||
              (onSelectionChange === undefined && saving.has(row.lineKey))
            }
            onToggle={(checked) => void toggle(row, checked)}
          />
        ))}
      </ExpenseTable>
      {!hasPrivateUse ? null : (
        <p className="text-muted-foreground text-xs">
          Private use is taken off work payments where a reduced work-use share
          applies.
        </p>
      )}
    </div>
  );
}

/**
 * One payment's row, split out from `PaymentSelection` purely so
 * `useStatementName` (a hook) has a component of its own to call from —
 * calling it once per row inside `rows.map()` on the parent would call a
 * hook from a loop, which React disallows. Same split `TransactionLedger`'s
 * own `StatementCell` makes for the identical reason.
 */
function PaymentRow({
  row,
  category,
  claimConfirmed,
  financeBadged,
  checked,
  disabled,
  onToggle,
}: {
  row: LedgerRow;
  category: ExpenseCategoryId;
  claimConfirmed: boolean;
  financeBadged: boolean;
  checked: boolean;
  disabled: boolean;
  onToggle: (checked: boolean) => void;
}) {
  const openStatement = useStatementOpener();
  const statementName = useStatementName(
    row.sourceFileIndex,
    row.sourceBatchId,
  );
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const share = workShare(row, category);
  const countedPence =
    checked && claimConfirmed ? Math.round((row.amountPence * share) / 100) : 0;

  return (
    <ExpenseTableRow
      date={row.date}
      amountPence={row.amountPence}
      countedPence={countedPence}
      selected={checked}
      selection={
        <Checkbox
          id={`payment-${row.lineKey}`}
          checked={checked}
          disabled={disabled}
          aria-label={`Count ${row.description} on ${row.date} as a work payment`}
          onCheckedChange={(value) => onToggle(value === true)}
        />
      }
      description={
        <label
          htmlFor={`payment-${row.lineKey}`}
          className="flex cursor-pointer flex-wrap items-center gap-1.5"
        >
          {row.description}
          {financeBadged ? (
            <Badge className="px-1.5 py-0 text-[10px] uppercase tracking-wide">
              Finance
            </Badge>
          ) : null}
        </label>
      }
      source={
        row.sourceFileIndex !== null && openStatement ? (
          <span>
            <Button
              type="button"
              variant="subtle-link"
              size="xs"
              disabled={opening}
              aria-label={statementName ? `Open ${statementName}` : undefined}
              title={statementName ?? undefined}
              className="w-full justify-start overflow-hidden"
              onClick={() => {
                setOpenError(null);
                setOpening(true);
                openStatement(row.sourceFileIndex ?? 0, row.sourceBatchId)
                  .catch((cause: unknown) => {
                    setOpenError(
                      cause instanceof Error && cause.message
                        ? cause.message
                        : "We couldn't open that statement. Please try again.",
                    );
                  })
                  .finally(() => setOpening(false));
              }}
            >
              <span className="block min-w-0 truncate font-mono underline decoration-solid underline-offset-2">
                {opening ? "Opening…" : (statementName ?? "Statement")}
              </span>
            </Button>
            {openError ? (
              <span className="mt-0.5 block text-destructive text-xs">
                {openError}
              </span>
            ) : null}
          </span>
        ) : null
      }
    />
  );
}

export function PaymentSelection(
  props: Parameters<typeof PaymentSelectionBody>[0],
) {
  return (
    <RevisionFields>
      <PaymentSelectionBody {...props} />
    </RevisionFields>
  );
}
