import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { startTestRun, TestRunError } from "@/lib/ai-testing/runs";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const client = getServiceSupabase();
  if (!client)
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  const body = await request.json().catch(() => null);
  if (
    !body ||
    !Array.isArray(body.documentIds) ||
    body.documentIds.some((id: unknown) => typeof id !== "string") ||
    (body.draftId !== undefined && typeof body.draftId !== "string")
  )
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  try {
    const { id: caseId } = await context.params;
    const run = await startTestRun(client, {
      caseId,
      documentIds: body.documentIds,
      draftId: body.draftId,
      actor: gate.session.profile,
    });
    const audited = await logAdminAction({
      action: "ai_test_run_started",
      actor: gate.session.profile,
      subjectType: "lead",
      subjectId: caseId,
      leadId: caseId,
      metadata: { runId: run.id, documentCount: body.documentIds.length },
    });
    if (!audited)
      return NextResponse.json(
        { error: "audit_unavailable", runId: run.id },
        { status: 503 },
      );
    return NextResponse.json(run, { status: 201 });
  } catch (error) {
    const code = error instanceof TestRunError ? error.code : "unavailable";
    const status =
      code === "invalid"
        ? 400
        : code === "not_found"
          ? 404
          : code === "conflict"
            ? 409
            : code === "forbidden"
              ? 403
              : 503;
    return NextResponse.json({ error: code }, { status });
  }
}
