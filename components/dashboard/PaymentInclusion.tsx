"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  RevisionFields,
  useRevisionFetch,
} from "@/components/return-revisions/RevisionContext";
import {
  ExpenseTable,
  ExpenseTableRow,
} from "@/components/shadcn-studio/table/table-01";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { ExpenseCategoryId } from "@/config/expense-categories";
import type { LedgerRow } from "@/lib/dispositions/ledger";
import type { DispositionEdit } from "@/lib/dispositions/store";
import type { CaseOwnership } from "@/lib/upload/case-ownership";
import { useStatementName, useStatementOpener } from "./StatementOpener";

/**
 * A payment's starting tick state for `PaymentInclusion` — deliberately the
 * OPPOSITE default from `PaymentSelection`'s `selected()`. Every payment here
 * starts CHECKED, from `row.category !== null`: whatever the merchant
 * group's own confirm/`group_work_amount` answer already claims for this
 * payment. Mounting this control must never itself shrink a claim already
 * accepted elsewhere on the page — see `excludablePaymentCategory`'s own doc
 * for why these categories are normally all business for a subbie, unlike
 * van/travel's genuinely mixed spend.
 */
function selected(row: LedgerRow): boolean {
  return row.category !== null;
}

/**
 * One checkbox per bank payment, for pulling ONE wrong payment back out of an
 * otherwise-accepted merchant group (materials, tools & equipment, clothing,
 * phone, professional fees, "other"). Unticking the final payment, or using
 * the header checkbox, declines the merchant when that choice is available,
 * just like selecting "All personal" on the card above.
 *
 * Partial selections write the same `POST /api/dashboard/dispositions` shape
 * as `TransactionLedger`'s `EditCell`, with the same `notEditableReason` gate.
 * Clearing the whole merchant uses its confirmation answer instead, so a
 * zero-claim merchant reads back as the customer's reversible All personal
 * choice. It does not use `PaymentSelection`'s separate travel/van rules.
 *
 * Unticking writes `{ category: null, workUsePercent: 0 }` — "not for the
 * business", the same convention `EditCell`'s `notBusiness` path uses.
 * Re-ticking restores `{ category, workUsePercent: row.groupWorkUsePercent }`
 * — the group's OWN current answer, read from `groupWorkUsePercent` rather
 * than `row.workUsePercent`, because the latter is frozen at whatever a
 * `"line"` row last stored (0, once excluded) and would otherwise silently
 * cap a re-included payment at nothing, or — read the other way — restoring
 * from a guessed 100% would UNCAP it past the group's real share, which
 * `reconciledWorkUsePercent` never corrects for a `"line"` row. See
 * `LedgerRow.groupWorkUsePercent`'s own doc.
 */
function PaymentInclusionBody({
  rows,
  category,
  ownership,
  merchantName,
  claimConfirmed = true,
  onSave,
  onDeclineMerchant,
  selectedLineKeys,
  onSelectionChange,
  selectionLocked = false,
  showInstruction = true,
}: {
  rows: readonly LedgerRow[];
  category: ExpenseCategoryId;
  ownership: CaseOwnership;
  merchantName?: string;
  claimConfirmed?: boolean;
  onSave?: (edits: readonly DispositionEdit[]) => Promise<boolean>;
  onDeclineMerchant?: () => Promise<boolean>;
  selectedLineKeys?: ReadonlySet<string>;
  onSelectionChange?: (keys: readonly string[]) => Promise<boolean>;
  selectionLocked?: boolean;
  showInstruction?: boolean;
}) {
  const revisionFetch = useRevisionFetch();
  const router = useRouter();
  const [overrides, setOverrides] = useState<ReadonlyMap<string, boolean>>(
    new Map(),
  );
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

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

  function editFor(row: LedgerRow, checked: boolean) {
    return {
      lineKey: row.lineKey,
      merchantKey: row.merchantKey,
      category: checked ? category : null,
      workUsePercent: checked ? (row.groupWorkUsePercent ?? 100) : 0,
    };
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

  async function declineMerchant() {
    if (!onDeclineMerchant) return;
    try {
      if (!(await onDeclineMerchant())) throw new Error("save_failed");
    } catch {
      setError("We couldn't save this merchant. Please try again.");
    }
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
    if (
      !checked &&
      onDeclineMerchant &&
      rows.every(
        (candidate) =>
          candidate.lineKey === row.lineKey ||
          !(overrides.get(candidate.lineKey) ?? selected(candidate)),
      )
    ) {
      await declineMerchant();
      return;
    }
    setOverrides((current) => new Map(current).set(row.lineKey, checked));
    setSaving((current) => new Set(current).add(row.lineKey));
    try {
      if (!(await saveEdits([editFor(row, checked)])))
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
        const next = new Set(current);
        next.delete(row.lineKey);
        return next;
      });
    }
  }

  /**
   * Tick every correctable payment in one disposition batch. Clearing all uses
   * the merchant's All personal answer when available; elsewhere it retains
   * the same single-batch disposition fallback.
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
    if (!checked && onDeclineMerchant) {
      await declineMerchant();
      return;
    }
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
      if (!(await saveEdits(targets.map((row) => editFor(row, checked)))))
        throw new Error("save_failed");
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
      selected(row),
  ).length;

  return (
    <div className="space-y-2">
      {showInstruction ? (
        <p className="text-muted-foreground text-sm">
          {onSelectionChange
            ? "Tick each payment that was wholly for work."
            : "Untick anything here that was not for work."}
        </p>
      ) : null}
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
                // Keep the header mounted; the controlled merchant queues clicks
                // while standalone disposition saves still lock bulk selection.
                disabled:
                  selectionLocked ||
                  (onSelectionChange === undefined && saving.size > 0),
                onCheckedChange: (checked) => void setAll(checked),
              }
            : undefined
        }
      >
        {rows.map((row) => (
          <InclusionRow
            key={row.lineKey}
            row={row}
            claimConfirmed={claimConfirmed}
            checked={
              overrides.get(row.lineKey) ??
              selectedLineKeys?.has(row.lineKey) ??
              selected(row)
            }
            disabled={
              selectionLocked ||
              (onSelectionChange === undefined &&
                row.notEditableReason !== null) ||
              (onSelectionChange === undefined && saving.has(row.lineKey))
            }
            onToggle={(checked) => void toggle(row, checked)}
          />
        ))}
      </ExpenseTable>
    </div>
  );
}

/**
 * One payment's row, split out from `PaymentInclusion` purely so
 * `useStatementName` (a hook) has a component of its own to call from —
 * calling it once per row inside `rows.map()` on the parent would call a
 * hook from a loop, which React disallows. Same split `TransactionLedger`'s
 * own `StatementCell` and `PaymentSelection`'s own `PaymentRow` make for the
 * identical reason.
 */
function InclusionRow({
  row,
  claimConfirmed,
  checked,
  disabled,
  onToggle,
}: {
  row: LedgerRow;
  claimConfirmed: boolean;
  checked: boolean;
  disabled: boolean;
  onToggle: (checked: boolean) => void;
}) {
  const openStatement = useStatementOpener();
  const statementName = useStatementName(row.sourceFileIndex);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const share =
    row.category === null
      ? (row.groupWorkUsePercent ?? row.workUsePercent)
      : row.workUsePercent;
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
          id={`payment-inclusion-${row.lineKey}`}
          checked={checked}
          disabled={disabled}
          aria-label={`Count ${row.description} on ${row.date} as a work payment`}
          onCheckedChange={(value) => onToggle(value === true)}
        />
      }
      description={
        <label
          htmlFor={`payment-inclusion-${row.lineKey}`}
          className="cursor-pointer"
        >
          {row.description}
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
                openStatement(row.sourceFileIndex ?? 0)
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

export function PaymentInclusion(
  props: Parameters<typeof PaymentInclusionBody>[0],
) {
  return (
    <RevisionFields>
      <PaymentInclusionBody {...props} />
    </RevisionFields>
  );
}
