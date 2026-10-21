"use client";

import type { ReactNode } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatPence } from "@/lib/expense-form/copy";
import { cn } from "@/lib/utils";

/** Shared shadcn table shell for Questions payment and added-cost lists. */
export function ExpenseTableFrame({
  caption,
  children,
  tableClassName,
}: {
  caption: string;
  children: ReactNode;
  tableClassName?: string;
}) {
  return (
    <div className="border-border max-w-full overflow-hidden rounded-xl border bg-card">
      <Table
        className={cn(
          "min-w-[36rem] table-fixed text-[13.5px]",
          tableClassName,
        )}
      >
        <TableCaption className="sr-only">{caption}</TableCaption>
        {children}
      </Table>
    </div>
  );
}

/** The merchant payment table from the Questions reference, using shadcn Table. */
export function ExpenseTable({
  caption,
  children,
  selectAll,
  showSelectionColumn = true,
}: {
  caption: string;
  children: ReactNode;
  showSelectionColumn?: boolean;
  selectAll?: {
    checked: boolean;
    indeterminate: boolean;
    disabled: boolean;
    onCheckedChange: (checked: boolean) => void;
  };
}) {
  return (
    <ExpenseTableFrame
      caption={caption}
      tableClassName={showSelectionColumn ? undefined : "min-w-[32rem]"}
    >
      <TableHeader className="bg-muted/60">
        <TableRow className="hover:bg-transparent">
          {showSelectionColumn ? (
            <TableHead
              aria-label="Select payment"
              className="w-8 px-2 text-xs uppercase tracking-wide text-muted-foreground"
            >
              <span className="sr-only">Select payment</span>
              {selectAll ? (
                <Checkbox
                  aria-label={
                    selectAll.checked
                      ? "Deselect all payments"
                      : "Select all payments"
                  }
                  checked={selectAll.checked}
                  indeterminate={selectAll.indeterminate}
                  disabled={selectAll.disabled}
                  onCheckedChange={(checked) =>
                    selectAll.onCheckedChange(checked === true)
                  }
                />
              ) : null}
            </TableHead>
          ) : null}
          <TableHead className="w-20 px-2 text-xs uppercase tracking-wide text-muted-foreground">
            Date
          </TableHead>
          <TableHead className="w-48 px-2 text-xs uppercase tracking-wide text-muted-foreground">
            As printed on your statement
          </TableHead>
          <TableHead className="w-36 px-2 text-xs uppercase tracking-wide text-muted-foreground">
            Source
          </TableHead>
          <TableHead className="w-24 px-2 text-right text-xs uppercase tracking-wide text-muted-foreground">
            Amount
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>{children}</TableBody>
    </ExpenseTableFrame>
  );
}

const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "2-digit",
  timeZone: "UTC",
});

function displayDate(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? date : dateFormatter.format(parsed);
}

export function ExpenseTableRow({
  selection,
  showSelectionColumn = true,
  date,
  description,
  descriptionDetail,
  source,
  amountPence,
  countedPence,
  selected,
  testId,
}: {
  selection?: ReactNode;
  showSelectionColumn?: boolean;
  date: string;
  description: ReactNode;
  descriptionDetail?: ReactNode;
  source?: ReactNode;
  amountPence: number;
  countedPence: number;
  /** For selectable rows, visual inclusion follows the checkbox during saving. */
  selected?: boolean;
  testId?: string;
}) {
  const leftOut = selected === undefined ? countedPence === 0 : !selected;
  return (
    <TableRow
      data-testid={testId}
      className={cn(leftOut && "text-muted-foreground")}
    >
      {showSelectionColumn ? (
        <TableCell className="px-2 py-2 align-top">{selection}</TableCell>
      ) : null}
      <TableCell className="px-2 py-2 align-top tabular-nums">
        {displayDate(date)}
      </TableCell>
      <TableCell className="max-w-64 px-2 py-2 align-top whitespace-normal">
        <div className="space-y-1">
          <div
            className={cn(
              "font-medium text-foreground",
              leftOut && "text-muted-foreground line-through decoration-border",
            )}
          >
            {description}
          </div>
          {descriptionDetail}
        </div>
      </TableCell>
      <TableCell className="overflow-hidden px-2 py-2 align-top">
        <div
          className={cn(
            "max-w-full overflow-hidden [&_button]:max-w-full",
            leftOut && "opacity-60",
          )}
        >
          {source ?? "No source"}
        </div>
      </TableCell>
      <TableCell className="px-2 py-2 text-right align-top tabular-nums">
        <div className="flex flex-col items-end gap-0.5 leading-tight">
          <span className="font-medium text-foreground">
            {formatPence(amountPence)}
          </span>
          <span
            className={cn(
              "text-xs",
              leftOut
                ? "text-muted-foreground"
                : "font-medium text-[color:color-mix(in_srgb,var(--success)_65%,var(--foreground))]",
            )}
          >
            {formatPence(countedPence)} counted
          </span>
        </div>
      </TableCell>
    </TableRow>
  );
}
