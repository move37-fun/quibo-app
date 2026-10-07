"use client";

import Link from "next/link";
import { type ReactNode, useId, useState } from "react";
import { DocumentBatchTable } from "@/components/admin/DocumentBatchTable";
import { ParseRunner } from "@/components/admin/ParseRunner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
const sortOptions = [
  { value: "uploaded_at:desc", label: "Newest uploads" },
  { value: "uploaded_at:asc", label: "Oldest uploads" },
  { value: "name:asc", label: "Name A to Z" },
  { value: "name:desc", label: "Name Z to A" },
  { value: "size_bytes:desc", label: "Largest files" },
  { value: "size_bytes:asc", label: "Smallest files" },
  { value: "document_type:asc", label: "Document type" },
  { value: "lead_name:asc", label: "Lead A to Z" },
];

/** Compact document list; each row opens its AI summary and existing actions. */
export function DocumentsTable({
  batches,
  parsingEnabled,
  showLead = false,
  initialType = "all",
  filterHrefBase,
  initialSearch = "",
  initialSort = "uploaded_at:desc",
}: {
  batches: DocumentBatch[];
  parsingEnabled: boolean;
  showLead?: boolean;
  initialType?: DocumentType | "all";
  filterHrefBase?: string;
  initialSearch?: string;
  initialSort?: string;
}) {
  const [type, setType] = useState<DocumentType | "all">(initialType);
  const controlId = useId();
  const [search, setSearch] = useState(initialSearch);
  const [sort, setSort] = useState(initialSort);
  const filterHref = (value: string) => {
    const params = new URLSearchParams({ q: search, sort });
    if (value !== "all") params.set("type", value);
    return `${filterHrefBase}?${params}`;
  };
  // Local lead views contain the complete inventory. Global views delegate the
  // same criteria to the server so searching cannot miss files on another page.
  const visibleBatches = filterHrefBase
    ? batches
    : batches
        .filter((batch) =>
          batch.files.some(
            (file) =>
              (!batch.canonical || file.documentId) &&
              (type === "all" ||
                (batch.kind === "cis" ? "cis" : (file.sourceType ?? "bank")) ===
                  type) &&
              `${file.name ?? ""} ${batch.leadName ?? ""}`
                .toLowerCase()
                .includes(search.toLowerCase()),
          ),
        )
        .sort((a, b) => {
          const value = (batch: DocumentBatch) =>
            sort.startsWith("name:")
              ? (batch.files.map((file) => file.name ?? "").sort()[0] ?? "")
              : sort.startsWith("lead_name:")
                ? (batch.leadName ?? "")
                : sort.startsWith("size_bytes:")
                  ? Math.max(...batch.files.map((file) => file.size ?? 0))
                  : sort.startsWith("document_type:")
                    ? batch.kind
                    : (batch.receivedAt ?? "");
          const left = value(a),
            right = value(b);
          return (
            (typeof left === "number" && typeof right === "number"
              ? left - right
              : String(left).localeCompare(String(right))) *
            (sort.endsWith(":asc") ? 1 : -1)
          );
        });
  return (
    <div className="space-y-3 min-w-0">
      <form
        action={filterHrefBase}
        method="get"
        onSubmit={
          filterHrefBase ? undefined : (event) => event.preventDefault()
        }
        className="flex flex-wrap items-end gap-3"
      >
        {type !== "all" ? (
          <input type="hidden" name="type" value={type} />
        ) : null}
        <label
          htmlFor={`${controlId}-search`}
          className="flex-1 min-w-48 space-y-1.5"
        >
          <span className="text-sm font-medium">Search documents</span>
          <Input
            id={`${controlId}-search`}
            type="search"
            name="q"
            aria-label="Search documents"
            placeholder="Filename or lead name"
            maxLength={80}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <div className="min-w-48 space-y-1.5">
          <Label htmlFor={`${controlId}-sort`}>Sort documents</Label>
          <Select
            name="sort"
            items={sortOptions.filter(
              (option) => showLead || option.value !== "lead_name:asc",
            )}
            value={sort}
            onValueChange={(value) => {
              if (value) setSort(value);
            }}
          >
            <SelectTrigger id={`${controlId}-sort`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {sortOptions
                .filter(
                  (option) => showLead || option.value !== "lead_name:asc",
                )
                .map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
        {filterHrefBase ? (
          <Button type="submit" variant="outline">
            Apply
          </Button>
        ) : null}
      </form>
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
              filterHrefBase ? <Link href={filterHref(value)} /> : undefined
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
        {visibleBatches.length === 0 ? (
          <TableBody>
            <TableRow>
              <TableCell
                colSpan={showLead ? 11 : 10}
                className="text-muted-foreground"
              >
                {search || type !== "all"
                  ? "No documents match your search or type filter."
                  : "No documents uploaded."}
              </TableCell>
            </TableRow>
          </TableBody>
        ) : null}
        {visibleBatches.map((batch) => {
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
                  search={filterHrefBase ? "" : search}
                  sort={sort}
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
