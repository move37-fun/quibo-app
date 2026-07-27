/**
 * Admin-only: set a lead's pipeline status and/or owner.
 *
 * Gated exactly like /api/admin/whatsapp/send and /api/admin/file-url — the feature
 * flag first (404 when the dashboard is dark), then the admin role (403). The
 * middleware matcher already covers /api/admin/:path*, so the session cookie is
 * fresh by the time we read it.
 *
 * The validation that matters (known stage, assignee is a real admin) lives in
 * lib/admin/lead-workflow.ts so it cannot be bypassed; this route just maps its
 * result codes onto HTTP. A status change also appends a timeline entry there.
 */

import { type NextRequest, NextResponse } from "next/server";
import { ADMIN_DASHBOARD_ENABLED, ADMIN_ROLE } from "@/config/admin";
import { isLeadStatus } from "@/lib/admin/lead-status";
import {
  type LeadWorkflowPatch,
  updateLeadWorkflow,
  type WorkflowErrorCode,
} from "@/lib/admin/lead-workflow";
import { getCurrentProfile } from "@/lib/admin/session";

/** Result code → HTTP status. Bad input is the caller's fault; write_failed is ours. */
const STATUS_BY_CODE: Record<WorkflowErrorCode, number> = {
  not_found: 404,
  invalid_status: 400,
  invalid_assignee: 400,
  write_failed: 500,
};

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!ADMIN_DASHBOARD_ENABLED) {
    return new NextResponse("Not found", { status: 404 });
  }
  const profile = await getCurrentProfile();
  if (!profile || profile.role !== ADMIN_ROLE) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const { id } = await params;
  const body = (await request.json().catch(() => null)) as {
    status?: unknown;
    assignedTo?: unknown;
  } | null;
  if (!body) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  const patch: LeadWorkflowPatch = {};

  if (body.status !== undefined) {
    if (!isLeadStatus(body.status)) {
      return NextResponse.json({ error: "invalid_status" }, { status: 400 });
    }
    patch.status = body.status;
  }

  // `null` means unassign, so absence (not nullishness) is what leaves it alone.
  if ("assignedTo" in body && body.assignedTo !== undefined) {
    if (body.assignedTo !== null && typeof body.assignedTo !== "string") {
      return NextResponse.json({ error: "invalid_assignee" }, { status: 400 });
    }
    patch.assignedTo = body.assignedTo;
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: "nothing_to_update" }, { status: 400 });
  }

  // The acting admin is the actor on the timeline entry — never a client-sent id.
  const result = await updateLeadWorkflow(id, patch, profile.id);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error, code: result.code },
      { status: STATUS_BY_CODE[result.code] },
    );
  }

  return NextResponse.json({
    ok: true,
    status: result.status,
    assignedTo: result.assignedTo,
    changed: result.changed,
  });
}
