"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { ExpenseCategoryId } from "@/config/expense-categories";
import type { LedgerRow } from "@/lib/dispositions/ledger";
import { formatPence } from "@/lib/expense-form/copy";
import { isDefaultSelectedPayment } from "@/lib/expense-form/payment-selection";
import type { CaseOwnership } from "@/lib/upload/case-ownership";
import { useStatementName, useStatementOpener } from "./StatementOpener";

function selected(
  row: LedgerRow,
  category: ExpenseCategoryId,
  financeProvider: string | null,
): boolean {
  if (row.source === "line") return row.category !== null;
  return isDefaultSelectedPayment(category, row.description, financeProvider);
}

/** One checkbox per bank payment; the selection is saved by stable line key. */
export function PaymentSelection({
  rows,
  category,
  ownership,
  financeProvider = null,
}: {
  rows: readonly LedgerRow[];
  category: ExpenseCategoryId;
  ownership: CaseOwnership;
  financeProvider?: string | null;
}) {
  const router = useRouter();
  const [overrides, setOverrides] = useState<ReadonlyMap<string, boolean>>(
    new Map(),
  );
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  async function toggle(row: LedgerRow, checked: boolean) {
    setError(null);
    setOverrides((current) => new Map(current).set(row.lineKey, checked));
    setSaving((current) => new Set(current).add(row.lineKey));
    try {
      const response = await fetch("/api/dashboard/dispositions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ownership,
          edits: [
            {
              lineKey: row.lineKey,
              merchantKey: row.merchantKey,
              category: checked ? (row.category ?? category) : null,
              workUsePercent:
                category === "travel_and_subsistence"
                  ? 100
                  : row.workUsePercent,
            },
          ],
        }),
      });
      if (!response.ok) throw new Error("save_failed");
      router.refresh();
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
   * Tick or untick every correctable payment at once, in a single batch
   * request — mirrors `TransactionLedger`'s own bulk write for the same
   * reason: one `POST` for the whole selection, never one per row.
   */
  async function setAll(checked: boolean) {
    setError(null);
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
      const response = await fetch("/api/dashboard/dispositions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ownership,
          edits: targets.map((row) => ({
            lineKey: row.lineKey,
            merchantKey: row.merchantKey,
            category: checked ? (row.category ?? category) : null,
            workUsePercent:
              category === "travel_and_subsistence" ? 100 : row.workUsePercent,
          })),
        }),
      });
      if (!response.ok) throw new Error("save_failed");
      router.refresh();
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

  const correctable = rows.filter((r) => r.notEditableReason === null);

  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground text-sm">
          Tick only the individual payments that were for work.
        </p>
        {correctable.length > 1 ? (
          <div className="flex shrink-0 gap-2">
            <Button
              type="button"
              variant="subtle-link"
              size="xs"
              onClick={() => void setAll(true)}
            >
              Tick all
            </Button>
            <Button
              type="button"
              variant="subtle-link"
              size="xs"
              onClick={() => void setAll(false)}
            >
              Untick all
            </Button>
          </div>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
      <ul className="divide-y divide-border rounded-lg border border-border">
        {rows.map((row) => (
          <PaymentRow
            key={row.lineKey}
            row={row}
            checked={
              overrides.get(row.lineKey) ??
              selected(row, category, financeProvider)
            }
            disabled={row.notEditableReason !== null || saving.has(row.lineKey)}
            onToggle={(checked) => void toggle(row, checked)}
          />
        ))}
      </ul>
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
  checked,
  disabled,
  onToggle,
}: {
  row: LedgerRow;
  checked: boolean;
  disabled: boolean;
  onToggle: (checked: boolean) => void;
}) {
  const openStatement = useStatementOpener();
  const statementName = useStatementName(row.sourceFileIndex);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);

  return (
    <li className="flex flex-wrap items-center gap-3 px-3 py-3">
      <Checkbox
        id={`payment-${row.lineKey}`}
        checked={checked}
        disabled={disabled}
        aria-label={`Count ${row.description} on ${row.date} as a work payment`}
        onCheckedChange={(value) => onToggle(value === true)}
      />
      <label
        htmlFor={`payment-${row.lineKey}`}
        className="flex min-w-0 flex-1 cursor-pointer flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm"
      >
        <span className="min-w-0">
          <span className="block truncate font-medium">{row.description}</span>
          <span className="text-muted-foreground">{row.date}</span>
        </span>
        <span className="shrink-0 font-medium tabular-nums">
          {formatPence(row.amountPence)}
        </span>
      </label>
      {row.sourceFileIndex !== null && openStatement ? (
        <span className="shrink-0">
          <Button
            type="button"
            variant="subtle-link"
            size="xs"
            disabled={opening}
            aria-label={statementName ? `Open ${statementName}` : undefined}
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
            {opening ? "Opening…" : (statementName ?? "Statement")}
          </Button>
          {openError ? (
            <span className="mt-0.5 block text-destructive text-xs">
              {openError}
            </span>
          ) : null}
        </span>
      ) : null}
    </li>
  );
}
