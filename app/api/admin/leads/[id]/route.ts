/**
 * Admin-only: assign or unassign a lead's owner.
 *
 * Gated exactly like /api/admin/whatsapp/send and /api/admin/file-url — the feature
 * flag first (404 when the dashboard is dark), then the admin role (403). The
 * middleware matcher already covers /api/admin/:path*, so the session cookie is
 * fresh by the time we read it.
 *
 * The validation that matters (assignee is a real admin) lives in
 * lib/admin/lead-workflow.ts so it cannot be bypassed; this route just maps its
 * result codes onto HTTP.
 */

import { type NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import {
  updateLeadWorkflow,
  type WorkflowErrorCode,
} from "@/lib/admin/lead-workflow";

/** Result code → HTTP status. Bad input is the caller's fault; write_failed is ours. */
const STATUS_BY_CODE: Record<WorkflowErrorCode, number> = {
  not_found: 404,
  invalid_assignee: 400,
  write_failed: 500,
};

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { profile } = gate.session;

  const { id } = await params;
  const body = (await request.json().catch(() => null)) as {
    assignedTo?: unknown;
  } | null;
  if (!body || Object.keys(body).some((key) => key !== "assignedTo")) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  // `null` means unassign, so absence (not nullishness) is what leaves it alone.
  if (body.assignedTo === undefined) {
    return NextResponse.json({ error: "nothing_to_update" }, { status: 400 });
  }
  if (body.assignedTo !== null && typeof body.assignedTo !== "string") {
    return NextResponse.json({ error: "invalid_assignee" }, { status: 400 });
  }

  const result = await updateLeadWorkflow(id, body.assignedTo);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error, code: result.code },
      { status: STATUS_BY_CODE[result.code] },
    );
  }

  if (result.changed) {
    await logAdminAction({
      action: "lead_owner_changed",
      actor: profile,
      subjectType: "lead",
      subjectId: id,
      leadId: id,
      metadata: { from: result.previousAssignedTo, to: result.assignedTo },
    });
  }

  return NextResponse.json({
    ok: true,
    assignedTo: result.assignedTo,
    changed: result.changed,
  });
}
