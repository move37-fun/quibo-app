"use client";

import Link from "next/link";
import { type ReactNode, useState } from "react";
import { DocumentBatchTable } from "@/components/admin/DocumentBatchTable";
import { ParseRunner } from "@/components/admin/ParseRunner";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { DocumentTransactionReview } from "@/lib/admin/document-transactions";
import type { BankFile } from "@/lib/admin/lead-detail";
import type { ParseFileView } from "@/lib/admin/parse-view";
import type { DocumentType } from "@/lib/documents/types";

/** Only file metadata and narrow parse summaries cross the client boundary. */
export interface DocumentBatch {
  id: string;
  kind: "cis" | "statement";
  receivedAt: string | null;
  account?: string;
  details?: ReactNode;
  files: BankFile[];
  parse: { files: ParseFileView[]; readFailed: boolean } | null;
  categorization: string;
  actions: ReactNode;
  transactions?: DocumentTransactionReview;
  canonical?: boolean;
  leadId?: string | null;
  leadName?: string;
}

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

/** Compact document list; each row opens its AI summary and existing actions. */
export function DocumentsTable({
  batches,
  parsingEnabled,
  showLead = false,
  initialType = "all",
  filterHrefBase,
}: {
  batches: DocumentBatch[];
  parsingEnabled: boolean;
  showLead?: boolean;
  initialType?: DocumentType | "all";
  filterHrefBase?: string;
}) {
  const [type, setType] = useState<DocumentType | "all">(initialType);
  return (
    <div className="space-y-3 min-w-0">
      <fieldset
        className="flex flex-wrap gap-2"
        aria-label="Filter documents by type"
      >
        {(
          [
            ["all", "All"],
            ["cis", "CIS"],
            ["bank", "Bank"],
            ["credit_card", "Credit card"],
          ] as const
        ).map(([value, label]) => (
          <Button
            key={value}
            type="button"
            size="sm"
            variant={type === value ? "secondary" : "outline"}
            aria-pressed={type === value}
            onClick={() => {
              if (!filterHrefBase) setType(value);
            }}
            render={
              filterHrefBase ? (
                <Link
                  href={
                    value === "all"
                      ? filterHrefBase
                      : `${filterHrefBase}?type=${value}`
                  }
                />
              ) : undefined
            }
          >
            {label}
          </Button>
        ))}
      </fieldset>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Document name</TableHead>
            {showLead ? <TableHead>Lead</TableHead> : null}
            <TableHead>Document type</TableHead>
            <TableHead>File format</TableHead>
            <TableHead>Account</TableHead>
            <TableHead>Period</TableHead>
            <TableHead>File size</TableHead>
            <TableHead>Upload date</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Categorisation (batch)</TableHead>
            <TableHead>Actions</TableHead>
          </TableRow>
        </TableHeader>
        {batches.length === 0 ? (
          <TableBody>
            <TableRow>
              <TableCell
                colSpan={showLead ? 11 : 10}
                className="text-muted-foreground"
              >
                No documents uploaded.
              </TableCell>
            </TableRow>
          </TableBody>
        ) : null}
        {batches.map((batch) => {
          // Match by path, never by the bucket listing's order. The resolver owns parse indices.
          const files = batch.parse?.files.length
            ? batch.parse.files
            : batch.files.map((file, index) => ({
                name: file.name ?? `File ${index + 1}`,
                path: file.path ?? null,
                status: "unparsed" as const,
                reconCode: null,
                detail: null,
              }));
          return (
            <ParseRunner
              key={`${batch.kind}:${batch.id}`}
              endpoint={
                batch.kind === "cis"
                  ? `/api/admin/cis-documents/${batch.id}/parse`
                  : `/api/admin/bank-statements/${batch.id}/parse`
              }
              chainEndpoint={
                batch.kind === "statement"
                  ? `/api/admin/bank-statements/${batch.id}/chain`
                  : undefined
              }
              files={files}
              readFailed={!batch.parse || batch.parse.readFailed}
              enabled={parsingEnabled}
              renderFiles={(rows, controls) => (
                <DocumentBatchTable
                  batch={batch}
                  typeFilter={type}
                  showLead={showLead}
                  rows={rows}
                  controls={controls}
                  uploadDate={
                    batch.receivedAt
                      ? dateFormat.format(new Date(batch.receivedAt))
                      : "–"
                  }
                />
              )}
            />
          );
        })}
      </Table>
    </div>
  );
}
