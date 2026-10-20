import { NextResponse } from "next/server";
import { kickOffStatementPipeline } from "@/lib/bank-statements/pipeline-kickoff";
import { kickOffCisStatementPipeline } from "@/lib/cis-documents/pipeline-kickoff";
import { getDocumentStore } from "@/lib/documents/store";
import { getServiceSupabase } from "@/lib/supabase/server";
import { documentRemovalReference } from "@/lib/upload/document-removal-reference";
import { paidCaseEditResponse } from "@/lib/upload/paid-case";
import { resolveCaseRequest } from "@/lib/upload/resolve-case-request";
import { sanitizeFilename, validateStatementFiles } from "@/lib/uploads/files";

export const runtime = "nodejs";
const refused = () => NextResponse.json({ ok: false }, { status: 400 });

/** Replace one failed file, using its stored bytes or a customer's new selection. */
export async function POST(request: Request) {
  let body: { token?: unknown; ownership?: unknown; fileRef?: unknown } | null;
  let replacement: File | null = null;
  try {
    if (request.headers.get("content-type")?.includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      if (!(file instanceof File) || validateStatementFiles([file], 1))
        return refused();
      replacement = file;
      const ownership = form.get("ownership");
      body = {
        token: form.get("token"),
        ownership:
          typeof ownership === "string" ? JSON.parse(ownership) : undefined,
        fileRef: form.get("fileRef"),
      };
    } else body = await request.json();
  } catch {
    return refused();
  }
  if (!body || typeof body.fileRef !== "string") return refused();
  const owned = await resolveCaseRequest(body);
  if (owned instanceof Response) return owned;
  if (!owned) return refused();
  const paid = await paidCaseEditResponse(owned.leadId);
  if (paid) return paid;
  const client = getServiceSupabase();
  if (!client) return refused();

  try {
    const store = getDocumentStore();
    const documents = await store.listForLead(owned.leadId);
    let target: (typeof documents)[number] | undefined;
    for (const document of documents) {
      if (document.leadId !== owned.leadId) continue;
      if (
        documentRemovalReference(
          owned.referenceScope,
          owned.leadId,
          document.storagePath,
        ) === body.fileRef
      ) {
        target = document;
        break;
      }
    }
    if (!target) return refused();
    const storage = client.storage.from(target.storageBucket);
    const prefix = target.storagePath.slice(
      0,
      target.storagePath.lastIndexOf("/") + 1,
    );
    const name = replacement?.name ?? target.name;
    const path = `${prefix}${crypto.randomUUID()}-${sanitizeFilename(name)}`;
    const bytes = replacement
      ? new Uint8Array(await replacement.arrayBuffer())
      : null;
    const sha256 = bytes
      ? Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)))
          .map((n) => n.toString(16).padStart(2, "0"))
          .join("")
      : target.sha256;
    if (!sha256) return refused();
    const stored = bytes
      ? await storage.upload(path, bytes, {
          contentType: replacement?.type,
          upsert: false,
        })
      : await storage.copy(target.storagePath, path);
    if (stored.error) return refused();
    const { data, error } = await client.rpc(
      "replace_failed_customer_document",
      {
        p_lead_id: owned.leadId,
        p_document_id: target.id,
        p_automatic: replacement === null,
        p_file: {
          path,
          name,
          type: replacement?.type ?? target.mimeType,
          size: replacement?.size ?? target.sizeBytes,
          sha256,
        },
      },
    );
    if (data?.pending === true || error || !data?.documentId) {
      // Only a confirmed SQL rollback (or a busy result before any write) makes
      // cleanup safe. A transport error may leave a transaction still running.
      if (
        data?.pending === true ||
        error?.code === "P0001" ||
        error?.code === "23505"
      ) {
        try {
          await storage.remove([path]);
        } catch {
          /* Private orphan, safe to clean up later. */
        }
      }
      return data?.pending === true
        ? NextResponse.json({ ok: false, pending: true }, { status: 409 })
        : refused();
    }
    // The transaction switched the manifest before deleting the old object.
    try {
      await storage.remove([target.storagePath]);
    } catch {
      console.error("[upload] replaced document object cleanup failed");
    }
    if (target.documentType === "cis")
      await kickOffCisStatementPipeline(data.uploadLinkId);
    else await kickOffStatementPipeline(data.batchId);
    return NextResponse.json({ ok: true });
  } catch {
    return refused();
  }
}
