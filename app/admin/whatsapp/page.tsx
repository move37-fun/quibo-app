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

import { ChevronLeft, MessageCircle } from "lucide-react";
import Link from "next/link";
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
  // A bare inbox URL starts at the list on phones. The URL, rather than local
  // state, also makes the browser Back button return to that list.
  const requested = sp.c ? conversations.find((c) => c.contact === sp.c) : null;
  const active = requested ?? conversations[0] ?? null;
  const selected = active?.contact ?? null;
  const mobileThreadOpen = requested !== null;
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
      <div className="grid h-[calc(100dvh-17rem)] min-h-96 min-w-0 grid-cols-1 overflow-hidden rounded-lg border border-border bg-background shadow-sm md:h-[calc(100dvh-12rem)] md:grid-cols-[19rem_minmax(0,1fr)] lg:grid-cols-[22rem_minmax(0,1fr)]">
        {/* The two panes occupy the same mobile grid cell, as in Studio's chat.
            Only the requested thread opens on phones; desktop keeps both visible. */}
        <div
          className={`${mobileThreadOpen ? "hidden" : "flex"} min-h-0 min-w-0 flex-col bg-muted/25 md:flex md:border-r md:border-border`}
        >
          <ConversationList
            conversations={conversations.map((c) => ({
              contact: c.contact,
              leadName: c.leadId ? (leadNames[c.leadId] ?? null) : null,
              lastBody: c.lastBody,
              lastAt: c.lastAt,
              count: c.count,
              windowOpen: c.windowOpen,
              leadId: c.leadId,
              // The ONE rule (Conversation.awaitingReply), not a restatement of it, so a
              // row label and the sidebar badge cannot disagree about a thread. Not the
              // same READ, though: row labels come from getAllMessages() (uncapped),
              // while the badge comes from newestMessages() (capped at DEFAULT_ROW_CAP) — so
              // past that many messages the badge can undercount while a dot still shows.
              awaitingReply: c.awaitingReply,
            }))}
            selected={selected}
          />
        </div>
        <div
          className={`${mobileThreadOpen ? "flex" : "hidden"} min-h-0 min-w-0 flex-col bg-background md:flex`}
        >
          <Link
            href="/admin/whatsapp"
            className="flex min-h-11 items-center gap-1 border-b border-border px-3 text-sm font-medium hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring md:hidden"
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
            Conversations
          </Link>
          {selected && active ? (
            <ChatThread
              key={selected}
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
            <p className="p-4 text-sm text-muted-foreground">
              No conversations yet. Run the WhatsApp backfill to import history.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
