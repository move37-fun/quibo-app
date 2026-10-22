"use client";

import { CreditCard, FileText, Landmark } from "lucide-react";
import Link from "next/link";
import { Fragment, type ReactNode, useRef, useState } from "react";
import { AdminTableRow as TableRow } from "@/components/admin/AdminTable";
import {
  DocumentDetails,
  documentSize,
  documentType,
} from "@/components/admin/DocumentDetails";
import { FileLink } from "@/components/admin/FileLink";
import type { DocumentBatch } from "@/components/admin/LeadDocuments";
import type { ParseRowView } from "@/components/admin/ParseRunner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { TableBody, TableCell } from "@/components/ui/table";
import type { DocumentType } from "@/lib/documents/types";

const categories = [
  { id: "cis", label: "CIS statements", icon: FileText },
  { id: "bank", label: "Bank statements", icon: Landmark },
  { id: "credit_card", label: "Credit card statements", icon: CreditCard },
] as const;

/** One display-order/filter rule for document pagination and live parse rows. */
export function documentCategoryRows<
  T extends Pick<ParseRowView, "file" | "index">,
>(
  batch: DocumentBatch,
  rows: readonly T[],
  id: string,
  typeFilter: DocumentType | "all",
  search: string,
  sort: string,
): T[] {
  const categoryRows = rows.filter(({ file }) => {
    const metadata = batch.files.find((entry) => entry.path === file.path);
    if (batch.canonical && !metadata?.documentId) return false;
    if (
      search &&
      !`${file.name} ${batch.leadName ?? ""}`
        .toLowerCase()
        .includes(search.toLowerCase())
    )
      return false;
    return (
      (batch.kind === "cis" ? "cis" : (metadata?.sourceType ?? "bank")) === id
    );
  });
  // Sorting changes display order only; row.index still addresses the
  // live processing manifest and remains the value sent to parse routes.
  categoryRows.sort((a, b) => {
    const value = (row: T) => {
      const file = batch.files.find((file) => file.path === row.file.path);
      return sort.startsWith("name:")
        ? row.file.name
        : sort.startsWith("size_bytes:")
          ? (file?.size ?? 0)
          : (file?.uploadedAt ?? batch.receivedAt ?? "");
    };
    const left = value(a),
      right = value(b);
    return (
      (typeof left === "number" && typeof right === "number"
        ? left - right
        : String(left).localeCompare(String(right))) *
      (sort.endsWith(":asc") ? 1 : -1)
    );
  });
  if (typeFilter !== "all" && typeFilter !== id) return [];
  return categoryRows;
}

/** One modal per batch keeps categorisation state shared across all document rows. */
export function DocumentBatchTable({
  batch,
  rows,
  controls,
  uploadDate,
  typeFilter = "all",
  showLead = false,
  search = "",
  sort = "uploaded_at:desc",
  visibleIndices,
}: {
  batch: DocumentBatch;
  rows: ParseRowView[];
  controls: ReactNode;
  uploadDate: string;
  typeFilter?: DocumentType | "all";
  showLead?: boolean;
  search?: string;
  sort?: string;
  visibleIndices?: readonly number[];
}) {
  const [open, setOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(rows[0]?.index ?? 0);
  const trigger = useRef<HTMLButtonElement>(null);
  const selected = rows.find((row) => row.index === selectedIndex);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <TableBody>
        {categories.map(({ id, label, icon: Icon }) => {
          const categoryRows = documentCategoryRows(
            batch,
            rows,
            id,
            typeFilter,
            search,
            sort,
          ).filter(
            (row) => !visibleIndices || visibleIndices.includes(row.index),
          );
          if (!categoryRows.length) return null;
          return (
            <Fragment key={id}>
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={showLead ? 11 : 10}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="flex items-center gap-2 font-medium">
                      <Icon className="size-4" aria-hidden />
                      {label}
                      <Badge variant="secondary">{categoryRows.length}</Badge>
                    </h3>
                    {batch.kind === "statement" ? (
                      <Button
                        render={
                          <Link href={`/admin/bank-statements/${batch.id}`} />
                        }
                        variant="outline"
                        size="sm"
                      >
                        Review every transaction
                      </Button>
                    ) : null}
                  </div>
                </TableCell>
              </TableRow>
              {categoryRows.map((row) => {
                const metadata = batch.files.find(
                  (entry) => entry.path === row.file.path,
                );
                return (
                  <TableRow key={`${batch.id}-${row.index}`}>
                    <TableCell className="max-w-72 whitespace-normal">
                      {row.file.path ? (
                        <FileLink
                          documentId={metadata?.documentId}
                          bucket={
                            batch.kind === "cis"
                              ? "cis-statements"
                              : "bank-statements"
                          }
                          path={row.file.path}
                          name={row.file.name}
                          appearance="link"
                        />
                      ) : (
                        row.file.name
                      )}
                    </TableCell>
                    {showLead ? (
                      <TableCell>
                        {batch.leadId ? (
                          <Link
                            href={`/admin/leads/${batch.leadId}`}
                            className="underline underline-offset-4"
                          >
                            {batch.leadName ?? batch.leadId.slice(0, 8)}
                          </Link>
                        ) : (
                          "Unknown"
                        )}
                      </TableCell>
                    ) : null}
                    <TableCell>
                      {id === "cis"
                        ? "CIS statement"
                        : id === "bank"
                          ? "Bank statement"
                          : "Credit card statement"}
                    </TableCell>
                    <TableCell>
                      {documentType(metadata?.type, row.file.name)}
                    </TableCell>
                    <TableCell>{batch.account ?? "–"}</TableCell>
                    <TableCell>{metadata?.period ?? "–"}</TableCell>
                    <TableCell>{documentSize(metadata?.size)}</TableCell>
                    <TableCell>
                      {metadata?.uploadedAt
                        ? new Intl.DateTimeFormat("en-GB", {
                            dateStyle: "medium",
                            timeStyle: "short",
                          }).format(new Date(metadata.uploadedAt))
                        : uploadDate}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          metadata?.processingHold || row.label.tone === "bad"
                            ? "destructive"
                            : "secondary"
                        }
                      >
                        {metadata?.processingHold ? "Needs review" : row.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="whitespace-normal max-w-64">
                      {batch.categorization}
                    </TableCell>
                    <TableCell>
                      <DialogTrigger
                        aria-label={`Details for ${row.file.name}`}
                        className="rounded-sm text-sm underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={(event) => {
                          trigger.current = event.currentTarget;
                          setSelectedIndex(row.index);
                          setOpen(true);
                        }}
                      >
                        Details
                      </DialogTrigger>
                    </TableCell>
                  </TableRow>
                );
              })}
            </Fragment>
          );
        })}
        {!rows.length ? (
          <TableRow>
            <TableCell
              colSpan={showLead ? 11 : 10}
              className="text-muted-foreground"
            >
              No files in this{" "}
              {batch.kind === "cis" ? "CIS upload" : "statement batch"}.
            </TableCell>
          </TableRow>
        ) : null}
      </TableBody>
      {selected ? (
        <DocumentDetails
          batch={batch}
          row={selected}
          controls={controls}
          uploadDate={uploadDate}
          finalFocus={trigger}
        />
      ) : null}
    </Dialog>
  );
}
