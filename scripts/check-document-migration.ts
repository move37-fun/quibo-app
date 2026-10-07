import "server-only";
import { getServiceSupabase } from "@/lib/supabase/server";

/** Read-only reconciliation. Never emits credentials, names or statement contents. */
export async function checkDocumentMigration(): Promise<{
  ok: boolean;
  mismatches: string[];
}> {
  const svc = getServiceSupabase();
  if (!svc) throw new Error("Supabase is not configured");
  const { data, error } = await svc.rpc("check_document_inventory");
  if (error || !data) throw new Error("Could not verify document migration");
  return {
    ok: data.ok === true,
    mismatches: Array.isArray(data.mismatches)
      ? data.mismatches
      : ["invalid_verification_response"],
  };
}
