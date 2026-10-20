import "server-only";
import { AI_PARSE_ENABLED } from "@/config/ai-parse";
import { AUTO_PIPELINE_ENABLED } from "@/config/auto-pipeline";
import { getServiceSupabase } from "@/lib/supabase/server";

/** Optional during rolling deployment: old schemas retain manual recovery. */
export async function loadAutomaticRetryPaths(
  leadId: string,
): Promise<Set<string>> {
  if (!AI_PARSE_ENABLED || !AUTO_PIPELINE_ENABLED) return new Set();
  const client = getServiceSupabase();
  if (!client) return new Set();
  try {
    const paths = new Set<string>();
    // Page explicitly so older files are not silently excluded by the API row cap.
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await client
        .from("documents")
        .select("storage_path")
        .eq("lead_id", leadId)
        .eq("automatic_retry_used", false)
        .is("removed_at", null)
        .not("sha256", "is", null)
        .order("id")
        .range(offset, offset + 499);
      if (error || !data) return new Set();
      for (const row of data) paths.add(row.storage_path);
      if (data.length < 500) return paths;
    }
  } catch {
    return new Set();
  }
}
