"use client";

import {
  AdminTable as Table,
  AdminTableRow as TableRow,
} from "@/components/admin/AdminTable";

import {
  AdminTableHead,
  AdminTableHeader,
} from "@/components/admin/AdminTableHeader";
import { TableBody, TableCell } from "@/components/ui/table";
import { useTableSort } from "@/hooks/use-table-sort";
import type { DocumentTransactionReview } from "@/lib/admin/document-transactions";

/** The selected document's rows, with explicit processing and read-failure states. */
export function DocumentTransactions({
  review,
  fileIndex,
  cis,
}: {
  review?: DocumentTransactionReview;
  fileIndex: number;
  cis: boolean;
}) {
  const sorting = useTableSort(
    review?.kind === "ready"
      ? review.rows.filter((line) => line.sourceFileIndex === fileIndex)
      : [],
    {
      name: (line) => line.name,
      merchant: (line) => line.merchant,
      category: (line) => line.category,
    },
  );
  if (cis)
    return (
      <p className="text-sm text-muted-foreground">
        CIS statements record income and deductions, not itemised bank
        transactions. Expense categorisation does not apply.
      </p>
    );
  if (!review || review.kind === "unavailable")
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Couldn't load transaction details. Refresh to try again.
      </p>
    );
  if (review.kind === "awaiting_processing")
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {review.reason}
      </p>
    );
  if (review.pendingFiles?.[fileIndex])
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {review.pendingFiles[fileIndex]}
      </p>
    );
  // Use the authoritative parse index, not the table's display order or merchant grouping.
  const rows = sorting.rows;
  return (
    <Table
      columns={["name", "merchant", "category", "reasoning"]}
      aria-label="Review every transaction"
      className="table-fixed min-w-[640px]"
    >
      <AdminTableHeader>
        <TableRow>
          <AdminTableHead
            {...sorting.headerProps("name")}
            className="w-1/4 whitespace-normal"
          >
            Transaction name
          </AdminTableHead>
          <AdminTableHead
            {...sorting.headerProps("merchant")}
            className="w-1/6 whitespace-normal"
          >
            Merchant
          </AdminTableHead>
          <AdminTableHead
            {...sorting.headerProps("category")}
            className="w-1/5 whitespace-normal"
          >
            Category assigned by AI
          </AdminTableHead>
          <AdminTableHead className="whitespace-normal">
            AI reasoning for the assigned category
          </AdminTableHead>
        </TableRow>
      </AdminTableHeader>
      <TableBody>
        {rows.length ? (
          rows.map((line, index) => (
            <TableRow
              // biome-ignore lint/suspicious/noArrayIndexKey: read-only rows can be identical and have no persistent transaction id.
              key={index}
            >
              <TableCell className="align-top whitespace-normal break-words font-medium">
                {line.name}
              </TableCell>
              <TableCell className="align-top whitespace-normal break-words">
                {line.merchant}
              </TableCell>
              <TableCell className="align-top whitespace-normal break-words">
                {line.category}
              </TableCell>
              <TableCell className="align-top whitespace-normal break-words text-muted-foreground">
                {line.reasoning}
              </TableCell>
            </TableRow>
          ))
        ) : (
          <TableRow>
            <TableCell colSpan={4}>
              No transactions recorded for this document.
            </TableCell>
          </TableRow>
        )}
      </TableBody>
    </Table>
  );
}
