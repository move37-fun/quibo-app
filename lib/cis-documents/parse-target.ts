/** Resolve one upload link's live CIS manifest in stable processing order. */
import { getAdminSupabase } from "@/lib/admin/data";
import { listParseDocumentsForUploadLink } from "@/lib/documents/parse-store";

export interface CisParseFileTarget {
  id?: string;
  batchId?: string;
  sha256?: string | null;
  sizeBytes?: number | null;
  path: string;
  name: string;
  type: string;
}
export interface CisParseTarget {
  /** Upload-link ID; the stable credential can own several receipt batches. */
  documentId: string;
  leadId: string | null;
  uploadToken: string;
  files: CisParseFileTarget[];
}
export type CisParseTargetResult =
  | { ok: true; target: CisParseTarget }
  | { ok: false; reason: "not_found" | "read_failed" };

export async function getCisParseTarget(
  documentId: string,
): Promise<CisParseTargetResult> {
  try {
    const client = getAdminSupabase();
    const { data, error } = await client
      .from("upload_links")
      .select("id,lead_id,upload_token")
      .eq("id", documentId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return { ok: false, reason: "not_found" };
    const files = await listParseDocumentsForUploadLink(documentId, client);
    return {
      ok: true,
      target: {
        documentId: data.id,
        leadId: data.lead_id,
        uploadToken: data.upload_token,
        files: files.map((file) => ({
          id: file.id,
          batchId: file.batchId,
          sha256: file.sha256,
          sizeBytes: file.sizeBytes,
          path: file.storagePath,
          name: file.name,
          type: file.mimeType ?? "",
        })),
      },
    };
  } catch (err) {
    console.error(
      "[cis-parse] canonical target read failed",
      err instanceof Error ? err.message : String(err),
    );
    return { ok: false, reason: "read_failed" };
  }
}
