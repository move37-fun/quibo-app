import { DataTableClient } from "@/components/admin/DataTableClient";
import { PageHeader } from "@/components/admin/PageHeader";
import { listProfiles } from "@/lib/admin/admins";
import { attachProfileLabels, profileNameMap } from "@/lib/admin/display-name";
import { loadLeadJourneyStages } from "@/lib/admin/lead-journey-stage";
import {
  LEADS_SORT_COLUMNS,
  parseLeadsQuery,
  queryLeads,
} from "@/lib/admin/leads-query";
import { TABLE_VIEWS } from "@/lib/admin/tables";

export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined) params.set(key, first);
  }
  const query = parseLeadsQuery(params);
  const [{ rows, total }, profiles] = await Promise.all([
    queryLeads(query),
    listProfiles(),
  ]);
  const stages = await loadLeadJourneyStages(rows.map((row) => row.id));
  const view = TABLE_VIEWS.leads;
  const displayRows = attachProfileLabels(
    rows.map((row) => ({ ...row, journey_stage: stages.get(row.id) ?? null })),
    { column: "assigned_to", as: "assigned_to_label" },
    profileNameMap(profiles),
  );
  return (
    <div className="space-y-6">
      <PageHeader
        title="Leads"
        icon={view.icon}
        description="Customer leads, with test cases excluded by default."
      />
      <DataTableClient
        view={{
          table: view.table,
          columns: view.columns,
          rowHrefBase: view.rowHrefBase,
        }}
        rows={displayRows}
        capped={false}
        cap={query.pageSize}
        initialSearch={query.search}
        serverPage={{ ...query, total, sortKeys: LEADS_SORT_COLUMNS }}
      />
    </div>
  );
}
