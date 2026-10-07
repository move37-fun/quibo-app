"use client";

import { CreditCard, FileText, Landmark } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { FileLink } from "@/components/admin/FileLink";
import { ParseRunner } from "@/components/admin/ParseRunner";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { BankFile } from "@/lib/admin/lead-detail";
import type { ParseFileView } from "@/lib/admin/parse-view";

/** Only file metadata and narrow parse summaries cross the client boundary. */
export interface DocumentBatch {
  id: string;
  kind: "cis" | "statement";
  receivedAt: string | null;
  account?: string;
  period?: string;
  details?: ReactNode;
  files: BankFile[];
  parse: { files: ParseFileView[]; readFailed: boolean } | null;
  categorization: string;
  actions: ReactNode;
}

const categories = [
  { id: "cis", label: "CIS statements", icon: FileText },
  { id: "bank", label: "Bank statements", icon: Landmark },
  { id: "credit_card", label: "Credit card statements", icon: CreditCard },
] as const;

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

/** One table replaces both the file buttons and the separate parse-result list. */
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
          <TableHead>Document</TableHead>
          <TableHead>Received / account</TableHead>
          <TableHead>Parse status</TableHead>
          <TableHead>Categorisation</TableHead>
          <TableHead>Actions</TableHead>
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
                          <h3 className="flex items-center gap-2 font-medium">
                            <Icon className="size-4" aria-hidden />
                            {label}
                            <Badge variant="secondary">
                              {categoryRows.length}
                            </Badge>
                          </h3>
                        </TableCell>
                      </TableRow>
                      {categoryRows.map(
                        ({ file, index, label: status, action }) => {
                          const metadata = batch.files.find(
                            (entry) => entry.path === file.path,
                          );
                          return (
                            <TableRow key={`${batch.id}-${index}`}>
                              <TableCell className="max-w-72 whitespace-normal align-top">
                                {file.path ? (
                                  <FileLink
                                    appearance="link"
                                    bucket={
                                      batch.kind === "cis"
                                        ? "cis-statements"
                                        : "bank-statements"
                                    }
                                    path={file.path}
                                    name={file.name}
                                  />
                                ) : (
                                  <span>{file.name}</span>
                                )}
                                <p className="mt-1 text-xs text-muted-foreground">
                                  {metadata?.type ?? "File"}
                                  {metadata?.size != null
                                    ? ` · ${Math.round(metadata.size / 1024)} KB`
                                    : ""}
                                </p>
                              </TableCell>
                              <TableCell className="whitespace-normal align-top">
                                <p>
                                  {batch.receivedAt
                                    ? dateFormat.format(
                                        new Date(batch.receivedAt),
                                      )
                                    : "–"}
                                </p>
                                {batch.account ? (
                                  <p className="text-xs text-muted-foreground">
                                    {batch.account}
                                  </p>
                                ) : null}
                                {batch.period ? (
                                  <p className="text-xs text-muted-foreground">
                                    {batch.period}
                                  </p>
                                ) : null}
                              </TableCell>
                              <TableCell className="max-w-64 whitespace-normal align-top">
                                <span
                                  className={
                                    status.tone === "bad"
                                      ? "text-destructive"
                                      : "text-muted-foreground"
                                  }
                                >
                                  {status.text === "Reconciled"
                                    ? "Parsed, reconciled"
                                    : file.status === "held" &&
                                        status.text === "Not parsed"
                                      ? "Held (excluded)"
                                      : status.text}
                                </span>
                              </TableCell>
                              <TableCell className="whitespace-normal align-top">
                                {batch.categorization}
                              </TableCell>
                              <TableCell className="align-top">
                                {action}
                              </TableCell>
                            </TableRow>
                          );
                        },
                      )}
                    </Fragment>
                  );
                })}
                {batch.files.length === 0 && files.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="text-muted-foreground">
                      No files in this{" "}
                      {batch.kind === "cis" ? "CIS upload" : "statement batch"}.
                    </TableCell>
                  </TableRow>
                ) : null}
                {controls || batch.actions || batch.details ? (
                  <TableRow>
                    <TableCell colSpan={5} className="whitespace-normal">
                      <div className="space-y-2 p-2">
                        {batch.details}
                        {controls}
                        {batch.actions}
                      </div>
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            )}
          />
        );
      })}
    </Table>
  );
}
