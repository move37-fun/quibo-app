"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import type { ExpenseCategoryId } from "@/config/expense-categories";
import type { LedgerRow } from "@/lib/dispositions/ledger";
import { formatPence } from "@/lib/expense-form/copy";
import { isDefaultSelectedPayment } from "@/lib/expense-form/payment-selection";
import type { CaseOwnership } from "@/lib/upload/case-ownership";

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

  return (
    <div className="mt-3 space-y-2">
      <p className="text-muted-foreground text-sm">
        Tick only the individual payments that were for work.
      </p>
      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
      <ul className="divide-y divide-border rounded-lg border border-border">
        {rows.map((row) => {
          const checked =
            overrides.get(row.lineKey) ??
            selected(row, category, financeProvider);
          const disabled =
            row.notEditableReason !== null || saving.has(row.lineKey);
          return (
            <li key={row.lineKey} className="flex items-center gap-3 px-3 py-3">
              <Checkbox
                id={`payment-${row.lineKey}`}
                checked={checked}
                disabled={disabled}
                aria-label={`Count ${row.description} on ${row.date} as a work payment`}
                onCheckedChange={(value) => void toggle(row, value === true)}
              />
              <label
                htmlFor={`payment-${row.lineKey}`}
                className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-3 text-sm"
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium">
                    {row.description}
                  </span>
                  <span className="text-muted-foreground">{row.date}</span>
                </span>
                <span className="shrink-0 font-medium tabular-nums">
                  {formatPence(row.amountPence)}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
