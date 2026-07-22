/**
 * Server-side WhatsApp data access. Re-exports the pure thread logic
 * (lib/whatsapp/thread.ts) and adds the DB read. Server-only.
 */

import "server-only";
import { getAdminSupabase } from "@/lib/admin/data";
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
