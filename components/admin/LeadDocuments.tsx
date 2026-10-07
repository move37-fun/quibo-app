"use client";

import type { ReactNode } from "react";
import { DocumentBatchTable } from "@/components/admin/DocumentBatchTable";
import { ParseRunner } from "@/components/admin/ParseRunner";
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

/** Metadata, parse summaries and the requested transaction display fields only. */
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
}

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

/** Compact document list; each row opens its AI summary and existing actions. */
export function LeadDocuments({
  batches,
  parsingEnabled,
}: {
  batches: DocumentBatch[];
  parsingEnabled: boolean;
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Document name</TableHead>
          <TableHead>Document type</TableHead>
          <TableHead>File size</TableHead>
          <TableHead>Upload date</TableHead>
          <TableHead>Status</TableHead>
        </TableRow>
      </TableHeader>
      {batches.length === 0 ? (
        <TableBody>
          <TableRow>
            <TableCell colSpan={5} className="text-muted-foreground">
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
            key={batch.id}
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
  );
}
