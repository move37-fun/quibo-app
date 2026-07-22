"use client";

/** WhatsApp inbox conversation list with a client-side search filter. Each row
 *  links to ?c=<contact>; the active one is highlighted. */

import Link from "next/link";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface ConversationListItem {
  contact: string;
  lastBody: string | null;
  lastAt: string | null;
  count: number;
  windowOpen: boolean;
  leadId: string | null;
}

const timeFmt = new Intl.DateTimeFormat("en-GB", {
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
  const filtered = query
    ? conversations.filter(
        (c) =>
          c.contact.toLowerCase().includes(query) ||
          (c.lastBody ?? "").toLowerCase().includes(query),
      )
    : conversations;

  return (
    <div className="flex min-h-0 flex-col gap-2">
      <Input
        placeholder="Search conversations…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
        {filtered.length === 0 ? (
          <p className="p-2 text-sm text-muted-foreground">No conversations.</p>
        ) : (
          filtered.map((c) => (
            <Link
              key={c.contact}
              href={`/admin/whatsapp?c=${encodeURIComponent(c.contact)}`}
              aria-current={c.contact === selected ? "true" : undefined}
              className={cn(
                "block rounded-md border border-transparent p-2.5 text-sm transition-colors",
                c.contact === selected
                  ? "bg-muted border-border"
                  : "hover:bg-muted/60",
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium">{c.contact}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {c.lastAt ? timeFmt.format(new Date(c.lastAt)) : ""}
                </span>
              </div>
              <div className="mt-0.5 flex items-center gap-2">
                <span className="truncate text-xs text-muted-foreground">
                  {c.lastBody ?? "—"}
                </span>
                {!c.windowOpen ? (
                  <Badge
                    variant="secondary"
                    className="ml-auto shrink-0 px-1.5 py-0 text-[10px]"
                  >
                    closed
                  </Badge>
                ) : null}
              </div>
            </Link>
          ))
        )}
      </div>
    </div>
  );
}
