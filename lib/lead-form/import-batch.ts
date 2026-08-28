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
 * lib/whatsapp/opt-in-lookup.ts.
 *
 * `lookupFailed` distinguishes "we don't know" (unconfigured environment or a failed
 * query — retryable, since nothing has been inserted yet at this point in the route)
 * from `batch === null` meaning "no such batch" (a genuinely bad id in the sheet —
 * permanent, retrying changes nothing). Same shape as
 * lib/whatsapp/opt-in-lookup.ts's `OptInLookup.lookupFailed`, for the same reason: a
 * transient Supabase blip must not be reported to the caller as a permanent client
 * error.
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

export interface ImportBatchLookup {
  /** The batch, or null when no row matches `batchId` — never null on a failed lookup. */
  batch: ImportBatch | null;
  /**
   * True when the environment is unconfigured or the query itself failed — a fact
   * DIFFERENT from `batch === null`. Mirrors OptInLookup.lookupFailed: "couldn't check"
   * must not read the same as "checked, and there's nothing there".
   */
  lookupFailed: boolean;
}

/** Fetch one batch by id. */
export async function loadImportBatch(
  batchId: string,
): Promise<ImportBatchLookup> {
  const client = getServiceSupabase();
  if (!client) return { batch: null, lookupFailed: true };
  const { data, error } = await client
    .from("lead_import_batches")
    .select("id, consent_statement")
    .eq("id", batchId)
    .maybeSingle();
  if (error) {
    console.error("[lead-form] batch lookup failed", error.message);
    return { batch: null, lookupFailed: true };
  }
  if (!data) return { batch: null, lookupFailed: false };
  return {
    batch: {
      id: data.id as string,
      consentStatement: (data.consent_statement as string | null) ?? null,
    },
    lookupFailed: false,
  };
}
