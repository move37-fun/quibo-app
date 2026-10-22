import { NextResponse } from "next/server";
import { AI_PARSE_ENABLED } from "@/config/ai-parse";
import { AUTO_PIPELINE_ENABLED } from "@/config/auto-pipeline";
import { holdReference } from "@/lib/bank-statements/hold-reference";
import { resumeBatch } from "@/lib/bank-statements/pipeline-resume";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { getDocumentStore } from "@/lib/documents/store";
import { getServiceSupabase } from "@/lib/supabase/server";
import { paidCaseEditResponse } from "@/lib/upload/paid-case";
export const runtime = "nodejs";

const refused = () =>
  NextResponse.json(
    { ok: false, error: "This statement cannot be retried right now." },
    { status: 400 },
  );

export async function POST(request: Request) {
  if (!AUTO_PIPELINE_ENABLED || !AI_PARSE_ENABLED) return refused();
  const body = (await request.json().catch(() => null)) as {
    token?: unknown;
    fileRef?: unknown;
  } | null;
  if (
    !body ||
    typeof body.token !== "string" ||
    !body.token.trim() ||
    typeof body.fileRef !== "string" ||
    !body.fileRef.trim()
  ) {
    return refused();
  }
  const token = body.token.trim();

  const leadId = await getCisDocumentStore().findLeadForUnexpiredToken(token);
  if (!leadId) return refused();
  const paidRefusal = await paidCaseEditResponse(leadId);
  if (paidRefusal) return paidRefusal;

  const store = getBankStatementStore();
  const batchIds = await store.listBatchIdsForLead(leadId);
  if (!batchIds) return refused();

  let batch: Awaited<ReturnType<typeof store.getBatch>> = null;
  let fileIndex = -1;
  for (const batchId of batchIds) {
    const candidate = await store.getBatch(batchId);
    if (!candidate || candidate.leadId !== leadId) return refused();
    const candidateIndex = candidate.files.findIndex(
      (_, index) => holdReference(token, batchId, index) === body.fileRef,
    );
    if (candidateIndex !== -1) {
      batch = candidate;
      fileIndex = candidateIndex;
      break;
    }
  }
  if (!batch || fileIndex === -1) return refused();

  let documentId: string | undefined;
  try {
    const documents = await getDocumentStore().listForLead(leadId);
    documentId = documents.find(
      (document) =>
        document.batchId === batch.id &&
        document.fileIndex === fileIndex &&
        document.storagePath === batch.files[fileIndex]?.path &&
        (document.documentType === "bank" ||
          document.documentType === "credit_card"),
    )?.id;
  } catch {
    return refused();
  }
  if (!documentId) return refused();

  const svc = getServiceSupabase();
  if (!svc) return refused();
  const { data, error } = await svc.rpc("request_canonical_bank_parse_retry", {
    p_document_id: documentId,
    p_batch_id: batch.id,
    p_lead_id: leadId,
  });
  if (error || data?.ok !== true) return refused();
  await resumeBatch(batch.id);
  return NextResponse.json({ ok: true });
}
