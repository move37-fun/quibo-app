/**
 * Apply a STOP or START to a lead's WhatsApp permission — the impure half of the rule
 * whose pure half is `classifyOptOutKeyword` in ./opt-out.ts.
 *
 * It is the mirror of the sending side: opt-in.ts decides whether a send is allowed and
 * opt-in-lookup.ts resolves the state it decides on; opt-out.ts decides what was asked
 * for and this applies it. Keeping withdrawal in the same shape as permission means the
 * two can be read against each other.
 *
 * TWO WRITES, IN THIS ORDER, AND THE ORDER IS THE CONTRACT:
 *   1. leads.whatsapp_opt_in — the LIVE state both senders read (the admin composer and
 *      the unattended Facebook lead-form intake). Until this lands, nothing has changed
 *      for the person who typed STOP.
 *   2. whatsapp_consent_events — the append-only history, and the suppression record for
 *      a number with no lead row.
 * The state write comes first because it is the one that stops messages going out. If
 * the event insert then fails we have honoured the request but lost the paper trail,
 * which is recoverable; the reverse would be a perfect record of a promise we broke.
 *
 * EVERY MATCHING ROW, NEVER JUST THE FIRST. `leads.mobile` is free text and duplicate
 * rows for one person are normal here, which is exactly why the send guard applies
 * "a decline on ANY matched row wins" (see opt-in-lookup.ts). Writing to one row would
 * leave a sibling row saying `true`, and the person would keep hearing from us.
 */

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeE164 } from "@/lib/admin/phone";
import type { OptOutKeyword } from "@/lib/whatsapp/opt-out";

/** What applying a keyword actually did, as far as the caller needs to know. */
export interface OptOutApplication {
  /** Lead rows whose permission actually moved. Empty when nothing matched or nothing changed. */
  changedLeadIds: string[];
  /**
   * True when the STATE write failed. The caller returns 500 so Twilio retries — the
   * writes are idempotent, so a retry is safe and a lost STOP is not.
   *
   * An unmatched sender also retries a failed suppression-event insert.
   * A matched sender's failed EVENT insert deliberately does NOT set this: the permission has already
   * changed, and re-running the whole webhook to recover a history row would risk
   * sending a second acknowledgement to someone who asked us to stop messaging them.
   */
  writeFailed: boolean;
}

/** The `source` recorded on the event row, so the two keywords stay distinguishable. */
const SOURCE_BY_KEYWORD: Record<
  OptOutKeyword,
  "inbound_stop" | "inbound_start"
> = {
  stop: "inbound_stop",
  start: "inbound_start",
};

interface LeadRow {
  id: string;
  mobile: string | null;
  whatsapp_opt_in: boolean | null;
}

/**
 * One row of public.whatsapp_consent_events. Named rather than inferred because the
 * unmatched-number case writes `lead_id: null`, and letting TypeScript infer both shapes
 * separately makes the two literals a union the Supabase client rejects.
 */
interface ConsentEventRow {
  lead_id: string | null;
  contact_e164: string;
  previous_state: boolean | null;
  new_state: boolean | null;
  source: "inbound_stop" | "inbound_start";
  actor_email: string | null;
  message_sid: string | null;
}

/**
 * Whether this keyword should move this row, and to what.
 *
 * STOP always writes `false` — including over a `null`, because "never asked" is not a
 * refusal and we now have one.
 *
 * START only lifts an explicit `false`. A `null` row STAYS NULL, and that is the subtle
 * rule of the whole module: `true` means "agreed to WEB_CONSENT_STATEMENT", and someone
 * typing START has never been shown that wording. Promoting them would manufacture a
 * consent record out of a word, and `null` already permits sending, so the promotion
 * would buy nothing and cost the honesty of the column.
 */
function targetStateFor(
  keyword: OptOutKeyword,
  current: boolean | null,
): boolean | null {
  if (keyword === "stop") return current === false ? null : false;
  return current === false ? true : null;
}

/**
 * Record a customer's STOP or START against every lead row matching their number.
 *
 * `contactE164` is the customer's number as the webhook resolved it; `messageSid` is the
 * inbound message that carried the keyword, and is what makes a Twilio retry idempotent
 * (a partial unique index on the events table rejects the second insert).
 */
export async function applyOptOutKeyword(
  client: SupabaseClient,
  keyword: OptOutKeyword,
  contactE164: string,
  messageSid: string | null,
): Promise<OptOutApplication> {
  const e164 = normalizeE164(contactE164) ?? contactE164;

  // Unfiltered select, then match in code: `leads.mobile` is free text ("07…", "+44 7…",
  // with spaces), so no SQL predicate matches it reliably. Same rule and same reason as
  // opt-in-lookup.ts and the inbound webhook's own lead match. Volume is tens of rows.
  const { data, error } = await client
    .from("leads")
    .select("id, mobile, whatsapp_opt_in");
  if (error) {
    console.error("[whatsapp-opt-out] leads lookup failed", error.message);
    return { changedLeadIds: [], writeFailed: true };
  }

  const matches = ((data ?? []) as LeadRow[]).filter(
    (lead) => normalizeE164(lead.mobile) === e164,
  );

  // Rows that would actually move. Re-sending STOP when already opted out changes
  // nothing and must not append a second event — the history records decisions, not
  // repetitions.
  const moving = matches.flatMap((lead) => {
    const next = targetStateFor(keyword, lead.whatsapp_opt_in);
    return next === null ? [] : [{ lead, next }];
  });

  // Uniform by construction: STOP only ever writes false, START only ever true. Derived
  // from the keyword rather than read off moving[0] so that stays obvious.
  const nextState = keyword === "start";

  if (moving.length > 0) {
    const { error: updateError } = await client
      .from("leads")
      .update({ whatsapp_opt_in: nextState })
      .in(
        "id",
        moving.map((m) => m.lead.id),
      );
    if (updateError) {
      console.error(
        "[whatsapp-opt-out] permission write failed",
        updateError.message,
      );
      return { changedLeadIds: [], writeFailed: true };
    }
  }

  // One event per row that moved, so the history reads per lead. When nothing matched we
  // still record ONE row with lead_id null: that is the suppression record, and without
  // it a STOP from a number we hold no lead for would be honoured by nothing at all.
  const events: ConsentEventRow[] =
    moving.length > 0
      ? moving.map((m) => ({
          lead_id: m.lead.id,
          contact_e164: e164,
          previous_state: m.lead.whatsapp_opt_in,
          new_state: m.next,
          source: SOURCE_BY_KEYWORD[keyword],
          actor_email: null,
          message_sid: messageSid,
        }))
      : matches.length === 0
        ? [
            {
              lead_id: null,
              contact_e164: e164,
              previous_state: null,
              new_state: keyword === "stop" ? false : null,
              source: SOURCE_BY_KEYWORD[keyword],
              actor_email: null,
              message_sid: messageSid,
            },
          ]
        : [];

  if (events.length > 0) {
    // Twilio retries on any non-2xx, so the same SID can arrive twice. The partial unique
    // index on message_sid turns the second insert into a no-op rather than a duplicate
    // history row. A failure here is logged, not surfaced — see `writeFailed`.
    const { error: eventError } = await client
      .from("whatsapp_consent_events")
      .upsert(events, { onConflict: "message_sid", ignoreDuplicates: true });
    if (eventError) {
      console.error(
        "[whatsapp-opt-out] consent event insert failed",
        eventError.message,
      );
      // With no matching lead, this event IS the permission state. A lost event
      // would forget the STOP entirely, so the webhook must request a retry.
      if (matches.length === 0)
        return { changedLeadIds: [], writeFailed: true };
    }
  }

  return {
    changedLeadIds: moving.map((m) => m.lead.id),
    writeFailed: false,
  };
}
