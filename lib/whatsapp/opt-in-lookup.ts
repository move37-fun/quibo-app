/**
 * Resolve a lead's WhatsApp opt-in state — the impure half of the three-state rule whose
 * pure half is `whatsAppSendAllowed` in ./opt-in.ts.
 *
 * TWO SOURCES SINCE STOP HANDLING SHIPPED, and the rule spans both. `leads.whatsapp_opt_in`
 * is the live per-lead permission; `whatsapp_consent_events` is the append-only history,
 * and doubles as the SUPPRESSION RECORD for a number with no lead row at all — someone we
 * never captured, or whose lead was erased (that table is `retain` in the erasure map
 * exactly so a refusal outlives the lead). Without the second source a STOP from an
 * unmatched number resolves to `undefined`, which ALLOWS, and the admin composer would
 * happily message someone who had asked us not to.
 *
 * Where both sources exist they are written in the same operation
 * (lib/whatsapp/apply-opt-out.ts), so they can only disagree via direct SQL — and
 * decline-wins resolves that safely.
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
/**
 * Whether this number's consent history ends in a withdrawal.
 *
 * Reads the NEWEST whatsapp_consent_events row for the number and asks what it decided.
 * Keyed on `new_state`, not on `source`: an admin-recorded decline is as binding as a
 * customer's STOP, and keying on the source would honour one and miss the other.
 *
 * Newest-wins rather than "any stop ever", because a later START is a genuine
 * re-subscription and must not be overridden by an older refusal. This is the one place
 * decline-wins does NOT apply, and the distinction is real: those two records are the
 * same person changing their mind in a known order, not two sources disagreeing.
 *
 * Fails OPEN on a query error, matching how this module already treats an unreadable
 * `leads` table: an outage that silently muted every send would be its own incident, and
 * `lookupFailed` exists so the trail can tell "checked and allowed" from "couldn't check".
 */
async function hasSuppressingStop(
  client: SupabaseClient,
  e164: string,
): Promise<boolean | "unavailable"> {
  const { data, error } = await client
    .from("whatsapp_consent_events")
    .select("new_state")
    .eq("contact_e164", e164)
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) {
    console.error(
      "[whatsapp-opt-in] consent event lookup failed",
      error.message,
    );
    return "unavailable";
  }
  const newest = (data ?? [])[0] as { new_state: boolean | null } | undefined;
  return newest?.new_state === false;
}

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
  // A STOP is honoured even when no lead row carries it. The customer may have no lead
  // (a number we never captured, or whose row was since erased — whatsapp_consent_events
  // is RETAINED precisely so the refusal outlives the lead), and there is nowhere on
  // `leads` to record that. Checked BEFORE the no-match early return below, which would
  // otherwise hand back "no record either way" and allow the send.
  const suppressed =
    e164 !== null ? await hasSuppressingStop(client, e164) : false;
  if (suppressed === true) {
    // matchedLeadId prefers a real matched row so the audit trail still names a lead
    // where there is one; null is correct when the suppression is number-only.
    const matched =
      matches.find((lead) => lead.whatsapp_opt_in === false) ?? null;
    return {
      state: false,
      matchedLeadId: matched?.id ?? null,
      lookupFailed: false,
    };
  }

  if (matches.length === 0) {
    // No row on either key: undefined, meaning "no record either way" — never a refusal.
    return {
      state: undefined,
      matchedLeadId: null,
      lookupFailed: suppressed === "unavailable",
    };
  }
  // A DECLINE ON ANY MATCHED ROW WINS, even if a different matched row disagrees. The
  // two failure modes are not symmetric: wrongly refusing costs a blocked message staff
  // can see in the UI and the audit trail and can escalate, while wrongly sending to
  // someone who declined is an unrecoverable compliance breach. When the id and the
  // number point at different answers, the safer one wins.
  const declined = matches.find((lead) => lead.whatsapp_opt_in === false);
  if (declined) {
    return {
      state: false,
      matchedLeadId: declined.id,
      lookupFailed: suppressed === "unavailable",
    };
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
    lookupFailed: suppressed === "unavailable",
  };
}
