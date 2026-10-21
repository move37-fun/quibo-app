import "server-only";
import {
  CONTACT_DOCUMENT_BUCKET,
  MAX_CONTACT_DOCUMENT_FILES,
} from "@/config/contact";
import { getServiceSupabase } from "@/lib/supabase/server";
import { sanitizeFilename, validateStatementFiles } from "@/lib/uploads/files";
import {
  type ContactAttachment,
  type ContactEnquiry,
  type SaveEnquiryResult,
  SupabaseContactStore,
} from "./store";

/** Store supporting PDFs and their message together, outside the parsing pipeline. */
export async function saveContactDocuments(
  enquiry: ContactEnquiry,
  files: readonly File[],
  leadId?: string,
): Promise<SaveEnquiryResult> {
  const client = getServiceSupabase();
  if (!client)
    return {
      ok: false,
      error: "Document support is temporarily unavailable. Please try again.",
    };
  const validation = files.length
    ? validateStatementFiles(files, MAX_CONTACT_DOCUMENT_FILES)
    : null;
  if (validation) return { ok: false, error: validation };
  const bucket = client.storage.from(CONTACT_DOCUMENT_BUCKET);
  // General enquiries have no case ownership. Keep a separate server-minted
  // namespace so staff audit never mistakes an enquiry id for a lead id.
  const prefix = `${leadId ?? "enquiries"}/${crypto.randomUUID()}`;
  const attachments: ContactAttachment[] = [];
  try {
    // Read and release one file at a time to bound Worker memory. Validate the
    // bytes as well as the caller's MIME label before accepting a PDF.
    for (const [index, file] of files.entries()) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (
        !bytes.length ||
        new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-"
      )
        throw new Error("Invalid PDF");
      const name = sanitizeFilename(file.name);
      const path = `${prefix}/${index}-${name}`;
      const { error } = await bucket.upload(path, bytes, {
        contentType: "application/pdf",
        upsert: false,
      });
      if (error) throw new Error("Upload failed");
      attachments.push({ name, path, size: bytes.length });
    }
    const result = await new SupabaseContactStore(client).save({
      ...enquiry,
      ...(leadId ? { leadId } : {}),
      attachments,
    });
    if (result.ok) return result;
  } catch {
    // Report no success unless both the private objects and contact manifest exist.
  }
  if (attachments.length) {
    try {
      const { error } = await bucket.remove(
        attachments.map((file) => file.path),
      );
      if (error)
        console.error(
          "[contact] incomplete document submission cleanup failed",
        );
    } catch {
      console.error(
        "[contact] incomplete document submission cleanup unavailable",
      );
    }
  }
  return {
    ok: false,
    error:
      "We couldn't send your message and documents. Please check that your files are PDFs and try again.",
  };
}
