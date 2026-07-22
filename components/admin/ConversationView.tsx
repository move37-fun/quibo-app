/**
 * WhatsApp/SMS conversation for a lead. Read-only in v1 (backfilled history).
 *
 * ── PHASE 2 SEAM ────────────────────────────────────────────────────────────
 * The composer below is intentionally inert. When reply-sending is built, it
 * becomes a client component posting to a Twilio send route/action (a DIRECT
 * Twilio call from the app — NOT n8n). Delivery is constrained by the WhatsApp
 * 24h customer-service window (free-form only inside it; approved template
 * outside; SMS fallback from the Quibo number as the interim). See PHASE2.md.
 * Keep the message-list shape stable so the composer drops in without a refactor.
 * ────────────────────────────────────────────────────────────────────────────
 */

import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

const timeFmt = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

export function ConversationView({
  messages,
}: {
  messages: Record<string, unknown>[];
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="space-y-2">
        {messages.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No messages. Once the Twilio backfill runs, WhatsApp/SMS history
            matched to this lead appears here.
          </p>
        ) : (
          messages.map((m) => {
            const outbound = m.direction === "outbound";
            const sentAt = m.sent_at ? new Date(String(m.sent_at)) : null;
            return (
              <div
                key={String(m.id)}
                className={cn(
                  "flex flex-col gap-1",
                  outbound ? "items-end" : "items-start",
                )}
              >
                <div
                  className={cn(
                    "max-w-[80%] rounded-lg px-3 py-2 text-sm",
                    outbound
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-foreground",
                  )}
                >
                  {String(m.body ?? "")}
                </div>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                    {String(m.channel ?? "whatsapp")}
                  </Badge>
                  <span>{sentAt ? timeFmt.format(sentAt) : "—"}</span>
                  {m.status ? <span>· {String(m.status)}</span> : null}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* PHASE 2 seam: inert composer. Replaced by a Twilio-backed client composer later. */}
      <div className="rounded-lg border border-dashed border-border p-3">
        <textarea
          disabled
          rows={2}
          placeholder="Replying from the dashboard is coming soon (Phase 2)."
          className="w-full resize-none rounded-md bg-muted/40 p-2 text-sm text-muted-foreground"
          aria-label="Reply (disabled — Phase 2)"
        />
        <p className="mt-1 text-xs text-muted-foreground">
          Sending is not enabled yet. See PHASE2.md.
        </p>
      </div>
    </div>
  );
}
