import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { csvFilename, toCsv } from "@/lib/admin/csv";
import { parseLeadsQuery, queryLeads } from "@/lib/admin/leads-query";

export const dynamic = "force-dynamic";

/** Export exactly the server-filtered page the admin is viewing. */
export async function GET(request: Request) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const query = parseLeadsQuery(new URL(request.url).searchParams);
  try {
    const { rows } = await queryLeads(query);
    const columns = [
      { key: "id", label: "ID" },
      { key: "created_at", label: "Captured", kind: "datetime" as const },
      { key: "name", label: "Name" },
      { key: "email", label: "Email" },
      { key: "mobile", label: "Mobile" },
      { key: "product", label: "Trade", kind: "trade" as const },
      { key: "source", label: "Source" },
      { key: "campaign", label: "Campaign" },
      { key: "consent", label: "Consent", kind: "bool" as const },
      { key: "consent_method", label: "Consent via" },
      { key: "is_test", label: "Test case", kind: "bool" as const },
    ];
    const audited = await logAdminAction({
      action: "table_exported",
      actor: gate.session.profile,
      subjectType: "table",
      subjectId: "leads",
      metadata: {
        rowCount: rows.length,
        columns: columns.map((column) => column.key),
        filtered: true,
        includeTest: query.includeTest,
        page: query.page,
        pageSize: query.pageSize,
      },
    });
    if (!audited)
      return NextResponse.json({ error: "audit_unavailable" }, { status: 503 });
    return new Response(
      `\uFEFF${toCsv(
        columns,
        rows.map((row) => ({ ...row })),
      )}`,
      {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${csvFilename("leads", new Date())}"`,
          "Cache-Control": "no-store",
        },
      },
    );
  } catch {
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
