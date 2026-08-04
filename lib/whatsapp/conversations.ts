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
 * Inbox = all messages + the derived conversation list. `now` is read here (a
 * plain server function) rather than in the page component, so the render stays
 * pure (react-hooks/purity).
 */
export async function getInbox(): Promise<{
  messages: WaMessage[];
  conversations: Conversation[];
}> {
  const messages = await getAllMessages();
  return { messages, conversations: buildConversations(messages, Date.now()) };
}
