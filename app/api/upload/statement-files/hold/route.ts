import { NextResponse } from "next/server";
import {
  recordHeldFile,
  recordStatementReviewComplete,
} from "@/lib/bank-statements/file-decision-store";
import { holdReference } from "@/lib/bank-statements/hold-reference";
import { summarizeParsedFiles } from "@/lib/bank-statements/parsed-status";
import { getParsedStatementsForBatch } from "@/lib/bank-statements/parsed-store";
import { resumeBatch } from "@/lib/bank-statements/pipeline-resume";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { loadCaseProposals } from "@/lib/live-questions/case-proposals";
import { paidCaseEditResponse } from "@/lib/upload/paid-case";

export const runtime = "nodejs";

const refused = () =>
  NextResponse.json(
    { ok: false, error: "We could not save that choice. Please try again." },
    { status: 400 },
  );

export async function POST(request: Request) {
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

  const file = batch.files[fileIndex];
  if (!file?.path) return refused();

  const rows = await getParsedStatementsForBatch(batch.id);
  if (rows === null) return refused();
  const statuses = summarizeParsedFiles(
    batch.files.map((entry) => entry.path ?? null),
    rows,
  );
  const status = statuses[fileIndex];

  if (status?.kind !== "held") {
    if (status?.kind !== "failed") return refused();
    const saved = await recordHeldFile({
      leadId,
      batchId: batch.id,
      fileIndex,
      filePath: file.path,
      sourceType: status.source,
    });
    if (!saved) return refused();
  }

  // The hold can unblock a healthy sibling family. Resume delegates the exact
  // next step to the existing state machine and never retries this held file.
  await resumeBatch(batch.id);

  const proposals = await loadCaseProposals(leadId);
  if (proposals.kind === "ready" || proposals.kind === "none") {
    // ⚠️ Recorded, but the subbie is not told. A "your statement review is ready"
    // text fired here until the SMS notifications were removed (Sep 2026), so the
    // case now goes quiet at exactly the point it becomes answerable.
    await recordStatementReviewComplete(leadId);
  }

  return NextResponse.json({ ok: true });
}
