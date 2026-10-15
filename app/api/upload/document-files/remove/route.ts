import { NextResponse } from "next/server";
import { requireCustomerApiSession } from "@/lib/auth/customer-session";
import { reuseDocumentProposals } from "@/lib/bank-statements/document-removal";
import { kickOffStatementPipeline } from "@/lib/bank-statements/pipeline-kickoff";
import {
  type BatchRow,
  getBankStatementStore,
} from "@/lib/bank-statements/store";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { getDocumentStore } from "@/lib/documents/store";
import type { DocumentRecord } from "@/lib/documents/types";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { getServiceSupabase } from "@/lib/supabase/server";
import { parseCaseOwnership } from "@/lib/upload/case-ownership";
import { documentRemovalReference } from "@/lib/upload/document-removal-reference";
import { paidCaseEditResponse } from "@/lib/upload/paid-case";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const refused = (
  error = "We could not remove that statement. Please try again.",
) => NextResponse.json({ ok: false, error }, { status: 400 });

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    token?: unknown;
    fileRef?: unknown;
    ownership?: unknown;
  } | null;
  if (!body || typeof body.fileRef !== "string" || !body.fileRef.trim())
    return refused();

  let leadId: string | null;
  let referenceScope: string;
  if (body.ownership !== undefined) {
    const ownership = parseCaseOwnership(body.ownership);
    if (ownership?.kind !== "session") return refused();
    const gate = await requireCustomerApiSession();
    if (gate.status === "mfa-required") return gate.response;
    const email = gate.status === "ok" ? gate.profile.email : null;
    if (!email) return refused();
    const cases = await findAdoptableCases(email);
    if (!cases.some((entry) => entry.leadId === ownership.leadId))
      return refused();
    leadId = ownership.leadId;
    referenceScope = ownership.leadId;
  } else {
    if (typeof body.token !== "string" || !body.token.trim()) return refused();
    const token = body.token.trim();
    leadId = await getCisDocumentStore().findLeadForUnexpiredToken(token);
    referenceScope = token;
  }
  const client = getServiceSupabase();
  if (!leadId || !client) return refused();
  const paidRefusal = await paidCaseEditResponse(leadId);
  if (paidRefusal) return paidRefusal;

  let removedBatch: BatchRow | undefined;
  let target:
    | { bucket: "cis-statements" | "bank-statements"; id: string; path: string }
    | undefined;
  let documents: DocumentRecord[];
  try {
    documents = await getDocumentStore().listForLead(leadId);
  } catch {
    return refused();
  }
  const cisBatchIds = [
    ...new Set(
      documents
        .filter((document) => document.documentType === "cis")
        .map((document) => document.batchId),
    ),
  ];
  const cisLinks = new Map<string, string>();
  if (cisBatchIds.length) {
    const { data: batches, error } = await client
      .from("document_batches")
      .select("id,upload_link_id")
      .eq("lead_id", leadId)
      .in("id", cisBatchIds);
    if (error || !batches) return refused();
    for (const batch of batches) {
      if (typeof batch.upload_link_id === "string")
        cisLinks.set(batch.id, batch.upload_link_id);
    }
  }
  for (const document of documents) {
    const groupId =
      document.documentType === "cis"
        ? cisLinks.get(document.batchId)
        : document.batchId;
    if (!groupId || document.leadId !== leadId) continue;
    if (
      documentRemovalReference(
        referenceScope,
        groupId,
        document.storagePath,
      ) !== body.fileRef
    )
      continue;
    target = {
      bucket: document.storageBucket,
      id: groupId,
      path: document.storagePath,
    };
    if (document.documentType !== "cis") {
      const bank = await getBankStatementStore().getBatch(groupId);
      if (!bank || bank.leadId !== leadId) return refused();
      removedBatch = bank;
    }
    break;
  }
  if (!target) return refused();

  const { data, error } = await client.rpc(
    "remove_canonical_customer_document",
    {
      p_lead_id: leadId,
      p_bucket: target.bucket,
      p_target_id: target.id,
      p_path: target.path,
    },
  );
  if (error) {
    if (error.message.includes("Return already authorised"))
      return NextResponse.json(
        {
          ok: false,
          error:
            "Your return has already been authorised, so its documents cannot be changed.",
        },
        { status: 409 },
      );
    return refused();
  }

  const replacementId = (data as { replacementBatchId?: unknown } | null)
    ?.replacementBatchId;
  if (typeof replacementId === "string") {
    try {
      // Prepare the category cache before scheduling the first replacement hop.
      if (
        removedBatch &&
        !(await reuseDocumentProposals(removedBatch, replacementId))
      ) {
        console.error(
          "[upload] remaining document categories could not be reused",
        );
      }
      await kickOffStatementPipeline(replacementId);
    } catch {
      console.error("[upload] replacement statement processing kickoff failed");
    }
  }
  // The transaction has already removed the file from every active calculation.
  // Delete its private object afterwards: doing this first would leave a live
  // manifest pointing at missing bytes if the database update then failed.
  try {
    const { error: storageError } = await client.storage
      .from(target.bucket)
      .remove([target.path]);
    if (storageError)
      console.error("[upload] removed document object cleanup failed");
  } catch {
    console.error("[upload] removed document object cleanup failed");
  }
  return NextResponse.json({ ok: true });
}
