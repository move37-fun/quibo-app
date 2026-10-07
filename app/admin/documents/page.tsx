import { FileText } from "lucide-react";
import Link from "next/link";
import { DocumentsTable } from "@/components/admin/DocumentsTable";
import { loadDocumentBatches } from "@/components/admin/DocumentsView";
import { PageHeader } from "@/components/admin/PageHeader";
import { AI_PARSE_ENABLED } from "@/config/ai-parse";
import { loadAdminDocuments } from "@/lib/admin/documents";
import type { DocumentSort, DocumentType } from "@/lib/documents/types";

export const dynamic = "force-dynamic";

/** One file inventory for every supported document type, scoped by URL filters. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{
    type?: string;
    page?: string;
    q?: string;
    sort?: string;
  }>;
}) {
  const params = await searchParams;
  const search = (params.q ?? "").trim().slice(0, 80);
  const [requestedSort, direction] = (params.sort ?? "uploaded_at:desc").split(
    ":",
  );
  const sort = [
    "name",
    "lead_name",
    "document_type",
    "size_bytes",
    "uploaded_at",
  ].includes(requestedSort)
    ? (requestedSort as DocumentSort)
    : "uploaded_at";
  const ascending = direction === "asc";
  const type = ["cis", "bank", "credit_card"].includes(params.type ?? "")
    ? (params.type as DocumentType)
    : undefined;
  const parsedPage = Number(params.page ?? 1);
  const page =
    Number.isSafeInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const pageSize = 50;
  let inventory: Awaited<ReturnType<typeof loadAdminDocuments>>;
  try {
    inventory = await loadAdminDocuments({
      type,
      search,
      sort,
      ascending,
      offset: (page - 1) * pageSize,
      limit: pageSize,
    });
  } catch {
    return (
      <div className="space-y-6">
        <PageHeader icon={FileText} title="Documents" />
        <p role="alert">Couldn't load documents. Reload to try again.</p>
      </div>
    );
  }
  const pageHref = (number: number) => {
    const query = new URLSearchParams({
      page: String(number),
      q: search,
      sort: `${sort}:${ascending ? "asc" : "desc"}`,
    });
    if (type) query.set("type", type);
    return `/admin/documents?${query}`;
  };
  return (
    <div className="space-y-6 min-w-0">
      <PageHeader
        icon={FileText}
        title="Documents"
        description="CIS, bank and credit card statements in one shared document list."
      />
      <DocumentsTable
        key={`${type ?? "all"}:${search}:${sort}:${ascending}`}
        batches={await loadDocumentBatches(inventory.rows)}
        parsingEnabled={AI_PARSE_ENABLED}
        showLead
        initialType={type ?? "all"}
        filterHrefBase="/admin/documents"
        initialSearch={search}
        initialSort={`${sort}:${ascending ? "asc" : "desc"}`}
      />
      <nav
        aria-label="Document pages"
        className="flex items-center justify-between gap-4 text-sm"
      >
        <span>{inventory.total} documents</span>
        <div className="flex gap-4">
          {page > 1 ? (
            <Link href={pageHref(page - 1)} className="underline">
              Previous
            </Link>
          ) : null}
          {page * pageSize < inventory.total ? (
            <Link href={pageHref(page + 1)} className="underline">
              Next
            </Link>
          ) : null}
        </div>
      </nav>
    </div>
  );
}
