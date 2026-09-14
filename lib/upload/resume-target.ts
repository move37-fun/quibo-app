/**
 * Resolve the upload token a returning browser may come back to, or null.
 *
 * ---------------------------------------------------------------------------
 * THE PROOF IS THE PAIR, AND EVERY FAILURE LOOKS THE SAME.
 * ---------------------------------------------------------------------------
 * The caller must hold BOTH the lead id (sessionStorage, unguessable UUIDv4) and
 * the `qb_sid` cookie stamped on that lead at capture. This is door 1 from
 * lib/bank-statements/store.ts, reused deliberately: it is the only proof a
 * browser that pressed Back still has, because the token itself is never
 * persisted.
 *
 * ⚠️ IT UNLOCKS MORE HERE THAN IT DOES THERE. Door 1 guards a write-only append
 * path, where the cookie is soft defence-in-depth and the lead id is the real
 * secret. This returns a READ credential. That step up was put to Gabriel on
 * 2026-09-14 and accepted; see the spec. Do not widen it further: in particular
 * never accept a lead id alone.
 *
 * The returned token is itself a credential: callers must never log it, never
 * put it in a response body, and never store it.
 *
 * EVERY FAILURE RETURNS null AND IS INDISTINGUISHABLE: bad shape, unknown lead,
 * lead with no session, mismatched session, unreadable row, no live token. A
 * caller must not be able to tell a real lead from a bogus one by watching which
 * null came back.
 */
import { isUuid } from "@/lib/admin/audit-fields";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { getServiceSupabase } from "@/lib/supabase/server";

export async function resolveResumeTarget(input: {
  leadId: unknown;
  sessionId: string | null;
}): Promise<string | null> {
  // A uuid, not merely non-empty: this value goes into a Supabase .eq() filter.
  if (!isUuid(input.leadId)) return null;
  // No cookie means no proof. Never fall back to the lead id alone.
  if (!input.sessionId || input.sessionId.trim().length === 0) return null;

  const client = getServiceSupabase();
  if (!client) return null;

  const { data, error } = await client
    .from("leads")
    .select("session_id")
    .eq("id", input.leadId)
    .maybeSingle();

  // Message only, never the row.
  if (error) {
    console.error("[upload] resume lead read failed", error.message);
    return null;
  }
  // A lead with no session_id never ran the calculator (imported cohorts), so
  // there is nothing this browser could match against.
  if (!data?.session_id) return null;
  if (data.session_id !== input.sessionId) return null;

  return await getCisDocumentStore().findActiveTokenForLead(
    String(input.leadId),
  );
}
