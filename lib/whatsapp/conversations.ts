/**
 * Server-side WhatsApp data access. Re-exports the pure thread logic
 * (lib/whatsapp/thread.ts) and adds the DB read. Server-only.
 */

import "server-only";
import { DEFAULT_ROW_CAP, getAdminSupabase } from "@/lib/admin/data";
import {
  buildConversations,
  type Conversation,
  type WaMessage,
} from "@/lib/whatsapp/thread";

export * from "@/lib/whatsapp/thread";

/**
 * Columns every conversation and queue derivation needs. Explicit — never `*`. Hoisted
 * above its first use and shared by getAllMessages() and newestMessages(), so the two
 * reads of the same table can't drift: dropping a column from one copy used to leave the
 * other silently rendering that field as `undefined` (the read is cast
 * `as unknown as WaMessage[]`, so TypeScript can't catch a mismatch either).
 */
const MESSAGE_SELECT =
  "id, lead_id, direction, channel, from_number, to_number, body, status, sent_at, handled_at, media_state, media_filename";

/** Read every WhatsApp message (server). Small volume in v1; newest-first. */
export async function getAllMessages(): Promise<WaMessage[]> {
  const { data, error } = await getAdminSupabase()
    .from("whatsapp_messages")
    .select(MESSAGE_SELECT)
    // `nullsFirst: false` + an `id` tiebreak: Postgres defaults a descending `order by`
    // to NULLS FIRST, which would put an unparseable-timestamp row at the TOP of this
    // newest-first read — backwards from the JS-side rule (compareBySentAt in thread.ts)
    // that a null/unparseable sent_at must sort OLDEST. The id tiebreak mirrors that
    // comparator's tiebreak for rows sharing a (second-resolution) Twilio timestamp.
    .order("sent_at", { ascending: false, nullsFirst: false })
    .order("id", { ascending: false });
  if (error) throw new Error(`getAllMessages failed: ${error.message}`);
  return (data ?? []) as unknown as WaMessage[];
}

/**
 * The newest messages, capped. Shared by the overview's action queue and the sidebar's
 * awaiting-reply badge.
 *
 * Newest-first + capped is EXACT for both callers rather than an approximation: each
 * derives its state from the LAST message per contact, so a newest-first window
 * necessarily contains that message for every contact the window mentions.
 *
 * Deliberately NOT getAllMessages(), which is uncapped — right for the inbox page, which
 * renders every message, and wrong for a count that runs on every admin navigation.
 *
 * Returns [] rather than throwing on failure. This runs in the admin LAYOUT, so a thrown
 * error would take down every admin page over a decorative count. That degrade stays —
 * but it must not be SILENT: a persistently failing read renders "nothing is awaiting a
 * reply", indistinguishable from a genuinely empty inbox, and the overview's action queue
 * (fed by this same read) goes quiet at the same time, so nothing else contradicts it.
 * Logged, not thrown, so the fault is still findable in Workers observability.
 */
export async function newestMessages(): Promise<WaMessage[]> {
  try {
    const { data, error } = await getAdminSupabase()
      .from("whatsapp_messages")
      .select(MESSAGE_SELECT)
      // Same nullsFirst/id-tiebreak reasoning as getAllMessages() — load-bearing here
      // specifically, since this read is capped: a null-timestamp row sorting to the top
      // of the window (Postgres's default for a descending order) would occupy a slot a
      // genuinely newer message needs, undercounting awaitingReply.
      .order("sent_at", { ascending: false, nullsFirst: false })
      .order("id", { ascending: false })
      .range(0, DEFAULT_ROW_CAP - 1);
    if (error || !data) {
      if (error) {
        console.error("[whatsapp] newestMessages query failed", error.message);
      }
      return [];
    }
    return data as unknown as WaMessage[];
  } catch (err) {
    console.error("[whatsapp] newestMessages threw", err);
    return [];
  }
}

/**
 * Lead id → name, for the ids appearing in a conversation list.
 *
 * One query for the whole inbox rather than one per thread. Projection is deliberately
 * minimal (`id, name`): this exists to label a row, so it has no business reading the
 * rest of the leads table.
 *
 * A name may legitimately be null — the label falls back to the phone number, which is
 * why conversationLabel() takes the contact as its anchor.
 */
async function leadNamesFor(
  leadIds: string[],
): Promise<Record<string, string | null>> {
  if (leadIds.length === 0) return {};
  try {
    const { data, error } = await getAdminSupabase()
      .from("leads")
      .select("id, name")
      .in("id", leadIds);
    if (error || !data) {
      // Logged for the same reason as newestMessages(): silent means a failing read
      // renders as "no lead names", which just looks like an inbox full of unmatched
      // numbers rather than a fault.
      if (error)
        console.error("[whatsapp] leadNamesFor query failed", error.message);
      return {};
    }
    const names: Record<string, string | null> = {};
    for (const row of data as { id: string; name: string | null }[]) {
      names[row.id] = row.name;
    }
    return names;
  } catch (err) {
    // A nameless inbox is degraded but usable; a thrown error is not.
    console.error("[whatsapp] leadNamesFor threw", err);
    return {};
  }
}

/**
 * Inbox = all messages + the derived conversation list + a lead-id → name map so rows can
 * be labelled by person rather than by phone number.
 *
 * `now` is read here (a plain server function) rather than in the page component, so the
 * render stays pure (react-hooks/purity).
 */
export async function getInbox(): Promise<{
  messages: WaMessage[];
  conversations: Conversation[];
  leadNames: Record<string, string | null>;
}> {
  const messages = await getAllMessages();
  const conversations = buildConversations(messages, Date.now());
  const leadIds = [
    ...new Set(
      conversations
        .map((c) => c.leadId)
        .filter((id): id is string => id !== null),
    ),
  ];
  return { messages, conversations, leadNames: await leadNamesFor(leadIds) };
}
