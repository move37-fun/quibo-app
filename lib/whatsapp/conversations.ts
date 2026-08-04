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

/** Read every WhatsApp message (server). Small volume in v1; newest-first. */
export async function getAllMessages(): Promise<WaMessage[]> {
  const { data, error } = await getAdminSupabase()
    .from("whatsapp_messages")
    .select(
      "id, lead_id, direction, channel, from_number, to_number, body, status, sent_at",
    )
    .order("sent_at", { ascending: false });
  if (error) throw new Error(`getAllMessages failed: ${error.message}`);
  return (data ?? []) as unknown as WaMessage[];
}

/** Columns every conversation and queue derivation needs. Explicit — never `*`. */
const MESSAGE_SELECT =
  "id, lead_id, direction, channel, from_number, to_number, body, status, sent_at";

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
 * error would take down every admin page over a decorative count.
 */
export async function newestMessages(): Promise<WaMessage[]> {
  try {
    const { data, error } = await getAdminSupabase()
      .from("whatsapp_messages")
      .select(MESSAGE_SELECT)
      .order("sent_at", { ascending: false })
      .range(0, DEFAULT_ROW_CAP - 1);
    if (error || !data) return [];
    return data as unknown as WaMessage[];
  } catch {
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
    if (error || !data) return {};
    const names: Record<string, string | null> = {};
    for (const row of data as { id: string; name: string | null }[]) {
      names[row.id] = row.name;
    }
    return names;
  } catch {
    // A nameless inbox is degraded but usable; a thrown error is not.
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
