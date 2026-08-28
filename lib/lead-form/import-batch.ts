/**
 * Load the `lead_import_batches` row a Facebook lead-form submission points at.
 *
 * Exists so POST /api/leads/from-lead-form can derive `whatsappNamedInConsent` from
 * what the FORM's own consent wording actually said — snapshotted on the batch at
 * import/mint time — rather than from the request body or a hardcoded assumption. Same
 * reasoning as `consentMethod` on /api/leads: a caller must not be able to assert a
 * permission it did not obtain.
 *
 * Uses the nullable `getServiceSupabase()`, never the throwing `getAdminSupabase()`:
 * this is reached by an unattended n8n webhook, which must never have a missing
 * environment turn into an unhandled exception — same reasoning as
 * lib/whatsapp/opt-in-lookup.ts. An unconfigured environment, a failed query, and a
 * genuinely unknown id all come back as `null` so the route can 400 uniformly rather
 * than guess at a permission it cannot verify.
 */

import "server-only";
import { getServiceSupabase } from "@/lib/supabase/server";

export interface ImportBatch {
  id: string;
  /**
   * The verbatim wording snapshotted for this batch, or null when the batch's
   * `consent_statement_source` is 'not_captured' (e.g. the historical First-20 batch).
   */
  consentStatement: string | null;
}

/** Fetch one batch by id, or null if it can't be read (unconfigured, error, or missing). */
export async function loadImportBatch(
  batchId: string,
): Promise<ImportBatch | null> {
  const client = getServiceSupabase();
  if (!client) return null;
  const { data, error } = await client
    .from("lead_import_batches")
    .select("id, consent_statement")
    .eq("id", batchId)
    .maybeSingle();
  if (error) {
    console.error("[lead-form] batch lookup failed", error.message);
    return null;
  }
  if (!data) return null;
  return {
    id: data.id as string,
    consentStatement: (data.consent_statement as string | null) ?? null,
  };
}
