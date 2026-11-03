"use client";

/**
 * WhatsApp inbox conversation list with a client-side search filter. Each row links to
 * ?c=<contact>; the active one is highlighted.
 *
 * Rows are labelled by PERSON, not by phone number: the lead's name when the thread is
 * matched to one, the E.164 number otherwise (and always the number on the second line,
 * since that is what identifies the thread).
 *
 * Row treatment began as an adaptation of the AdminCN free template's mail item
 * (https://github.com/shadcnstudio/shadcn-nextjs-admincn-admin-template-free,
 * src/views/apps/mail/mail-item.tsx) — MIT licensed, Copyright (c) shadcn/studio.
 * Full licence text: THIRD-PARTY-NOTICES.md at the repo root. The selected-row
 * surface now follows the Shadcn Studio chat reference in Quibo's theme colors.
 */

import { Search, UserRound } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { conversationLabel, initialsFor } from "@/lib/whatsapp/labels";

export interface ConversationListItem {
  contact: string;
  /** The matched lead's name, when there is one. Null keeps the number as the label. */
  leadName: string | null;
  lastBody: string | null;
  lastAt: string | null;
  count: number;
  windowOpen: boolean;
  leadId: string | null;
  /** True when the customer spoke last — the same rule as the sidebar badge. */
  awaitingReply: boolean;
}

const timeFmt = new Intl.DateTimeFormat("en-GB", {
  // Pinned for the same reason as ChatThread's formatter: an unpinned zone renders
  // differently on the server (UTC) and in a UK browser, which hydrates mismatched.
  timeZone: "Europe/London",
  day: "2-digit",
  month: "short",
});

export function ConversationList({
  conversations,
  selected,
}: {
  conversations: ConversationListItem[];
  selected: string | null;
}) {
  const [q, setQ] = React.useState("");
  const query = q.trim().toLowerCase();
  // Search matches the name too, now that rows are labelled by person — searching
  // "andrew" should find his thread, not just his number.
  const filtered = query
    ? conversations.filter(
        (c) =>
          c.contact.toLowerCase().includes(query) ||
          (c.leadName ?? "").toLowerCase().includes(query) ||
          (c.lastBody ?? "").toLowerCase().includes(query),
      )
    : conversations;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="space-y-3 border-b border-border px-3 py-4">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold">Conversations</h2>
          <span className="text-xs text-muted-foreground tabular-nums">
            {
              conversations.filter((conversation) => conversation.awaitingReply)
                .length
            }{" "}
            need reply
          </span>
        </div>
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            aria-label="Search conversations"
            placeholder="Search conversations…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="bg-background pl-9"
          />
        </div>
      </div>
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
        {filtered.length === 0 ? (
          <p className="p-2 text-sm text-muted-foreground">
            {conversations.length === 0
              ? "No conversations yet."
              : "No conversations match that search."}
          </p>
        ) : (
          filtered.map((c) => {
            const label = conversationLabel({
              leadName: c.leadName,
              contact: c.contact,
            });
            const initials = initialsFor(c.leadName);
            const isSelected = c.contact === selected;
            return (
              <Link
                key={c.contact}
                href={`/admin/whatsapp?c=${encodeURIComponent(c.contact)}`}
                aria-current={isSelected ? "true" : undefined}
                className={cn(
                  "flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2.5 text-left text-sm transition-colors ring-inset focus-visible:outline-2 focus-visible:outline-ring",
                  isSelected
                    ? "bg-muted ring-border ring-1"
                    : "hover:bg-muted/75",
                )}
              >
                <Avatar size="lg">
                  <AvatarFallback
                    className={isSelected ? "bg-background/50" : undefined}
                  >
                    {initials ?? (
                      <UserRound className="size-4" aria-hidden="true" />
                    )}
                  </AvatarFallback>
                </Avatar>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate font-medium">
                      {label}
                    </span>
                    <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                      {c.lastAt ? timeFmt.format(new Date(c.lastAt)) : ""}
                    </span>
                  </div>
                  {/* The number always shows: it identifies the thread even when a name
                      doesn't, and it's what the ?c= link is keyed on. Suppressed only when
                      it IS the label, to avoid printing it twice. */}
                  {label === c.contact ? null : (
                    <span className="truncate text-[11px] text-muted-foreground tabular-nums">
                      {c.contact}
                    </span>
                  )}
                  <div className="flex items-center gap-2">
                    <span className="line-clamp-1 min-w-0 flex-1 text-xs text-muted-foreground">
                      {c.lastBody ?? "–"}
                    </span>
                    {c.awaitingReply ? (
                      // This is a reply queue, not an unread indicator: opening a
                      // conversation does not clear the navigation badge.
                      <Badge className="shrink-0 px-1.5 py-0 text-[10px]">
                        Needs reply
                      </Badge>
                    ) : null}
                    {!c.windowOpen ? (
                      <Badge
                        variant="secondary"
                        className="shrink-0 px-1.5 py-0 text-[10px]"
                      >
                        closed
                      </Badge>
                    ) : null}
                  </div>
                </div>
              </Link>
            );
          })
        )}
      </div>
    </div>
  );
}
