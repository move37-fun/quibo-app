"use client";

import { CreditCard, FileText, Landmark } from "lucide-react";
import Link from "next/link";
import { Fragment, type ReactNode, useRef, useState } from "react";
import {
  DocumentDetails,
  documentSize,
  documentType,
} from "@/components/admin/DocumentDetails";
import type { DocumentBatch } from "@/components/admin/LeadDocuments";
import type { ParseRowView } from "@/components/admin/ParseRunner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { TableBody, TableCell, TableRow } from "@/components/ui/table";

const categories = [
  { id: "cis", label: "CIS statements", icon: FileText },
  { id: "bank", label: "Bank statements", icon: Landmark },
  { id: "credit_card", label: "Credit card statements", icon: CreditCard },
] as const;

/** One modal per batch keeps categorisation state shared across all document rows. */
export function DocumentBatchTable({
  batch,
  rows,
  controls,
  uploadDate,
}: {
  batch: DocumentBatch;
  rows: ParseRowView[];
  controls: ReactNode;
  uploadDate: string;
}) {
  const [open, setOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(rows[0]?.index ?? 0);
  const trigger = useRef<HTMLButtonElement>(null);
  const selected = rows.find((row) => row.index === selectedIndex);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <TableBody>
        {categories.map(({ id, label, icon: Icon }) => {
          const categoryRows = rows.filter(({ file }) => {
            const metadata = batch.files.find(
              (entry) => entry.path === file.path,
            );
            return (
              (batch.kind === "cis"
                ? "cis"
                : (metadata?.sourceType ?? "bank")) === id
            );
          });
          if (!categoryRows.length) return null;
          return (
            <Fragment key={id}>
              <TableRow className="bg-muted/50 hover:bg-muted/50">
                <TableCell colSpan={5}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="flex items-center gap-2 font-medium">
                      <Icon className="size-4" aria-hidden />
                      {label}
                      <Badge variant="secondary">{categoryRows.length}</Badge>
                    </h3>
                    {/* The full review belongs to the upload, not a single file. */}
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
                  <TableRow
                    key={`${batch.id}-${row.index}`}
                    className="cursor-pointer"
                    onClick={(event) => {
                      trigger.current =
                        event.currentTarget.querySelector("button");
                      setSelectedIndex(row.index);
                      setOpen(true);
                    }}
                  >
                    <TableCell className="max-w-72 whitespace-normal">
                      <DialogTrigger className="rounded-sm text-left font-medium break-all outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        {row.file.name}
                      </DialogTrigger>
                    </TableCell>
                    <TableCell>
                      {documentType(metadata?.type, row.file.name)}
                    </TableCell>
                    <TableCell>{documentSize(metadata?.size)}</TableCell>
                    <TableCell>{uploadDate}</TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          row.label.tone === "bad" ? "destructive" : "secondary"
                        }
                      >
                        {row.status}
                      </Badge>
                    </TableCell>
                  </TableRow>
                );
              })}
            </Fragment>
          );
        })}
        {!rows.length ? (
          <TableRow>
            <TableCell colSpan={5} className="text-muted-foreground">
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
