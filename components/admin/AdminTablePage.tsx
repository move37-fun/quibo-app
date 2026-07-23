/**
 * Shared server component behind each /admin data-table route. Resolves the page
 * number from the query string (Next 16: searchParams is a Promise), fetches one
 * page via the service-role data layer, and renders the generic DataTable.
 */

import { notFound } from "next/navigation";
import { DataTable } from "@/components/admin/DataTable";
import { PageHeader } from "@/components/admin/PageHeader";
import { fetchPage } from "@/lib/admin/data";
import { TABLE_VIEWS } from "@/lib/admin/tables";

export async function AdminTablePage({
  viewKey,
  basePath,
  searchParams,
}: {
  viewKey: string;
  basePath: string;
  searchParams: Promise<{ page?: string }>;
}) {
  const view = TABLE_VIEWS[viewKey];
  if (!view) notFound();

  const sp = await searchParams;
  const page = Math.max(1, Number(sp?.page ?? "1") || 1);
  const result = await fetchPage(view.table, {
    page,
    orderBy: view.orderBy,
    select: view.select,
  });

  return (
    <div className="space-y-6">
      <PageHeader
        icon={view.icon}
        title={view.title}
        description={view.description}
      />
      <DataTable view={view} result={result} basePath={basePath} />
    </div>
  );
}
