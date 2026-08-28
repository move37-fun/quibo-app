/**
 * Resolve a lead's WhatsApp opt-in state from the `leads` table — the impure half of
 * the three-state rule whose pure half is `whatsAppSendAllowed` in ./opt-in.ts.
 *
 * Shared rather than per-caller, and the sharing is the point: "a decline on ANY matched
 * row wins" is a compliance rule, and a second call site re-implementing it slightly
 * differently is exactly the bypass commit db80323 closed. Both senders now read the
 * same merge — the admin composer (app/api/admin/whatsapp/send) and the unattended
 * Facebook lead-form intake (lib/lead-form/intake.ts).
 *
 * The Supabase client is INJECTED rather than resolved here, because the two callers
 * need different failure behaviour from an unconfigured environment: the admin route
 * uses the throwing `getAdminSupabase()` behind an already-checked admin gate, while the
 * webhook-driven intake uses the nullable `getServiceSupabase()` and must never have a
 * missing environment turn into an exception.
 */

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeE164 } from "@/lib/admin/phone";
import type { WhatsAppOptInState } from "@/lib/whatsapp/opt-in";

/**
 * The result of resolving a lead's WhatsApp opt-in state — enough for both the decision
 * and the audit trail, which need different things from the same lookup.
 */
export interface OptInLookup {
  /** The three-state value fed to `whatsAppSendAllowed` — see WhatsAppOptInState. */
  state: WhatsAppOptInState;
  /**
   * The id of the row `state` actually came from, or `null` when nothing matched (or the
   * query failed). Exists so a denial can be audited against the lead that really
   * declined rather than the request body's `leadId` — which can be `null` (a
   * number-only match) or point at a lead that no longer exists (a stale id) — see the
   * call site.
   */
  matchedLeadId: string | null;
  /**
   * True when the Supabase query itself failed. This is a DIFFERENT fact from
   * `matches.length === 0`: a failure means "we don't know", not "no record on file",
   * and the caller still fails open on it (see the module doc on WhatsAppOptInState —
   * refusing every send on a transient blip would make the admin inbox unusable). The
   * flag exists so the audit trail can distinguish "checked, and allowed" from
   * "couldn't check" instead of the two looking identical.
   */
  lookupFailed: boolean;
}

/**
 * Resolves a lead's WhatsApp opt-in state for the consent gate at its call sites.
 *
 * ONE unfiltered select serves both lookups. `leads.mobile` is free text ("07…",
 * "+44 7…", with spaces), so there is no SQL predicate that would match it reliably —
 * normalising in code is the same rule the inbound webhook already uses
 * (app/api/twilio/incoming/route.ts). Volume is tiny (tens of leads), so a full select is
 * fine today. If `leads` ever grows enough to need indexing this: do NOT give the id
 * path its own solo `.eq("id", …)` query — under the decline-wins rule below that is
 * *exactly* the resolution commit db80323 closed as a bypass (a lookup that only checks
 * id returns "no record" and allows, even when the SAME PHONE NUMBER has a declined row
 * on file). The correct future shape is two indexed queries — one by id, one by a
 * normalised-phone column — unioned in code with the same decline-wins merge as today.
 * The actual blocker on pushing either query into SQL is that `leads.mobile` has no
 * normalised column to index against; that needs its own migration + backfill first.
 *
 * MATCHES ON BOTH KEYS, NEVER JUST ONE. An earlier version of this function preferred
 * `leadId` and stopped looking the moment it had an answer — so a stale, deleted, or
 * duplicate lead id that matched no row returned `undefined` (allow) even when a
 * DIFFERENT row for the same phone number was on file as declined. That is a live bypass
 * of the one rule this module exists to enforce, so every row matching EITHER the id OR
 * the normalised number is collected, and a decline on ANY of them wins — see below.
 */
export async function whatsAppOptInFor(
  client: SupabaseClient,
  leadId: string | null,
  contact: string,
): Promise<OptInLookup> {
  const e164 = normalizeE164(contact);
  const { data, error } = await client
    .from("leads")
    .select("id, mobile, whatsapp_opt_in");
  if (error) {
    // A failed query is not a lookup miss — see `lookupFailed` above. Logged the same
    // way other Supabase failures are logged in this repo (e.g. lib/bank-statements).
    console.error("[whatsapp-opt-in] leads lookup failed", error.message);
    return { state: undefined, matchedLeadId: null, lookupFailed: true };
  }
  const rows = (data ?? []) as {
    id: string;
    mobile: string | null;
    whatsapp_opt_in: boolean | null;
  }[];
  const matches = rows.filter(
    (lead) =>
      (leadId !== null && lead.id === leadId) ||
      (e164 !== null && normalizeE164(lead.mobile) === e164),
  );
  if (matches.length === 0) {
    // No row on either key: undefined, meaning "no record either way" — never a refusal.
    return { state: undefined, matchedLeadId: null, lookupFailed: false };
  }
  // A DECLINE ON ANY MATCHED ROW WINS, even if a different matched row disagrees. The
  // two failure modes are not symmetric: wrongly refusing costs a blocked message staff
  // can see in the UI and the audit trail and can escalate, while wrongly sending to
  // someone who declined is an unrecoverable compliance breach. When the id and the
  // number point at different answers, the safer one wins.
  const declined = matches.find((lead) => lead.whatsapp_opt_in === false);
  if (declined) {
    return { state: false, matchedLeadId: declined.id, lookupFailed: false };
  }
  // No decline on record. Prefer the id-matched row — `leadId` is the caller's stated
  // intent (the admin UI always supplies it) — so the returned row still reads as that
  // specific lead's rather than whichever matched row happened first.
  //
  // NOTE: this preference is currently INERT for the *decision* — once we're past the
  // decline check above, `state` can only be `true` or `null`, and `whatsAppSendAllowed`
  // allows both identically, so byId vs matches[0] never changes what the caller does.
  // It is kept as future-proofing for the day something other than a bare allow/refuse
  // reads this value (e.g. surfacing "opted in" vs "never asked" differently in the UI),
  // so don't go hunting for behaviour it doesn't currently have.
  const byId =
    leadId !== null ? matches.find((lead) => lead.id === leadId) : undefined;
  const chosen = byId ?? matches[0];
  return {
    state: chosen.whatsapp_opt_in ?? null,
    matchedLeadId: chosen.id,
    lookupFailed: false,
  };
}
