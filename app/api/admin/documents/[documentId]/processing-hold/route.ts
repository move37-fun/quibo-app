import { NextResponse } from "next/server";
import { isDurableStatementQueueEnabled } from "@/config/auto-pipeline";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminActionWithId } from "@/lib/admin/audit";
import { isUuid } from "@/lib/admin/audit-fields";
import { getAdminSupabase } from "@/lib/admin/data";
import { readBatchClaimActivity } from "@/lib/bank-statements/pipeline-lease";
import { readCisPipelineActivity } from "@/lib/cis-documents/pipeline-lease";
import {
  findActiveProcessingHold,
  resolveProcessingHold,
} from "@/lib/pipeline/processing-hold";
import { enqueueStatementWork } from "@/lib/pipeline/queue-dispatch";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ documentId: string }> },
) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { documentId } = await params;
  if (!isUuid(documentId))
    return NextResponse.json({ error: "invalid_document" }, { status: 400 });
  const body = (await request.json().catch(() => null)) as {
    resolutionEvidence?: unknown;
    retry?: unknown;
  } | null;
  const evidence =
    typeof body?.resolutionEvidence === "string"
      ? body.resolutionEvidence.trim()
      : "";
  if (
    evidence.length < 10 ||
    evidence.length > 2000 ||
    typeof body?.retry !== "boolean"
  )
    return NextResponse.json({ error: "invalid_resolution" }, { status: 400 });
  if (body.retry && !isDurableStatementQueueEnabled())
    return NextResponse.json({ error: "queue_unavailable" }, { status: 409 });

  const svc = getAdminSupabase();
  const { data: document, error } = await svc
    .from("documents")
    .select("id,lead_id,document_type,sha256,batch_id,removed_at")
    .eq("id", documentId)
    .maybeSingle();
  if (error)
    return NextResponse.json({ error: "read_failed" }, { status: 503 });
  if (!document?.lead_id || document.removed_at)
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  const family = document.document_type as "bank" | "credit_card" | "cis";
  const hold = await findActiveProcessingHold({
    documentId,
    leadId: document.lead_id,
    family,
    sha256: document.sha256,
  });
  if (!hold)
    return NextResponse.json({ error: "hold_unavailable" }, { status: 409 });

  const { data: batch, error: batchError } = await svc
    .from("document_batches")
    .select("id,upload_link_id,superseded_at")
    .eq("id", document.batch_id)
    .maybeSingle();
  if (batchError || !batch || batch.superseded_at)
    return NextResponse.json({ error: "batch_unavailable" }, { status: 409 });
  const targetId = family === "cis" ? batch.upload_link_id : batch.id;
  if (body.retry && !targetId)
    return NextResponse.json({ error: "batch_unavailable" }, { status: 409 });
  const activity = body.retry
    ? family === "cis"
      ? await readCisPipelineActivity(targetId as string)
      : await readBatchClaimActivity(targetId as string)
    : null;
  if (body.retry && !activity)
    return NextResponse.json(
      { error: "activity_unavailable" },
      { status: 503 },
    );

  const auditEventId = await logAdminActionWithId({
    action: "statement_processing_hold_resolved",
    actor: gate.session.profile,
    subjectType: "file",
    subjectId: hold.id,
    leadId: document.lead_id,
    metadata: { retry: body.retry, documentId, evidence },
  });
  if (!auditEventId)
    return NextResponse.json({ error: "audit_unavailable" }, { status: 503 });
  try {
    await resolveProcessingHold({
      holdId: hold.id,
      actorId: gate.session.userId,
      auditEventId,
      evidence,
      retry: body.retry,
    });
  } catch {
    return NextResponse.json({ error: "hold_unavailable" }, { status: 409 });
  }
  if (!body.retry) return NextResponse.json({ ok: true, scheduled: false });
  const hop = activity?.rowCount ?? 0;
  const scheduled = await enqueueStatementWork(
    family === "cis"
      ? {
          version: 1,
          kind: "cis_document",
          documentId: targetId as string,
          hop,
        }
      : {
          version: 1,
          kind: "bank_card_batch",
          batchId: targetId as string,
          hop,
        },
  );
  return NextResponse.json(
    { ok: true, scheduled },
    { status: scheduled ? 200 : 503 },
  );
}
