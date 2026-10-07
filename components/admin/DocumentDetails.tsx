"use client";

import type { ReactNode, RefObject } from "react";
import { FileLink } from "@/components/admin/FileLink";
import type { DocumentBatch } from "@/components/admin/LeadDocuments";
import type { ParseRowView } from "@/components/admin/ParseRunner";
import {
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/** Prefer stored MIME metadata, with a filename fallback for older uploads. */
export function documentType(type: string | undefined, name: string): string {
  const mime = type?.toLowerCase();
  const extension = name.split(".").pop()?.toLowerCase();
  if (mime === "application/pdf" || (!mime && extension === "pdf"))
    return "PDF";
  if (mime?.startsWith("image/")) {
    return `${mime.slice(6).replace("jpeg", "JPEG").replace("svg+xml", "SVG").toUpperCase()} image`;
  }
  if (
    !mime &&
    extension &&
    ["jpg", "jpeg", "png", "webp", "heic", "heif", "gif", "tiff"].includes(
      extension,
    )
  ) {
    return `${extension === "jpg" ? "JPEG" : extension.toUpperCase()} image`;
  }
  return extension && extension !== name.toLowerCase()
    ? extension.toUpperCase()
    : "Unknown";
}

/** Batch modal stays mounted so closing it cannot reset an in-flight action. */
export function DocumentDetails({
  batch,
  row,
  controls,
  uploadDate,
  finalFocus,
}: {
  batch: DocumentBatch;
  row: ParseRowView;
  controls: ReactNode;
  uploadDate: string;
  finalFocus: RefObject<HTMLButtonElement | null>;
}) {
  const { file, label, status, action } = row;
  const metadata = batch.files.find((entry) => entry.path === file.path);
  const type = documentType(metadata?.type, file.name);
  const size = documentSize(metadata?.size);

  return (
    <DialogContent
      className="max-h-[85dvh] overflow-y-auto sm:max-w-xl"
      finalFocus={finalFocus}
      keepMounted
    >
      <DialogHeader>
        <DialogTitle className="pr-8 leading-normal break-all">
          {file.name}
        </DialogTitle>
        <DialogDescription>
          Document details and AI processing
        </DialogDescription>
      </DialogHeader>
      <dl className="grid grid-cols-2 gap-4">
        <div>
          <dt className="text-xs text-muted-foreground">Document type</dt>
          <dd>{type}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">File size</dt>
          <dd>{size}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Upload date</dt>
          <dd>{uploadDate}</dd>
        </div>
        {batch.account ? (
          <div>
            <dt className="text-xs text-muted-foreground">Account</dt>
            <dd>{batch.account}</dd>
          </div>
        ) : null}
      </dl>
      <section
        className="space-y-2 rounded-lg border p-4"
        aria-label="AI processing"
      >
        <h3 className="font-medium">AI processing</h3>
        <p
          className={
            label.tone === "bad"
              ? "text-destructive break-words"
              : "break-words"
          }
        >
          {label.text}
        </p>
        <p className="text-sm text-muted-foreground">
          {status === "Reconciled"
            ? "AI extracted the statement and its figures passed reconciliation checks."
            : status === "Not parsed"
              ? "No AI parsing result has been recorded for this document."
              : status === "Held (excluded)"
                ? "This document is held and excluded from processing."
                : "Review the processing result above before continuing."}
        </p>
        <div>
          <p className="text-xs text-muted-foreground">
            Categorisation (batch)
          </p>
          <p>{batch.categorization}</p>
        </div>
        {batch.details}
      </section>
      <section
        className="space-y-3 border-t pt-4"
        aria-label="Document actions"
      >
        <h3 className="font-medium">Document actions</h3>
        <div className="flex flex-wrap gap-2">
          {file.path ? (
            <FileLink
              key={file.path}
              documentId={metadata?.documentId}
              bucket={
                batch.kind === "cis" ? "cis-statements" : "bank-statements"
              }
              path={file.path}
              name={file.name}
            />
          ) : null}
          {action}
        </div>
        {controls || batch.actions ? (
          <div className="space-y-3 rounded-lg bg-muted/50 p-3">
            <p className="text-xs font-medium text-muted-foreground">
              Batch actions: apply to all documents in this upload
            </p>
            {controls}
            {batch.actions}
          </div>
        ) : null}
      </section>
    </DialogContent>
  );
}

/** Human-readable file sizes; missing metadata stays explicitly unknown. */
export function documentSize(size: number | undefined): string {
  if (size == null) return "–";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}
