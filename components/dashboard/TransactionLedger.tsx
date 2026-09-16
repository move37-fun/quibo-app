"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { expenseCategoryById } from "@/config/expense-categories";
import {
  filterLedger,
  type LedgerFilter,
  type LedgerRow,
} from "@/lib/dispositions/ledger";
import { formatPence } from "@/lib/statement-parse/money";
import { useStatementOpener } from "./StatementOpener";

/**
 * Every payment in a case, one row each, read-only.
 *
 * WHY THIS EXISTS. `GroupLines` discloses the payments behind ONE merchant
 * group, nested inside the question that group is answering; this is the flat
 * view across every group at once (`buildLedger`, Task 9), which is what lets
 * a subbie find a specific payment or check the whole case rather than one
 * group at a time. Presentational only: it renders `LedgerRow` values and
 * decides nothing about categorisation. Editing (Task 11) and multi-select
 * (Task 12) build on top of this component; it stays read-only on purpose so
 * a reviewer can accept or reject the table without also reviewing a write
 * path.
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
 */
export function TransactionLedger({
  rows,
  initialFilter,
}: {
  rows: readonly LedgerRow[];
  initialFilter?: LedgerFilter;
}) {
  const visibleRows = useMemo(
    () => (initialFilter ? filterLedger(rows, initialFilter) : rows),
    [rows, initialFilter],
  );

  return (
    <ul data-slot="transaction-ledger" className="text-sm">
      {visibleRows.map((row) => (
        <li
          key={row.lineKey}
          data-testid="ledger-row"
          className="flex flex-col gap-1 border-border border-b py-2 last:border-b-0"
        >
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
            <span className="tabular-nums">{formatPence(row.amountPence)}</span>
            <span className="shrink-0 text-muted-foreground">
              {row.category === null
                ? "Not yet classified"
                : (expenseCategoryById(row.category)?.label ??
                  "Not yet classified")}
            </span>
            <StatementCell fileIndex={row.sourceFileIndex} />
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-xs">
            <span>{provenanceLabel(row.source)}</span>
            {/* Only shown away from 100%: "100% for work" explains nothing and
                is noise on every single row, since 100 is the default. */}
            {row.workUsePercent !== 100 ? (
              <span>{row.workUsePercent}% for work</span>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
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
function StatementCell({ fileIndex }: { fileIndex: number | null }) {
  const openStatement = useStatementOpener();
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
        onClick={() => {
          setError(null);
          setOpening(true);
          openStatement(fileIndex)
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
        {opening ? "Opening…" : "Statement"}
      </Button>
      {error ? (
        <span className="mt-0.5 block text-destructive text-xs">{error}</span>
      ) : null}
    </span>
  );
}
