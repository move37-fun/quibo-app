"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useId, useState } from "react";
import {
  AdminTable as Table,
  AdminTableRow as TableRow,
} from "@/components/admin/AdminTable";
import type { HeaderDirection } from "@/components/admin/AdminTableHeader";
import {
  AdminTableHead,
  AdminTableHeader,
} from "@/components/admin/AdminTableHeader";
import { AdminTablePagination } from "@/components/admin/AdminTablePagination";
import {
  DocumentBatchTable,
  documentCategoryRows,
} from "@/components/admin/DocumentBatchTable";
import { ParseRunner } from "@/components/admin/ParseRunner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TableBody, TableCell } from "@/components/ui/table";
import { DEFAULT_ADMIN_ROW_LIMIT } from "@/config/admin-tables";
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
  initialSearch = "",
  initialSort = "uploaded_at:desc",
  serverPagination,
}: {
  batches: DocumentBatch[];
  parsingEnabled: boolean;
  showLead?: boolean;
  initialType?: DocumentType | "all";
  filterHrefBase?: string;
  initialSearch?: string;
  initialSort?: string;
  serverPagination?: { page: number; pageSize: number; total: number };
}) {
  const router = useRouter();
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_ADMIN_ROW_LIMIT);
  const [type, setType] = useState<DocumentType | "all">(initialType);
  const controlId = useId();
  const [search, setSearch] = useState(initialSearch);
  const [sort, setSort] = useState(initialSort);
  const filterHref = (value: string, nextSort = sort) => {
    const params = new URLSearchParams({
      q: search,
      sort: nextSort,
      size: String(serverPagination?.pageSize ?? pageSize),
    });
    if (value !== "all") params.set("type", value);
    return `${filterHrefBase}?${params}`;
  };
  // Global lists navigate to the server; local lists retain their batch/source indices.
  const headerProps = (column: string) => {
    const direction: HeaderDirection =
      sort === `${column}:asc`
        ? "asc"
        : sort === `${column}:desc`
          ? "desc"
          : false;
    const nextSort = `${column}:${direction === "asc" ? "desc" : "asc"}`;
    return {
      direction,
      ...(filterHrefBase
        ? { href: filterHref(type, nextSort) }
        : {
            onSort: () => {
              setSort(nextSort);
              setPage(0);
            },
          }),
    };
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
  // Page file rows, not whole batches. ParseRunner still owns the complete source
  // manifest, so hidden files cannot change processing indices or batch controls.
  const inventory = visibleBatches.flatMap((batch) => {
    const files = batch.parse?.files.length
      ? batch.parse.files
      : batch.files.map((file, index) => ({
          name: file.name ?? `File ${index + 1}`,
          path: file.path ?? null,
          status: "unparsed" as const,
          reconCode: null,
          detail: null,
        }));
    const rows = files.map((file, index) => ({ file, index }));
    return (["cis", "bank", "credit_card"] as const).flatMap((kind) =>
      documentCategoryRows(
        batch,
        rows,
        kind,
        type,
        filterHrefBase ? "" : search,
        sort,
      ).map((row) => ({ key: `${batch.kind}:${batch.id}`, index: row.index })),
    );
  });
  const localPage = Math.min(
    page,
    Math.max(0, Math.ceil(inventory.length / pageSize) - 1),
  );
  const visibleRows = inventory.slice(
    localPage * pageSize,
    (localPage + 1) * pageSize,
  );
  const navigatePage = (
    nextPage: number,
    size = serverPagination?.pageSize ?? pageSize,
  ) => {
    if (serverPagination && filterHrefBase) {
      const url = new URL(filterHref(type), window.location.origin);
      url.searchParams.set("page", String(nextPage + 1));
      url.searchParams.set("size", String(size));
      router.push(`${url.pathname}${url.search}`);
    } else {
      setPage(nextPage);
      setPageSize(size);
    }
  };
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
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(0);
            }}
          />
        </label>
        <input type="hidden" name="sort" value={sort} />
        <input
          type="hidden"
          name="size"
          value={serverPagination?.pageSize ?? pageSize}
        />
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
              if (!filterHrefBase) {
                setType(value);
                setPage(0);
              }
            }}
            render={
              filterHrefBase ? <Link href={filterHref(value)} /> : undefined
            }
          >
            {label}
          </Button>
        ))}
      </fieldset>
      <Table
        paginate={false}
        columns={[
          "name",
          ...(showLead ? ["lead"] : []),
          "type",
          "format",
          "account",
          "period",
          "size",
          "uploaded",
          "status",
          "categorization",
          "actions",
        ]}
      >
        <AdminTableHeader>
          <TableRow>
            <AdminTableHead {...headerProps("name")}>
              Document name
            </AdminTableHead>
            {showLead ? (
              <AdminTableHead {...headerProps("lead_name")}>
                Lead
              </AdminTableHead>
            ) : null}
            <AdminTableHead
              {...(filterHrefBase ? headerProps("document_type") : {})}
            >
              Document type
            </AdminTableHead>
            <AdminTableHead>File format</AdminTableHead>
            <AdminTableHead>Account</AdminTableHead>
            <AdminTableHead>Period</AdminTableHead>
            <AdminTableHead {...headerProps("size_bytes")}>
              File size
            </AdminTableHead>
            <AdminTableHead {...headerProps("uploaded_at")}>
              Upload date
            </AdminTableHead>
            <AdminTableHead>Status</AdminTableHead>
            <AdminTableHead>Categorisation (batch)</AdminTableHead>
            <AdminTableHead>Actions</AdminTableHead>
          </TableRow>
        </AdminTableHeader>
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
              sourceResumeEndpoint={
                batch.kind === "statement"
                  ? `/api/admin/bank-statements/${batch.id}/resume-source`
                  : undefined
              }
              readFailed={!batch.parse || batch.parse.readFailed}
              enabled={parsingEnabled}
              renderFiles={(rows, controls) => (
                <DocumentBatchTable
                  batch={batch}
                  visibleIndices={
                    serverPagination
                      ? undefined
                      : visibleRows
                          .filter(
                            (row) => row.key === `${batch.kind}:${batch.id}`,
                          )
                          .map((row) => row.index)
                  }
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
      <AdminTablePagination
        page={serverPagination?.page ?? localPage}
        pageSize={serverPagination?.pageSize ?? pageSize}
        total={serverPagination?.total ?? inventory.length}
        onPageChange={navigatePage}
        onPageSizeChange={(size) => navigatePage(0, size)}
      />
    </div>
  );
}
