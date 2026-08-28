/**
 * Load the `lead_import_batches` row a Facebook lead-form submission points at.
 *
 * Exists so POST /api/leads/from-lead-form can read `whatsappNamedInConsent` from what
 * the OPERATOR declared about the form's own consent wording — recorded on the batch at
 * mint time — rather than from the request body or a hardcoded assumption. Same
 * reasoning as `consentMethod` on /api/leads: a caller must not be able to assert a
 * permission it did not obtain.
 *
 * The declaration is READ, never re-derived. Two generations of regex tried to infer it
 * from `consent_statement` and both shipped defects in the unrecoverable direction; see
 * the column comment in 20260828140000_lead_import_batches_whatsapp_named.sql. The
 * statement is still snapshotted here, because it remains the evidence behind the
 * declaration — it is simply not parsed.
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
   *
   * EVIDENCE, not an input to any decision. Nothing parses it.
   */
  consentStatement: string | null;
  /**
   * The operator's declaration that the wording above names WhatsApp as a channel we
   * may use to contact these leads, unconditionally.
   *
   * THREE-STATE, and `null` is carried through rather than flattened here: it means
   * "never declared" (a batch minted before the column existed, or a CSV import, which
   * does not ask), which is a different fact from an explicit `false` ("read it, it
   * does not"). The route is where it collapses to a send decision — see there.
   */
  whatsappNamedInConsent: boolean | null;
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
    .select("id, consent_statement, whatsapp_named_in_consent")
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
      whatsappNamedInConsent:
        (data.whatsapp_named_in_consent as boolean | null) ?? null,
    },
    lookupFailed: false,
  };
}
