/**
 * Admin-only: record that a record table was exported to CSV.
 *
 * The odd one out among /api/admin/* routes — every other one does something and logs it
 * as a side effect. This one's only job is the log. That is forced by where the export
 * happens: components/admin/DataTableClient.tsx serialises rows that are already in the
 * browser and downloads a Blob, so there is no existing server round-trip to attach a
 * logAdminAction() call to.
 *
 * Two consequences, both accepted deliberately:
 *
 * 1. The payload is self-reported. Nothing here can verify the row count, because
 *    nothing here produced the file. This is a good-faith record of a staff action on an
 *    authenticated surface, not an enforcement boundary. parseExportLogRequest allow-lists
 *    what may reach the append-only table; see its header for the reasoning.
 *
 * 2. It is best-effort. Unlike /api/admin/file-url — which withholds a signed URL rather
 *    than disclose a document untraced — refusing here would protect nothing: every
 *    exported row is already rendered in the admin's browser, so blocking the download
 *    removes the convenience of a file, not the access. A failed write returns
 *    { ok: false } and is left for the Worker logs.
 */

import { type NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { parseExportLogRequest } from "@/lib/admin/export-audit";

// Writes — never prerender or cache.
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { profile } = gate.session;

  const parsed = parseExportLogRequest(await request.json().catch(() => null));
  if (!parsed) {
    // Reject before writing: admin_audit_log is append-only by trigger, so a junk row
    // can never be cleaned up afterwards.
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const recorded = await logAdminAction({
    action: "table_exported",
    actor: profile,
    subjectType: "table",
    subjectId: parsed.table,
    metadata: {
      rowCount: parsed.rowCount,
      columns: parsed.columns,
      filtered: parsed.filtered,
    },
  });

  if (!recorded) {
    console.error("[audit] CSV export not recorded", {
      actor: profile.email,
      table: parsed.table,
    });
  }

  return NextResponse.json({ ok: recorded });
}
