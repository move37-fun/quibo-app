/**
 * WhatsApp inbox. Left: searchable conversation list (grouped by contact number).
 * Right: the selected thread + live reply composer (ChatThread). `?c=<contact>`
 * selects a conversation; defaults to the most recent.
 *
 * The page refreshes itself (AutoRefresh) so an inbound message arriving via
 * POST /api/twilio/incoming — or a delivery status from POST /api/twilio/status — shows up
 * without a manual reload. Being force-dynamic is what makes that work: each tick re-runs
 * getInbox() server-side through the service-role client.
 */

import { MessageCircle } from "lucide-react";
import { AutoRefresh } from "@/components/admin/AutoRefresh";
import { ChatThread } from "@/components/admin/ChatThread";
import { ConversationList } from "@/components/admin/ConversationList";
import { PageHeader } from "@/components/admin/PageHeader";
import { loadClickStatuses } from "@/lib/whatsapp/click-status";
import { getInbox, threadFor } from "@/lib/whatsapp/conversations";
import { isSmsConfigured } from "@/lib/whatsapp/send";

export const dynamic = "force-dynamic";

export default async function WhatsAppPage({
  searchParams,
}: {
  searchParams: Promise<{ c?: string }>;
}) {
  const sp = await searchParams;
  const { messages: all, conversations, leadNames } = await getInbox();
  // Whether the SMS channel is available (drives the composer's SMS toggle).
  const smsConfigured = isSmsConfigured();
  const selected = sp.c ?? conversations[0]?.contact ?? null;
  const active = conversations.find((c) => c.contact === selected) ?? null;
  const thread = selected ? threadFor(all, selected) : [];
  const clickStatuses = await loadClickStatuses(thread);

  return (
    <div className="space-y-4">
      {/* AutoRefresh belongs in the actions slot — it's a status affordance for this
          page, not part of the title. */}
      <PageHeader
        title="WhatsApp"
        description="Inbound and outbound customer messages. Free-form WhatsApp replies are limited to the 24-hour window; approved Utility templates can be sent at any time."
        icon={MessageCircle}
        actions={<AutoRefresh />}
      />
      <div className="grid h-[calc(100svh-10rem)] gap-4 md:grid-cols-[320px_1fr]">
        <ConversationList
          conversations={conversations.map((c) => ({
            contact: c.contact,
            leadName: c.leadId ? (leadNames[c.leadId] ?? null) : null,
            lastBody: c.lastBody,
            lastAt: c.lastAt,
            count: c.count,
            windowOpen: c.windowOpen,
            leadId: c.leadId,
            // The ONE rule (Conversation.awaitingReply), not a restatement of it, so a dot
            // and the sidebar badge cannot disagree about a thread. Not the same READ,
            // though: dots come from getAllMessages() (uncapped, this page's own read),
            // while the badge comes from newestMessages() (capped at DEFAULT_ROW_CAP) — so
            // past that many messages the badge can undercount while a dot still shows.
            awaitingReply: c.awaitingReply,
          }))}
          selected={selected}
        />
        <div className="min-h-0 rounded-lg border border-border p-3">
          {selected && active ? (
            <ChatThread
              contact={selected}
              leadId={active.leadId}
              leadName={
                active.leadId ? (leadNames[active.leadId] ?? null) : null
              }
              // Explicit navigation target — see ChatThread's leadHref doc comment. This
              // is the one call site where linking to the lead is genuine navigation.
              leadHref={active.leadId ? `/admin/leads/${active.leadId}` : null}
              windowOpen={active.windowOpen}
              smsConfigured={smsConfigured}
              initialMessages={thread.map((m) => ({
                id: m.id,
                direction: m.direction,
                channel: m.channel,
                body: m.body,
                status: m.status,
                sent_at: m.sent_at,
                handled_at: m.handled_at,
                linkClickStatus: clickStatuses[m.id]?.status,
                firstClickedAt: clickStatuses[m.id]?.firstClickedAt,
              }))}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              No conversations yet. Run the WhatsApp backfill to import history.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
