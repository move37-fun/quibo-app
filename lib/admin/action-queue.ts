/** The sidebar badge counts WhatsApp threads still awaiting a staff reply. */

import { buildConversations, type WaMessage } from "@/lib/whatsapp/thread";

export function awaitingReplyCount(messages: WaMessage[], now: number): number {
  return buildConversations(messages, now).filter(
    (conversation) => conversation.awaitingReply,
  ).length;
}
