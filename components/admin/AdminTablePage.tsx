/**
 * Shared server component behind each /admin data-table route. Loads the whole
 * table (up to the row cap) via the service-role data layer and hands it to the
 * client TanStack table, which does all sorting/filtering/paging in-browser.
 */

import { notFound } from "next/navigation";
import { DataTableClient } from "@/components/admin/DataTableClient";
import { PageHeader } from "@/components/admin/PageHeader";
import { listProfiles } from "@/lib/admin/admins";
import { DEFAULT_ROW_CAP, fetchAllRows } from "@/lib/admin/data";
import { attachProfileLabels, profileNameMap } from "@/lib/admin/display-name";
import { TABLE_VIEWS } from "@/lib/admin/tables";

export async function AdminTablePage({
  viewKey,
  search,
}: {
  viewKey: string;
  /** Pre-fills the table's search box — see DataTableClient's `initialSearch`. */
  search?: string;
}) {
  const view = TABLE_VIEWS[viewKey];
  if (!view) notFound();

  const { rows, capped } = await fetchAllRows(view.table, {
    orderBy: view.orderBy,
    select: view.select,
    cap: DEFAULT_ROW_CAP,
  });

  // Views with a profile FK (e.g. leads.assigned_to, admin_audit_log.actor_id) get a
  // resolved name column. One extra query for the whole page — profiles is a handful
  // of rows — and only for the views that ask for it.
  const displayRows = view.profileLabels
    ? attachProfileLabels(
        rows,
        view.profileLabels,
        profileNameMap(await listProfiles()),
      )
    : rows;

  return (
    <div className="space-y-6">
      <PageHeader
        icon={view.icon}
        title={view.title}
        description={view.description}
      />
      <DataTableClient
        // Only the serializable fields — the full view carries a lucide `icon`
        // (a function) which can't be passed to a client component.
        view={{
          table: view.table,
          columns: view.columns,
          rowHrefBase: view.rowHrefBase,
        }}
        rows={displayRows}
        capped={capped}
        cap={DEFAULT_ROW_CAP}
        initialSearch={search}
      />
    </div>
  );
}
