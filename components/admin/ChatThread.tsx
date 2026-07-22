"use client";

/**
 * WhatsApp/SMS thread + reply composer. Sends a real message via
 * POST /api/admin/whatsapp/send (Twilio) after an inline confirm. The composer is
 * disabled outside the 24h window (server enforces this too) or when there's no
 * contact to reply to. New messages append optimistically.
 */

import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface ChatMessage {
  id: string;
  direction: "inbound" | "outbound";
  channel: string | null;
  body: string | null;
  status: string | null;
  sent_at: string | null;
}

const timeFmt = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

export function ChatThread({
  contact,
  leadId,
  initialMessages,
  windowOpen,
  canReply = true,
}: {
  contact: string | null;
  leadId?: string | null;
  initialMessages: ChatMessage[];
  windowOpen: boolean;
  canReply?: boolean;
}) {
  const [messages, setMessages] =
    React.useState<ChatMessage[]>(initialMessages);
  const [text, setText] = React.useState("");
  const [confirming, setConfirming] = React.useState(false);
  const [sending, setSending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const endRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    setMessages(initialMessages);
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
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        message?: ChatMessage;
        error?: string;
      } | null;
      if (res.ok && data?.ok) {
        const appended: ChatMessage = data.message ?? {
          id: `local-${messages.length}`,
          direction: "outbound",
          channel: "whatsapp",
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

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-1">
        {messages.length === 0 ? (
          <p className="text-sm text-muted-foreground">No messages.</p>
        ) : (
          messages.map((m) => {
            const outbound = m.direction === "outbound";
            const at = m.sent_at ? new Date(m.sent_at) : null;
            return (
              <div
                key={m.id}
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
                  <span>{at ? timeFmt.format(at) : "—"}</span>
                  {m.status ? <span>· {m.status}</span> : null}
                </div>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {/* Composer */}
      {canReply && contact ? (
        <div className="mt-2 border-t border-border pt-3">
          {windowOpen ? (
            <>
              <textarea
                rows={2}
                value={text}
                onChange={(e) => setText(e.target.value)}
                disabled={sending}
                placeholder={`Reply to ${contact}…`}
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
                      Send this WhatsApp message?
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
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              Outside the 24-hour reply window. A free-form message can&apos;t
              be delivered; an approved template is required (not built yet).
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}
