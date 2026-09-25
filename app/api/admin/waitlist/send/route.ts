import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { launchReadiness, sendWaitlistBatch } from "@/lib/waitlist/launch";

/** One operator click claims at most 20 pending members; no scheduled sender. */
export async function POST() {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const readiness = await launchReadiness();
  if (!readiness.ready) {
    return NextResponse.json(
      { error: "launch_not_ready", reasons: readiness.reasons },
      { status: 409 },
    );
  }
  try {
    const counts = await sendWaitlistBatch(20);
    const auditRecorded = await logAdminAction({
      action: "waitlist_launch_batch",
      actor: gate.session.profile,
      subjectType: "lead",
      metadata: counts,
    });
    return NextResponse.json({ ...counts, auditRecorded });
  } catch {
    await logAdminAction({
      action: "waitlist_launch_batch",
      actor: gate.session.profile,
      subjectType: "lead",
      outcome: "failed",
    });
    return NextResponse.json({ error: "batch_failed" }, { status: 500 });
  }
}
