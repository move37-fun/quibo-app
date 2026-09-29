"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { ExpenseCategoryId } from "@/config/expense-categories";
import type { LedgerRow } from "@/lib/dispositions/ledger";
import type { DispositionEdit } from "@/lib/dispositions/store";
import { formatPence } from "@/lib/expense-form/copy";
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
 * professional fees, "other") — never the whole group's own answer, which
 * stays exactly as answered on the card above.
 *
 * ⛔ WRITES THE SAME `POST /api/dashboard/dispositions` SHAPE
 * `TransactionLedger`'s `EditCell` already writes for these categories, and
 * is gated by the SAME `notEditableReason` — this is a simpler front end onto
 * the identical, already-safe per-line disposition mechanism, not a new one.
 * It never touches `requiresPaymentSelection` or `apply.ts`'s claim
 * computation, which is exactly what going through `PaymentSelection`
 * instead would have done (see that predicate's own doc for the near-miss).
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
export function PaymentInclusion({
  rows,
  category,
  ownership,
  onSave,
}: {
  rows: readonly LedgerRow[];
  category: ExpenseCategoryId;
  ownership: CaseOwnership;
  onSave?: (edits: readonly DispositionEdit[]) => Promise<boolean>;
}) {
  const router = useRouter();
  const [overrides, setOverrides] = useState<ReadonlyMap<string, boolean>>(
    new Map(),
  );
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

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
    const response = await fetch("/api/dashboard/dispositions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ownership, edits }),
    });
    if (response.ok) router.refresh();
    return response.ok;
  }

  async function toggle(row: LedgerRow, checked: boolean) {
    setError(null);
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

  const correctable = rows.filter((r) => r.notEditableReason === null);

  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground text-sm">
          Untick anything here that was not for work.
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
          <InclusionRow
            key={row.lineKey}
            row={row}
            checked={overrides.get(row.lineKey) ?? selected(row)}
            disabled={row.notEditableReason !== null || saving.has(row.lineKey)}
            onToggle={(checked) => void toggle(row, checked)}
          />
        ))}
      </ul>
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
        id={`payment-inclusion-${row.lineKey}`}
        checked={checked}
        disabled={disabled}
        aria-label={`Count ${row.description} on ${row.date} as a work payment`}
        onCheckedChange={(value) => onToggle(value === true)}
      />
      <label
        htmlFor={`payment-inclusion-${row.lineKey}`}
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
