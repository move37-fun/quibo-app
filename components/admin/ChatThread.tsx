"use client";

/**
 * WhatsApp/SMS thread + reply composer. Sends a real message via
 * POST /api/admin/whatsapp/send (Twilio) after an inline confirm. The composer is
 * disabled outside the 24h window (server enforces this too) or when there's no
 * contact to reply to. New messages append optimistically.
 *
 * `initialMessages` is re-synced whenever the parent re-renders, which is what lets the
 * inbox update live (AutoRefresh re-renders the page on a timer). The re-sync goes through
 * mergeThreadMessages so a sent-but-unpersisted message isn't erased by the next tick.
 *
 * The header AND message-bubble treatment are both adapted from the AdminCN free
 * template's mail display (https://github.com/shadcnstudio/shadcn-nextjs-admincn-admin-template-free,
 * src/views/apps/mail/mail-display/index.tsx for the header, mail-display/mail-thread-message.tsx
 * for the bubble) — MIT licensed, Copyright (c) shadcn/studio. Full licence text:
 * THIRD-PARTY-NOTICES.md at the repo root.
 */

import { UserRound } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  conversationLabel,
  dayLabel,
  initialsFor,
} from "@/lib/whatsapp/labels";
import { LOCAL_ID_PREFIX, mergeThreadMessages } from "@/lib/whatsapp/thread";

export interface ChatMessage {
  id: string;
  direction: "inbound" | "outbound";
  channel: string | null;
  body: string | null;
  status: string | null;
  sent_at: string | null;
}

// Pin the timezone so server (UTC) and client (local) render the same time —
// otherwise message timestamps hydrate mismatched. UK product → London.
const timeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

type Channel = "whatsapp" | "sms";

export function ChatThread({
  contact,
  leadId,
  leadName,
  leadHref,
  initialMessages,
  windowOpen,
  smsConfigured = false,
  canReply = true,
}: {
  contact: string | null;
  /** Still used only in the send payload — see send() below. Not used for navigation. */
  leadId?: string | null;
  /** The matched lead's name, when there is one. Null keeps the number as the label. */
  leadName?: string | null;
  /**
   * "View lead" target. Explicit rather than derived from `leadId`, so a self-referential
   * link (the lead-detail page's own WhatsApp card) is impossible by construction: that
   * call site has a `leadId` but no reason to link to the page it's already on, so it
   * simply omits this prop instead of having to remember to suppress a derived link.
   */
  leadHref?: string | null;
  initialMessages: ChatMessage[];
  windowOpen: boolean;
  /** Whether TWILIO_SMS_FROM is set — enables the SMS channel option. */
  smsConfigured?: boolean;
  canReply?: boolean;
}) {
  const [messages, setMessages] =
    React.useState<ChatMessage[]>(initialMessages);
  const [text, setText] = React.useState("");
  const [confirming, setConfirming] = React.useState(false);
  const [sending, setSending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // Default to the channel that can actually send now: WhatsApp inside its 24h
  // window, else SMS when configured (SMS has no window).
  const [channel, setChannel] = React.useState<Channel>(
    windowOpen ? "whatsapp" : smsConfigured ? "sms" : "whatsapp",
  );
  const endRef = React.useRef<HTMLDivElement>(null);

  // Server props are truth, but carry forward any optimistic row the server will never
  // have (see mergeThreadMessages). This runs on every re-render of the parent — including
  // each AutoRefresh tick on the inbox — which is how new messages arrive without a reload.
  React.useEffect(() => {
    setMessages((shown) => mergeThreadMessages(initialMessages, shown));
  }, [initialMessages]);
  // Auto-scroll to the newest message. messages.length is an intentional trigger
  // (the effect body reads no reactive value) so it re-runs whenever a message arrives.
  // biome-ignore lint/correctness/useExhaustiveDependencies: length is the intended scroll trigger
  React.useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  async function send() {
    const value = text.trim();
    if (!value || !contact) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/whatsapp/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          to: contact,
          body: value,
          leadId: leadId ?? undefined,
          channel,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        message?: ChatMessage;
        error?: string;
      } | null;
      if (res.ok && data?.ok) {
        // No `message` means the send succeeded but the row didn't persist, so this
        // bubble is the only record on screen — a local id keeps it through refreshes.
        // Random, not index-based: these now outlive a re-render, so `local-<length>`
        // could collide and duplicate a React key.
        const appended: ChatMessage = data.message ?? {
          id: `${LOCAL_ID_PREFIX}${crypto.randomUUID()}`,
          direction: "outbound",
          channel,
          body: value,
          status: "sent",
          sent_at: new Date().toISOString(),
        };
        setMessages((m) => [...m, appended]);
        setText("");
        setConfirming(false);
      } else {
        setError(data?.error ?? "Could not send.");
        setConfirming(false);
      }
    } catch {
      setError("Could not send.");
      setConfirming(false);
    } finally {
      setSending(false);
    }
  }

  const channelLabel = channel === "sms" ? "SMS" : "WhatsApp";
  // WhatsApp can only send inside its 24h window; SMS has no such window.
  const canSendOnChannel = channel === "sms" ? smsConfigured : windowOpen;

  // One separator flag per message, computed against the last day actually SHOWN — not
  // simply the previous message's day. A message with a null sent_at (Twilio never
  // timestamped it) sitting between two same-day messages must not reset the "day so
  // far" to null, or the next message would spuriously re-show a day that never changed.
  // Memoised: this ran on every render otherwise, including every composer keystroke,
  // reformatting every message's day via dayFmt.format() for nothing.
  const dayFlags = React.useMemo(() => {
    const flags: { day: string | null; showDay: boolean }[] = [];
    let lastDayShown: string | null = null;
    for (const m of messages) {
      const day = dayLabel(m.sent_at);
      const showDay = day !== null && day !== lastDayShown;
      if (showDay) lastDayShown = day;
      flags.push({ day, showDay });
    }
    return flags;
  }, [messages]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Who you're talking to. Before this the pane opened straight into the bubbles, so
          a thread identified nobody and offered no route to the lead. Gated on `contact`:
          with no contact there is no thread, so a header asserting a 24h-window state (or
          a name) would be a claim about something that doesn't exist. */}
      {contact ? (
        <ChatThreadHeader
          contact={contact}
          leadName={leadName}
          leadHref={leadHref}
          windowOpen={windowOpen}
        />
      ) : null}

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-1">
        {messages.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No messages in this thread yet.
          </p>
        ) : (
          messages.map((m, i) => {
            const outbound = m.direction === "outbound";
            const at = m.sent_at ? new Date(m.sent_at) : null;
            // A separator whenever the calendar day changes, and before the first
            // message. dayLabel pins Europe/London, so server and browser agree on
            // which day a late-evening message belongs to. Precomputed in dayFlags
            // (see above) so a null-sent_at message doesn't cause a spurious repeat.
            const { day, showDay } = dayFlags[i];
            return (
              <React.Fragment key={m.id}>
                {showDay ? (
                  <div className="flex items-center gap-2 py-1">
                    <span className="h-px flex-1 bg-border" />
                    <span className="text-[10px] font-medium text-muted-foreground uppercase">
                      {day}
                    </span>
                    <span className="h-px flex-1 bg-border" />
                  </div>
                ) : null}
                <div
                  className={cn(
                    "flex flex-col gap-1",
                    outbound ? "items-end" : "items-start",
                  )}
                >
                  <div
                    className={cn(
                      "max-w-[80%] rounded-lg px-3 py-2 text-sm whitespace-pre-wrap",
                      outbound
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted text-foreground",
                    )}
                  >
                    {m.body}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Badge
                      variant="secondary"
                      className="px-1.5 py-0 text-[10px]"
                    >
                      {m.channel ?? "whatsapp"}
                    </Badge>
                    <span className="tabular-nums">
                      {at ? timeFmt.format(at) : "—"}
                    </span>
                    {/* Labelled rather than a bare "· queued": a delivery failure is how
                        a UK SMS geo-permission block becomes visible, so it has to read
                        as a state and not as debug output. role="status" (same pattern as
                        LoginForm/UploadLinkButton) makes that transition — e.g. queued to
                        failed after the mergeThreadMessages re-sync — reach a screen-reader
                        user too, not just sighted colour/weight. */}
                    {m.status ? (
                      <span
                        role="status"
                        className={cn(
                          "capitalize",
                          m.status === "failed" && "text-destructive",
                        )}
                      >
                        · {m.status}
                      </span>
                    ) : null}
                  </div>
                </div>
              </React.Fragment>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {/* Composer */}
      {canReply && contact ? (
        <div className="mt-2 border-t border-border pt-3">
          {/* Channel toggle — WhatsApp vs SMS. SMS is disabled until a sender
              number is configured; switching channel resets the confirm step. */}
          <ChannelToggle
            channel={channel}
            smsConfigured={smsConfigured}
            disabled={sending}
            onChange={(next) => {
              setChannel(next);
              setConfirming(false);
              setError(null);
            }}
          />
          {canSendOnChannel ? (
            // mt-3 gives the message input breathing room below the channel
            // toggle; the inner space-y-2 keeps input/error/actions grouped.
            <div className="mt-3 space-y-2">
              <textarea
                rows={2}
                value={text}
                onChange={(e) => setText(e.target.value)}
                disabled={sending}
                placeholder={`Reply to ${contact} by ${channelLabel}…`}
                className="w-full resize-none rounded-md border border-input bg-background p-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              />
              {error ? (
                <p className="mt-1 text-sm text-destructive" role="alert">
                  {error}
                </p>
              ) : null}
              <div className="mt-2 flex items-center justify-end gap-2">
                {confirming ? (
                  <>
                    <span className="mr-auto text-xs text-muted-foreground">
                      Send this {channelLabel} message?
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setConfirming(false)}
                      disabled={sending}
                    >
                      Cancel
                    </Button>
                    <Button size="sm" onClick={send} disabled={sending}>
                      {sending ? "Sending…" : "Confirm send"}
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    onClick={() => setConfirming(true)}
                    disabled={text.trim().length === 0}
                  >
                    Send
                  </Button>
                )}
              </div>
            </div>
          ) : (
            // Only reachable on WhatsApp outside the 24h window (SMS has none).
            // mt-3 matches the send-area's gap below the channel toggle.
            <p className="mt-3 text-sm text-muted-foreground">
              Outside the 24-hour WhatsApp window. A free-form WhatsApp message
              can&apos;t be delivered; an approved template is required (not
              built yet)
              {smsConfigured ? " — or switch to SMS above." : "."}
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Thread header: avatar + name/number, the 24h-window badge, and an optional "View lead"
 * link. Pure — no state — so the caller decides entirely via props whether there is
 * anything to identify (this only renders when ChatThread has a non-null `contact`) and
 * whether a lead link makes sense (`leadHref`, never derived here from a bare `leadId`).
 */
function ChatThreadHeader({
  contact,
  leadName,
  leadHref,
  windowOpen,
}: {
  contact: string;
  leadName?: string | null;
  leadHref?: string | null;
  windowOpen: boolean;
}) {
  // The person, or the number when the thread isn't matched to a lead.
  const headerLabel = conversationLabel({ leadName, contact });
  return (
    <div className="mb-3 flex items-start gap-3 border-b border-border pb-3">
      <Avatar size="lg">
        <AvatarFallback>
          {initialsFor(leadName) ?? (
            <UserRound className="size-4" aria-hidden="true" />
          )}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate font-semibold">{headerLabel}</span>
          {/* role="status": this flips on an AutoRefresh tick when the 24h window
              closes/opens, so a screen-reader user needs the same live announcement
              sighted colour gives. */}
          <Badge
            role="status"
            variant={windowOpen ? "secondary" : "outline"}
            className="shrink-0 px-1.5 py-0 text-[10px]"
          >
            {windowOpen ? "24h window open" : "24h window closed"}
          </Badge>
        </div>
        {/* Suppressed when the number IS the label, so an unmatched thread doesn't
            print it twice — same rule as the conversation list. */}
        {headerLabel !== contact ? (
          <div className="truncate text-xs text-muted-foreground tabular-nums">
            {contact}
          </div>
        ) : null}
      </div>
      {leadHref ? (
        <Link
          href={leadHref}
          className="shrink-0 text-xs text-primary underline-offset-4 hover:underline"
        >
          View lead
        </Link>
      ) : null}
    </div>
  );
}

/** Segmented WhatsApp/SMS channel picker for the composer. */
function ChannelToggle({
  channel,
  smsConfigured,
  disabled,
  onChange,
}: {
  channel: Channel;
  smsConfigured: boolean;
  disabled: boolean;
  onChange: (next: Channel) => void;
}) {
  const options: { value: Channel; label: string; enabled: boolean }[] = [
    { value: "whatsapp", label: "WhatsApp", enabled: true },
    { value: "sms", label: "SMS", enabled: smsConfigured },
  ];
  return (
    <fieldset
      aria-label="Message channel"
      className="m-0 inline-flex min-w-0 rounded-md border border-input p-0.5"
    >
      {options.map((opt) => {
        const active = channel === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            disabled={disabled || !opt.enabled}
            aria-pressed={active}
            title={
              opt.enabled ? undefined : "SMS sending isn't configured yet."
            }
            onClick={() => onChange(opt.value)}
            className={cn(
              "rounded-[5px] px-2.5 py-1 text-xs font-medium transition-colors",
              active
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground",
              (disabled || !opt.enabled) && "cursor-not-allowed opacity-50",
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </fieldset>
  );
}
