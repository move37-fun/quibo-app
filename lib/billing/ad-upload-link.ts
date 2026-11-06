import "server-only";
import { UPLOAD_TOKEN_TTL_HOURS } from "@/config/uploads";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { getServiceSupabase } from "@/lib/supabase/server";

/** One private upload token across simultaneous browser and webhook fulfillment. */
export async function ensureAdUploadToken(
  leadId: string,
): Promise<string | null> {
  const db = getServiceSupabase();
  if (db) {
    const { data, error } = await db.rpc("ensure_ad_upload_link", {
      p_lead_id: leadId,
      p_expires_at: new Date(
        Date.now() + UPLOAD_TOKEN_TTL_HOURS * 3600_000,
      ).toISOString(),
    });
    if (error) {
      console.error("[ad-checkout] upload link unavailable", error.message);
      return null;
    }
    return typeof data === "string" ? data : null;
  }
  // The in-memory store is only used in local/test mode; there is one process.
  const documents = getCisDocumentStore();
  const existing = await documents.findActiveTokenForLead(leadId);
  if (existing) return existing;
  const minted = await documents.createUploadLink(leadId);
  return minted.ok ? (minted.token ?? null) : null;
}
