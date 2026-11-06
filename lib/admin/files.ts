/**
 * Admin file access — private-bucket listing + short-lived signed URLs, all via
 * the service-role client (server-only). The two buckets are private (no public
 * access); a signed URL is the only way to read an object, and we keep it short.
 *
 * CIS files are read from canonical `upload_links`, `document_batches`, and
 * `documents`. Only committed private objects appear in the listing. Bank files
 * are resolved through the same inventory by their statement batch.
 */

import "server-only";
import { getAdminSupabase } from "@/lib/admin/data";
import { WHATSAPP_DOCUMENT_BUCKET } from "@/lib/whatsapp/meta-media";

/** Buckets an admin may read. A hard allowlist so the signed-URL route can't be pointed elsewhere. */
export const ADMIN_BUCKETS = [
  "cis-statements",
  "bank-statements",
  "contact-documents",
] as const;
export type AdminBucket = (typeof ADMIN_BUCKETS)[number];

export function isAdminBucket(value: string): value is AdminBucket {
  return (ADMIN_BUCKETS as readonly string[]).includes(value);
}

/** A short-lived signed URL for one object, or null on error. Default 60s. */
export async function createSignedUrl(
  bucket: AdminBucket,
  path: string,
  expiresIn = 60,
): Promise<string | null> {
  const { data, error } = await getAdminSupabase()
    .storage.from(bucket)
    .createSignedUrl(path, expiresIn);
  if (error || !data) return null;
  return data.signedUrl;
}

/** WhatsApp files are opened only after the route resolves a canonical message ID. */
export async function createWhatsAppDocumentSignedUrl(
  path: string,
  expiresIn = 60,
): Promise<string | null> {
  const { data, error } = await getAdminSupabase()
    .storage.from(WHATSAPP_DOCUMENT_BUCKET)
    .createSignedUrl(path, expiresIn);
  return error || !data ? null : data.signedUrl;
}

export interface StoredFile {
  name: string;
  path: string;
  size?: number;
  type?: string;
}

/** List committed CIS files for one lead and upload link, in stable batch/file order. */
export async function listCisFiles(
  leadId: string,
  token: string,
): Promise<StoredFile[]> {
  const client = getAdminSupabase();
  const { data: link, error: linkError } = await client
    .from("upload_links")
    .select("id")
    .eq("lead_id", leadId)
    .eq("upload_token", token)
    .maybeSingle();
  if (linkError) throw new Error("CIS inventory unavailable");
  if (!link) return [];
  const { data: batches, error: batchError } = await client
    .from("document_batches")
    .select("id")
    .eq("lead_id", leadId)
    .eq("upload_link_id", link.id)
    .eq("intake_kind", "cis");
  if (batchError || !batches) throw new Error("CIS inventory unavailable");
  if (batches.length === 0) return [];
  const { data: documents, error: documentError } = await client
    .from("documents")
    .select("name,storage_path,size_bytes,mime_type,batch_id,file_index")
    .eq("lead_id", leadId)
    .eq("document_type", "cis")
    .is("removed_at", null)
    .in(
      "batch_id",
      batches.map((batch) => batch.id),
    )
    .order("uploaded_at", { ascending: true })
    .order("file_index", { ascending: true });
  if (documentError || !documents) throw new Error("CIS inventory unavailable");
  return documents.map((file) => ({
    name: String(file.name),
    path: String(file.storage_path),
    size: typeof file.size_bytes === "number" ? file.size_bytes : undefined,
    type: typeof file.mime_type === "string" ? file.mime_type : undefined,
  }));
}
