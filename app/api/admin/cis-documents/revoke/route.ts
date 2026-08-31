/**
 * Admin-only: revoke every live upload link for one lead.
 *
 * ⚠️ DELIBERATELY NOT FAIL-CLOSED ON AUDIT, unlike its sibling that MINTS a link
 * (POST /api/admin/cis-documents/link). The mint routes withhold a CREDENTIAL when the
 * trail cannot be written, because an unrecorded disclosure is worse than a retry. This
 * route WITHDRAWS a credential: applying the same rule here would leave a live link open
 * during an audit outage, which is exactly the harm this endpoint exists to prevent. So it
 * revokes first, then reports whether the audit row landed — never the other way round.
 */

import { type NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { isUuid } from "@/lib/admin/audit-fields";
import { getCisDocumentStore } from "@/lib/cis-documents/store";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { profile } = gate.session;

  const body = (await request.json().catch(() => null)) as {
    leadId?: unknown;
  } | null;
  const leadId = body?.leadId;
  // Same reason as the mint route: a non-uuid reaching admin_audit_log.lead_id fails the
  // whole INSERT with 22P02 and loses the row silently, so guard before doing any work.
  if (!isUuid(leadId)) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const result = await getCisDocumentStore().revokeUploadLink(leadId);
  if (!result.ok) {
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }

  const recorded = await logAdminAction({
    action: "upload_link_revoked",
    actor: profile,
    subjectType: "lead",
    subjectId: leadId,
    leadId,
    metadata: { revoked: result.revoked },
  });

  if (!recorded) {
    // Unlike the mint route's withheld-link log line, the action here has already
    // happened — this is purely surfacing the audit gap for someone to notice.
    console.error("[audit] upload link revoked without a trail row", {
      actor: profile.email,
      lead: leadId,
    });
  }

  return NextResponse.json(
    { revoked: result.revoked, auditRecorded: recorded },
    { status: 200 },
  );
}
